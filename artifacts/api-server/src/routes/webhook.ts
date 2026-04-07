import { Router, type IRouter } from "express";
import { db, ordersTable, activityLogsTable, botConfigTable } from "@workspace/db";
import { ReceiveWebhookBody } from "@workspace/api-zod";
import { placeOrder, resolveContractId, normalizeSymbol, getOpenPosition, type PositionCheckResult } from "../lib/projectx";
import {
  notifyOrderFilled,
  notifyOrderRejected,
  notifyBotDisabled,
  notifyPositionFlip,
  notifySkippedSameDirection,
  notifyPositionSizeExceeded,
} from "../lib/telegram";
import { logger } from "../lib/logger";

const router: IRouter = Router();

async function getConfig() {
  const [cfg] = await db.select().from(botConfigTable).limit(1);
  return cfg;
}

/**
 * Processes a validated webhook order asynchronously.
 * This runs AFTER TradingView has already received HTTP 200,
 * so it can take as long as it needs without risking a timeout.
 */
async function processWebhookOrder(rawData: {
  contract: string;
  side: "buy" | "sell";
  size: number;
  order_type?: "market" | "limit";
  price?: number;
}): Promise<void> {
  const { side, size, order_type: orderType, price } = rawData;
  const contract = normalizeSymbol(rawData.contract);
  const aliased = contract !== rawData.contract.toUpperCase().trim();

  try {
    // --- Config check ---
    const cfg = await getConfig();
    const maxPositionSize = cfg?.maxPositionSize ?? 1;

    if (cfg && !cfg.enabled) {
      await db.insert(activityLogsTable).values({
        eventType: "order_failed",
        message: `Bot disabled — ${side.toUpperCase()} ${size} ${contract} skipped`,
        details: JSON.stringify(rawData),
      });
      void notifyBotDisabled(contract, side);
      return;
    }

    if (cfg) {
      const allowed = cfg.allowedContracts.split(",").map((c) => c.trim().toUpperCase());
      if (!allowed.includes(contract)) {
        await db.insert(activityLogsTable).values({
          eventType: "order_failed",
          message: `Contract ${contract} not in allowed list — skipped`,
          details: cfg.allowedContracts,
        });
        return;
      }
    }

    const orderSide: 0 | 1 = side === "buy" ? 0 : 1;
    const orderTypeCode: 1 | 2 = orderType === "limit" ? 1 : 2;

    // --- Resolve contract ID (cached after first call) ---
    const resolvedContractId = await resolveContractId(contract);
    if (!resolvedContractId) {
      await db.insert(activityLogsTable).values({
        eventType: "order_failed",
        message: `Could not resolve contract ID for symbol: ${contract}`,
        details: `Check "${contract}" is a valid TopstepX futures symbol`,
      });
      return;
    }

    // --- Position check ---
    const posResult: PositionCheckResult = await getOpenPosition(resolvedContractId);
    let effectiveSize = size;
    let isFlip = false;

    if (posResult.status === "error") {
      // Position unknown — log warning and proceed with original size (fail-open)
      await db.insert(activityLogsTable).values({
        eventType: "order_placed",
        message: `⚠️ Position check failed — proceeding with ${side.toUpperCase()} ${size} ${contract} without flip detection`,
        details: JSON.stringify({ reason: posResult.reason }),
      });
    } else if (posResult.status === "open" && posResult.netSize !== 0) {
      const posIsLong = posResult.netSize > 0;
      const orderIsBuy = orderSide === 0;

      const isSameDirection = (orderIsBuy && posIsLong) || (!orderIsBuy && !posIsLong);
      const isOpposite = (orderIsBuy && !posIsLong) || (!orderIsBuy && posIsLong);

      if (isSameDirection) {
        // ── SAME-DIRECTION GUARD ──
        // Already in this direction — skip to prevent position accumulation.
        // This is the primary defence against runaway position buildup from
        // duplicate signals or missed opposite-direction signals.
        const posDir = posIsLong ? "LONG" : "SHORT";
        const posSize = Math.abs(posResult.netSize);

        logger.info(
          { contract, side, currentNetSize: posResult.netSize },
          `Same-direction guard: ${side.toUpperCase()} signal ignored (already ${posDir} ${posSize})`
        );

        await db.insert(activityLogsTable).values({
          eventType: "order_failed",
          message: `⏭️ Skipped ${side.toUpperCase()} ${size} ${contract} — already ${posDir} ${posSize} (same-direction guard)`,
          details: JSON.stringify({ netSize: posResult.netSize, incomingSide: side }),
        });

        void notifySkippedSameDirection({ contract, side, currentNetSize: posResult.netSize });
        return;
      }

      if (isOpposite) {
        // ── FLIP LOGIC ──
        // Opposing order: must close existing position first, then open new one.
        effectiveSize = Math.abs(posResult.netSize) + size;
        isFlip = true;
        const wasDir = posIsLong ? "LONG" : "SHORT";
        const newDir = side === "buy" ? "LONG" : "SHORT";

        await db.insert(activityLogsTable).values({
          eventType: "order_placed",
          message: `Position flip: ${side.toUpperCase()} size adjusted ${size} → ${effectiveSize} ${contract} (was ${wasDir} ${Math.abs(posResult.netSize)}, opening ${newDir} ${size})`,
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
    } else if (posResult.status === "flat") {
      // ── MAX POSITION SIZE GUARD (new entries only) ──
      // When entering from flat, cap at the configured max position size.
      if (size > maxPositionSize) {
        logger.warn(
          { contract, side, size, maxPositionSize },
          `Max position size exceeded: requested ${size}, max is ${maxPositionSize}`
        );

        await db.insert(activityLogsTable).values({
          eventType: "order_failed",
          message: `🛑 Blocked ${side.toUpperCase()} ${size} ${contract} — exceeds max position size (${maxPositionSize})`,
          details: JSON.stringify({ requestedSize: size, maxPositionSize }),
        });

        await db.insert(ordersTable).values({
          orderId: null,
          contract: contract.toUpperCase(),
          side,
          size,
          orderType: orderType ?? "market",
          price: price ?? null,
          status: "rejected",
          errorMessage: `Exceeds max position size (${maxPositionSize})`,
          source: "webhook",
        });

        void notifyPositionSizeExceeded({ contract, side, requestedSize: size, maxSize: maxPositionSize });
        return;
      }
    }

    // --- Final size guard ---
    const safeSize = Math.round(effectiveSize);
    if (!Number.isFinite(safeSize) || safeSize <= 0) {
      await db.insert(activityLogsTable).values({
        eventType: "order_failed",
        message: `Invalid order size (${effectiveSize}) — position flip calculation produced NaN`,
        details: JSON.stringify({ effectiveSize, posResult }),
      });
      return;
    }

    // --- Place order ---
    const result = await placeOrder({
      contractId: resolvedContractId,
      side: orderSide,
      size: safeSize,
      orderType: orderTypeCode,
      limitPrice: price ?? null,
    });

    if (result.success) {
      await db.insert(ordersTable).values({
        orderId: result.orderId ?? null,
        contract: contract.toUpperCase(),
        side,
        size: safeSize,
        orderType: orderType ?? "market",
        price: price ?? null,
        status: "filled",
        source: "webhook",
      });

      await db.insert(activityLogsTable).values({
        eventType: "order_placed",
        message: `Order filled: ${side.toUpperCase()} ${safeSize} ${contract}${isFlip ? " (flip)" : ""} (ID: ${result.orderId})`,
        details: JSON.stringify({ orderId: result.orderId, contract, side, size: safeSize, isFlip }),
      });

      void notifyOrderFilled({
        contract,
        side,
        size: safeSize,
        orderId: result.orderId,
        via: aliased ? rawData.contract : undefined,
      });
    } else {
      await db.insert(ordersTable).values({
        orderId: null,
        contract: contract.toUpperCase(),
        side,
        size: safeSize,
        orderType: orderType ?? "market",
        price: price ?? null,
        status: "rejected",
        errorMessage: result.errorMessage ?? null,
        source: "webhook",
      });

      await db.insert(activityLogsTable).values({
        eventType: "order_failed",
        message: `Order failed: ${side.toUpperCase()} ${safeSize} ${contract}${isFlip ? " (flip)" : ""}`,
        details: result.errorMessage ?? undefined,
      });

      void notifyOrderRejected({ contract, side, size: safeSize, reason: result.errorMessage });
    }
  } catch (err) {
    logger.error({ err, rawData }, "Unhandled error in processWebhookOrder");
    await db.insert(activityLogsTable).values({
      eventType: "order_failed",
      message: `Unhandled error processing ${rawData.side.toUpperCase()} ${rawData.size} ${contract}`,
      details: String(err),
    }).catch(() => null);
  }
}

router.post("/webhook", async (req, res): Promise<void> => {
  const parsed = ReceiveWebhookBody.safeParse(req.body);

  if (!parsed.success) {
    // Invalid JSON structure — log and return 400 synchronously
    void db.insert(activityLogsTable).values({
      eventType: "webhook_received",
      message: "Invalid webhook payload — rejected",
      details: parsed.error.message,
    });
    res.status(400).json({ error: "Invalid request", details: parsed.error.message });
    return;
  }

  const { contract: rawContract, side, size, order_type: orderType } = parsed.data;
  const contract = normalizeSymbol(rawContract);
  const aliased = contract !== rawContract.toUpperCase().trim();

  // Log receipt synchronously (fast DB write) so the activity log shows it immediately
  void db.insert(activityLogsTable).values({
    eventType: "webhook_received",
    message: `Signal received: ${side.toUpperCase()} ${size} ${contract}${aliased ? ` (via ${rawContract})` : ""}`,
    details: JSON.stringify({ ...parsed.data, resolvedContract: contract }),
  });

  // ── Respond to TradingView IMMEDIATELY ──
  // TradingView times out at ~5 seconds. All API calls (position check + order
  // placement) are slow and unpredictable. By responding here we guarantee
  // TradingView never marks this delivery as failed due to timeout.
  res.status(200).json({ success: true, message: "Signal received — processing order" });

  // Process the order in the background (fire and forget)
  void processWebhookOrder(parsed.data);
});

export default router;
