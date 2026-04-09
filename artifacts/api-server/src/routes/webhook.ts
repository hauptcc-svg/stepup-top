import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, ordersTable, activityLogsTable, botConfigTable, bracketOrdersTable } from "@workspace/db";
import { ReceiveWebhookBody } from "@workspace/api-zod";
import {
  placeOrder,
  resolveContractId,
  normalizeSymbol,
  getOpenPosition,
  cancelOrder,
  placeBracketOrders,
  searchOpenOrderIds,
  type PositionCheckResult,
} from "../lib/projectx";
import {
  notifyOrderFilled,
  notifyOrderRejected,
  notifyBotDisabled,
  notifyPositionFlip,
  notifySkippedSameDirection,
  notifyPositionSizeExceeded,
  notifyBracketPlaced,
  notifyDuplicateSignal,
  notifySignalInFlight,
} from "../lib/telegram";

import { logger } from "../lib/logger";

// ── Deduplication: reject identical signals within a 60-second window ──
// Fingerprint = contract-side-size. Persists across requests (module-level).
const recentSignals = new Map<string, true>();

// ── In-flight lock: reject new signals for a contract while an order is processing ──
// Scoped per contract — locking MES does not affect MNQ or any other symbol.
const inFlightLocks = new Map<string, true>();

const router: IRouter = Router();

async function getConfig() {
  const [cfg] = await db.select().from(botConfigTable).limit(1);
  return cfg;
}

/**
 * Cancel all active bracket orders for a given contractId.
 * Called before placing new brackets on a flip, to clean up stale TP/SL orders.
 */
async function cancelActiveBracketsForContract(contractId: string): Promise<void> {
  const active = await db
    .select()
    .from(bracketOrdersTable)
    .where(eq(bracketOrdersTable.contractId, contractId))
    .then((rows) => rows.filter((r) => r.status === "active"));

  for (const bracket of active) {
    if (bracket.tpOrderId) {
      await cancelOrder(bracket.tpOrderId).catch(() => null);
    }
    if (bracket.slOrderId) {
      await cancelOrder(bracket.slOrderId).catch(() => null);
    }
    await db
      .update(bracketOrdersTable)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(eq(bracketOrdersTable.id, bracket.id));

    logger.info({ bracketId: bracket.id, contractId }, "Cancelled stale bracket orders due to position flip");
  }
}

/**
 * Processes a validated webhook order asynchronously.
 * This runs AFTER TradingView has already received HTTP 200,
 * so it can take as long as it needs without risking a timeout.
 */
