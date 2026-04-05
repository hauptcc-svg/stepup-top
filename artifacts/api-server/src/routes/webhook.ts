import { Router, type IRouter } from "express";
import { db, ordersTable, activityLogsTable, botConfigTable } from "@workspace/db";
import { ReceiveWebhookBody, ReceiveWebhookResponse } from "@workspace/api-zod";
import { placeOrder, resolveContractId, normalizeSymbol, getOpenPosition, type PositionCheckResult } from "../lib/projectx";
import { notifyOrderFilled, notifyOrderRejected, notifyBotDisabled, notifyPositionFlip } from "../lib/telegram";
import { desc } from "drizzle-orm";

const router: IRouter = Router();

async function getConfig() {
  const [cfg] = await db.select().from(botConfigTable).limit(1);
  return cfg;
}

router.post("/webhook", async (req, res): Promise<void> => {
  const parsed = ReceiveWebhookBody.safeParse(req.body);
  if (!parsed.success) {
    await db.insert(activityLogsTable).values({
      eventType: "webhook_received",
      message: "Invalid webhook payload",
      details: parsed.error.message,
    });
    res.status(400).json({ error: "Invalid request", details: parsed.error.message });
    return;
  }

  const { contract: rawContract, side, size, order_type: orderType, price } = parsed.data;

  // Normalize immediately: NAS100 → MNQ, ES1! → ES, etc.
  const contract = normalizeSymbol(rawContract);
  const aliased = contract !== rawContract.toUpperCase().trim();

  await db.insert(activityLogsTable).values({
    eventType: "webhook_received",
    message: `Webhook received: ${side.toUpperCase()} ${size} ${contract}${aliased ? ` (via ${rawContract})` : ""}`,
    details: JSON.stringify({ ...parsed.data, resolvedContract: contract }),
  });

  const cfg = await getConfig();
  if (cfg && !cfg.enabled) {
    await db.insert(activityLogsTable).values({
      eventType: "order_failed",
      message: "Bot is disabled — order skipped",
      details: JSON.stringify(parsed.data),
    });
    void notifyBotDisabled(contract, side);
    res.status(200).json({ success: false, message: "Bot is currently disabled" });
    return;
  }

  if (cfg) {
    const allowed = cfg.allowedContracts.split(",").map((c) => c.trim().toUpperCase());
    if (!allowed.includes(contract)) {
      await db.insert(activityLogsTable).values({
        eventType: "order_failed",
        message: `Contract ${contract} not in allowed list`,
        details: cfg.allowedContracts,
      });
      res.status(400).json({ error: `Contract ${contract} is not allowed`, details: `Allowed: ${cfg.allowedContracts}` });
      return;
    }
  }

  const orderSide: 0 | 1 = side === "buy" ? 0 : 1;
  const orderTypeCode: 1 | 2 = orderType === "limit" ? 1 : 2;

  // Resolve human-readable symbol (e.g. "ES", "NQ", "ES1!") to the
  // TopstepX contract ID (e.g. "CON.F.US.EP.M26")
  const resolvedContractId = await resolveContractId(contract);
  if (!resolvedContractId) {
    await db.insert(activityLogsTable).values({
      eventType: "order_failed",
      message: `Could not resolve contract ID for symbol: ${contract}`,
      details: `Check that "${contract}" is a valid, actively-traded futures symbol on TopstepX`,
    });
    res.status(400).json({
      success: false,
      message: `Unknown contract: "${contract}". Could not resolve to an active TopstepX contract.`,
    });
    return;
  }

  // --- Position flip logic ---
  // TopstepX uses net-position accounting: SELL 1 against LONG 1 = FLAT, not SHORT.
  // If the incoming order opposes an existing position, we must increase the order
  // size to first close the existing position, then open the new one.
  const posResult: PositionCheckResult = await getOpenPosition(resolvedContractId);
  let effectiveSize = size;
  let isFlip = false;

  if (posResult.status === "error") {
    // Position check failed (transport/auth error) — we cannot safely detect a flip.
    // Log a clear warning and proceed with original size (fail-open: always better to execute
    // than to silently skip a trade, but log it prominently so the user can see it).
    await db.insert(activityLogsTable).values({
      eventType: "order_placed",
      message: `⚠️ Position check failed — flip detection skipped. Order ${side.toUpperCase()} ${size} ${contract} placed without adjustment.`,
      details: JSON.stringify({ reason: posResult.reason }),
    });
  } else if (posResult.status === "open" && posResult.netSize !== 0) {
    const posIsLong = posResult.netSize > 0;
    const orderIsSell = orderSide === 1;
    // Opposing: selling against a long, or buying against a short
    if ((orderIsSell && posIsLong) || (!orderIsSell && !posIsLong)) {
      effectiveSize = Math.abs(posResult.netSize) + size;
      isFlip = true;
      const wasDir = posIsLong ? "LONG" : "SHORT";
      const newDir = side === "buy" ? "LONG" : "SHORT";
      await db.insert(activityLogsTable).values({
        eventType: "order_placed",
        message: `Position flip: adjusted ${side.toUpperCase()} size ${size} → ${effectiveSize} ${contract} (was ${wasDir} ${Math.abs(posResult.netSize)}, opening ${newDir} ${size})`,
        details: JSON.stringify({ existingNetSize: posResult.netSize, originalSize: size, effectiveSize }),
      });
      void notifyPositionFlip({
        contract,
        side,
        effectiveSize,
        originalSize: size,
        existingNetSize: posResult.netSize,
      });
    }
  }

  const result = await placeOrder({
    contractId: resolvedContractId,
    side: orderSide,
    size: effectiveSize,
    orderType: orderTypeCode,
    limitPrice: price ?? null,
  });

  if (result.success) {
    const [order] = await db
      .insert(ordersTable)
      .values({
        orderId: result.orderId ?? null,
        contract: contract.toUpperCase(),
        side,
        size: effectiveSize,
        orderType: orderType ?? "market",
        price: price ?? null,
        status: "filled",
        source: "webhook",
      })
      .returning();

    await db.insert(activityLogsTable).values({
      eventType: "order_placed",
      message: `Order filled: ${side.toUpperCase()} ${effectiveSize} ${contract}${isFlip ? " (flip)" : ""} (ID: ${result.orderId})`,
      details: JSON.stringify({ orderId: result.orderId, contract, side, size: effectiveSize, isFlip }),
    });

    void notifyOrderFilled({
      contract,
      side,
      size: effectiveSize,
      orderId: result.orderId,
      via: aliased ? rawContract : undefined,
    });

    res.json(
      ReceiveWebhookResponse.parse({
        success: true,
        orderId: result.orderId ?? undefined,
        contract: order.contract,
        side: order.side,
        size: order.size,
        message: `Order placed successfully`,
        timestamp: order.createdAt.toISOString(),
      })
    );
  } else {
    await db.insert(ordersTable).values({
      orderId: null,
      contract: contract.toUpperCase(),
      side,
      size: effectiveSize,
      orderType: orderType ?? "market",
      price: price ?? null,
      status: "rejected",
      errorMessage: result.errorMessage ?? null,
      source: "webhook",
    });

    await db.insert(activityLogsTable).values({
      eventType: "order_failed",
      message: `Order failed: ${side.toUpperCase()} ${effectiveSize} ${contract}${isFlip ? " (flip)" : ""}`,
      details: result.errorMessage ?? undefined,
    });

    void notifyOrderRejected({ contract, side, size: effectiveSize, reason: result.errorMessage });

    res.status(400).json({
      success: false,
      message: result.errorMessage ?? "Order failed",
    });
  }
});

export default router;