async function processWebhookOrder(rawData: {
  contract: string;
  side: "buy" | "sell" | "close";
  size: number;
  order_type?: "market" | "limit";
  price?: number;
  tp_price?: number;
  sl_price?: number;
  tp_points?: number;
  sl_points?: number;
}): Promise<void> {
  const { side, size, order_type: orderType, price } = rawData;
  const contract = normalizeSymbol(rawData.contract);
  const aliased = contract !== rawData.contract.toUpperCase().trim();

  // ── CLOSE HANDLER ──
  if (side === "close") {
    try {
      const resolvedContractId = await resolveContractId(contract);
      if (!resolvedContractId) {
        await db.insert(activityLogsTable).values({
          eventType: "order_failed",
          message: `Close signal: could not resolve contract ID for ${contract}`,
        });
        return;
      }

      // Step 1: Cancel ALL open orders for this contract (clears stale TP and SL)
      const openOrderIds = await searchOpenOrderIds(resolvedContractId);
      let cancelledCount = 0;
      for (const orderId of openOrderIds) {
        const ok = await cancelOrder(orderId);
        if (ok) cancelledCount++;
      }

      // Also mark any active DB bracket records as cancelled
      const activeBrackets = await db
        .select()
        .from(bracketOrdersTable)
        .where(eq(bracketOrdersTable.contractId, resolvedContractId))
        .then((rows) => rows.filter((r) => r.status === "active"));
      for (const bracket of activeBrackets) {
        await db
          .update(bracketOrdersTable)
          .set({ status: "cancelled", updatedAt: new Date() })
          .where(eq(bracketOrdersTable.id, bracket.id));
      }

      logger.info({ contract, cancelledCount, openOrderIds }, "Close signal: cancelled open orders");

      // Step 2: Check if position is already flat
      const posResult = await getOpenPosition(resolvedContractId);

      if (posResult.status === "flat" || (posResult.status === "open" && posResult.netSize === 0)) {
        await db.insert(activityLogsTable).values({
          eventType: "order_placed",
          message: `Position already closed — bracket orders cancelled (${cancelledCount} order(s) cleared) for ${contract}`,
          details: JSON.stringify({ contract, cancelledCount, openOrderIds }),
        });
        logger.info({ contract }, "Close signal: position already flat");
        return;
      }

      if (posResult.status === "error") {
        await db.insert(activityLogsTable).values({
          eventType: "order_failed",
          message: `Close signal: position check failed for ${contract} — ${posResult.reason}`,
        });
        return;
      }

      // Step 3: Place market order to close the position
      const closingSide: 0 | 1 = posResult.netSize > 0 ? 1 : 0; // long → sell, short → buy
      const closingSize = Math.round(Math.abs(posResult.netSize));

      const closeResult = await placeOrder({
        contractId: resolvedContractId,
        side: closingSide,
        size: closingSize,
        orderType: 2, // Market
      });

      if (closeResult.success) {
        await db.insert(ordersTable).values({
          orderId: closeResult.orderId ?? null,
          contract: contract.toUpperCase(),
          side: closingSide === 1 ? "sell" : "buy",
          size: closingSize,
          orderType: "market",
          price: null,
          status: "filled",
          source: "webhook",
        });
        await db.insert(activityLogsTable).values({
          eventType: "order_placed",
          message: `Position closed: ${contract} ${closingSize} lot(s) (ID: ${closeResult.orderId}) — ${cancelledCount} bracket order(s) cancelled`,
          details: JSON.stringify({ orderId: closeResult.orderId, contract, closingSize, cancelledCount }),
        });
        logger.info({ contract, orderId: closeResult.orderId, closingSize }, "Close signal: position closed");
      } else {
        await db.insert(activityLogsTable).values({
          eventType: "order_failed",
          message: `Close signal failed for ${contract}: ${closeResult.errorMessage}`,
          details: closeResult.errorMessage ?? undefined,
        });
        logger.error({ contract, error: closeResult.errorMessage }, "Close signal: market order failed");
      }
    } catch (err) {
      logger.error({ err, contract }, "Unhandled error in close handler");
      await db.insert(activityLogsTable).values({
        eventType: "order_failed",
        message: `Unhandled error in close handler for ${contract}`,
        details: String(err),
      }).catch(() => null);
    }
    return;
  }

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
        effectiveSize = Math.abs(posResult.netSize) + size;
        isFlip = true;
        const wasDir = posIsLong ? "LONG" : "SHORT";
        const newDir = side === "buy" ? "LONG" : "SHORT";

        // Cancel any stale bracket orders for this contract before flipping
        await cancelActiveBracketsForContract(resolvedContractId);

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

    // --- Place entry order ---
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

      // ── TP / SL BRACKET ORDERS ──
      // Resolve TP and SL prices using the priority chain:
      // 1. Webhook tp_price/sl_price (absolute, from strategy)
      // 2. Webhook tp_points/sl_points (relative, per-signal override)
      // 3. Global config tpPoints/slPoints (dashboard defaults)
      const isLong = side === "buy";

      // Fetch fill price once — used for point-based calculations and Telegram notification
      const fillPrice = await getEntryPrice(resolvedContractId, price);

      let resolvedTpPrice: number | null = null;
      let resolvedSlPrice: number | null = null;

      if (rawData.tp_price != null && Number.isFinite(rawData.tp_price)) {
        resolvedTpPrice = rawData.tp_price;
      } else {
        const tpPts = rawData.tp_points ?? cfg?.tpPoints ?? null;
        if (tpPts != null && tpPts > 0) {
          if (fillPrice != null) {
            resolvedTpPrice = isLong ? fillPrice + tpPts : fillPrice - tpPts;
          } else {
            logger.warn({ contract }, "TP points configured but entry price unavailable — skipping TP");
          }
        }
      }

      if (rawData.sl_price != null && Number.isFinite(rawData.sl_price)) {
        resolvedSlPrice = rawData.sl_price;
      } else {
        const slPts = rawData.sl_points ?? cfg?.slPoints ?? null;
        if (slPts != null && slPts > 0) {
          if (fillPrice != null) {
            resolvedSlPrice = isLong ? fillPrice - slPts : fillPrice + slPts;
          } else {
            logger.warn({ contract }, "SL points configured but entry price unavailable — skipping SL");
          }
        }
      }

      if (resolvedTpPrice != null || resolvedSlPrice != null) {
        logger.info({ contract, resolvedTpPrice, resolvedSlPrice, fillPrice }, "Placing bracket orders");

        const bracketResult = await placeBracketOrders({
          contractId: resolvedContractId,
          entrySide: side,
          size: isFlip ? Math.min(safeSize, size) : safeSize,
          tpPrice: resolvedTpPrice,
          slPrice: resolvedSlPrice,
        });

        // Persist bracket to DB for monitor cleanup
        await db.insert(bracketOrdersTable).values({
          entryOrderId: result.orderId ?? null,
          contract: contract.toUpperCase(),
          contractId: resolvedContractId,
          side,
          entryPrice: fillPrice ?? null,
          tpPrice: resolvedTpPrice,
          slPrice: resolvedSlPrice,
          tpOrderId: bracketResult.tpOrderId ?? null,
          slOrderId: bracketResult.slOrderId ?? null,
          status: "active",
        });

        const tpStr = resolvedTpPrice != null ? `TP@${resolvedTpPrice}` : "";
        const slStr = resolvedSlPrice != null ? `SL@${resolvedSlPrice}` : "";
        await db.insert(activityLogsTable).values({
          eventType: "order_placed",
          message: `Bracket orders placed for ${contract}: ${[tpStr, slStr].filter(Boolean).join(", ")}`,
          details: JSON.stringify({
            tpOrderId: bracketResult.tpOrderId,
            slOrderId: bracketResult.slOrderId,
            tpError: bracketResult.tpError,
            slError: bracketResult.slError,
          }),
        });

        if (bracketResult.tpOrderId || bracketResult.slOrderId) {
          void notifyBracketPlaced({
            contract,
            side,
            entryPrice: fillPrice,
            tpPrice: resolvedTpPrice,
            slPrice: resolvedSlPrice,
          });
        }
      }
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

/**
 * Attempts to get the entry price for bracket order calculations.
 * Tries: (1) live position averagePrice, (2) fallback price from webhook.
 * Small delay allows market order to settle before querying.
 */
async function getEntryPrice(contractId: string, webhookPrice?: number): Promise<number | null> {
  await new Promise((r) => setTimeout(r, 600)); // allow market order to settle
  const pos = await getOpenPosition(contractId);
  if (pos.status === "open" && pos.averagePrice != null) {
    return pos.averagePrice;
  }
  if (webhookPrice != null && Number.isFinite(webhookPrice)) {
    logger.info({ contractId, webhookPrice }, "Using webhook price as entry price fallback");
    return webhookPrice;
  }
  return null;
}

router.post("/webhook", async (req, res): Promise<void> => {
  const parsed = ReceiveWebhookBody.safeParse(req.body);

  if (!parsed.success) {
    const rawBody = JSON.stringify(req.body ?? "").slice(0, 500);
    logger.warn({ errors: parsed.error.flatten(), rawBody }, "Webhook payload failed validation — rejected");
    void db.insert(activityLogsTable).values({
      eventType: "webhook_received",
      message: "Invalid webhook payload — rejected",
      details: `${parsed.error.message} | body: ${rawBody}`,
    });
    res.status(400).json({ error: "Invalid request", details: parsed.error.message });
    return;
  }

  const { contract: rawContract, side, size, order_type: orderType } = parsed.data;
  const contract = normalizeSymbol(rawContract);
  const aliased = contract !== rawContract.toUpperCase().trim();

  // ── Guard 1: Deduplication (60-second window) ──
  const fingerprint = `${contract}-${side}-${size}`;
  if (recentSignals.has(fingerprint)) {
    logger.warn({ fingerprint, contract, side, size }, "Duplicate signal rejected — within 60s window");
    void db.insert(activityLogsTable).values({
      eventType: "webhook_received",
      message: `🔁 Duplicate signal rejected: ${fingerprint}`,
      details: JSON.stringify({ fingerprint, ...parsed.data, resolvedContract: contract }),
    });
    void notifyDuplicateSignal({ contract, side, size, fingerprint });
    res.status(200).json({ success: true, message: "Duplicate signal — ignored" });
    return;
  }

  // ── Guard 2: Per-contract in-flight lock ──
  if (inFlightLocks.has(contract)) {
    logger.warn({ contract, side, size }, "Order in-flight for contract — signal rejected");
    void db.insert(activityLogsTable).values({
      eventType: "webhook_received",
      message: `⏳ Signal rejected — order in-flight for ${contract}`,
      details: JSON.stringify({ ...parsed.data, resolvedContract: contract }),
    });
    void notifySignalInFlight({ contract, side, size });
    res.status(200).json({ success: true, message: "Order in-flight — signal ignored" });
    return;
  }

  // Register dedup fingerprint — auto-expires after 60 seconds
  recentSignals.set(fingerprint, true);
  setTimeout(() => recentSignals.delete(fingerprint), 60_000);

  // Acquire per-contract in-flight lock — released in finally block below
  inFlightLocks.set(contract, true);

  void db.insert(activityLogsTable).values({
    eventType: "webhook_received",
    message: `Signal received: ${side.toUpperCase()} ${size} ${contract}${aliased ? ` (via ${rawContract})` : ""}`,
    details: JSON.stringify({ ...parsed.data, resolvedContract: contract }),
  });

  // ── Respond to TradingView IMMEDIATELY ──
  res.status(200).json({ success: true, message: "Signal received — processing order" });

  // Process the order in the background; always release the lock when done
  void processWebhookOrder(parsed.data).finally(() => {
    inFlightLocks.delete(contract);
  });
});

export default router;
