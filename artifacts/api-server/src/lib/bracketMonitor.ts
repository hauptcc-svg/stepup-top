import { eq } from "drizzle-orm";
import { db, bracketOrdersTable, activityLogsTable } from "@workspace/db";
import { getOpenPosition, cancelOrder } from "./projectx";
import { notifyBracketClosed } from "./telegram";
import { logger } from "./logger";

const MONITOR_INTERVAL_MS = 5_000; // 5 seconds

/**
 * In-memory guard: bracket IDs currently being processed.
 * Prevents a slow poll cycle from overlapping with the next cycle and
 * double-firing the "position closed" notification.
 */
const processingIds = new Set<number>();

async function checkActiveBrackets(): Promise<void> {
  let active: typeof bracketOrdersTable.$inferSelect[];

  try {
    const rows = await db.select().from(bracketOrdersTable);
    active = rows.filter((r) => r.status === "active");
  } catch (err) {
    logger.error({ err }, "bracketMonitor: failed to query active brackets");
    return;
  }

  if (active.length === 0) return;

  logger.info({ count: active.length }, "bracketMonitor: checking active brackets");

  for (const bracket of active) {
    // Skip if another cycle is already handling this bracket
    if (processingIds.has(bracket.id)) {
      logger.info({ bracketId: bracket.id }, "bracketMonitor: already in-flight — skipping");
      continue;
    }

    processingIds.add(bracket.id);

    try {
      const posResult = await getOpenPosition(bracket.contractId);

      if (posResult.status === "error") {
        logger.warn({ bracketId: bracket.id, reason: posResult.reason }, "bracketMonitor: position check failed — skipping");
        continue;
      }

      if (posResult.status === "flat") {
        logger.info({ bracketId: bracket.id, contract: bracket.contract }, "bracketMonitor: position flat — closing bracket");

        // ── 1. Mark closed in DB FIRST ───────────────────────────────────────
        // This ensures the next poll cycle's query returns this row with
        // status="closed" even if the subsequent steps are slow.
        await db
          .update(bracketOrdersTable)
          .set({ status: "closed", closedBy: "tp_or_sl", updatedAt: new Date() })
          .where(eq(bracketOrdersTable.id, bracket.id));

        // ── 2. Cancel any remaining bracket orders (best-effort) ─────────────
        if (bracket.tpOrderId) {
          const cancelled = await cancelOrder(bracket.tpOrderId).catch(() => false);
          logger.info({ tpOrderId: bracket.tpOrderId, cancelled }, "bracketMonitor: attempted TP order cancel");
        }
        if (bracket.slOrderId) {
          const cancelled = await cancelOrder(bracket.slOrderId).catch(() => false);
          logger.info({ slOrderId: bracket.slOrderId, cancelled }, "bracketMonitor: attempted SL order cancel");
        }

        // ── 3. Activity log ──────────────────────────────────────────────────
        await db.insert(activityLogsTable).values({
          eventType: "order_placed",
          message: `📊 Bracket closed for ${bracket.contract} — position flat (TP or SL hit)`,
          details: JSON.stringify({
            bracketId: bracket.id,
            tpOrderId: bracket.tpOrderId,
            slOrderId: bracket.slOrderId,
            tpPrice: bracket.tpPrice,
            slPrice: bracket.slPrice,
          }),
        }).catch((err) => {
          logger.warn({ err }, "bracketMonitor: failed to write activity log — continuing");
        });

        // ── 4. Telegram notification ─────────────────────────────────────────
        await notifyBracketClosed({
          contract: bracket.contract,
          tpPrice: bracket.tpPrice,
          slPrice: bracket.slPrice,
        }).catch(() => null);

        logger.info({ bracketId: bracket.id, contract: bracket.contract }, "bracketMonitor: bracket closed and notified");
      }
      // status === "open" — position still active, nothing to do
    } catch (err) {
      logger.error({ err, bracketId: bracket.id }, "bracketMonitor: error processing bracket");
    } finally {
      // Always release the lock so future cycles can re-evaluate if needed
      processingIds.delete(bracket.id);
    }
  }
}

export function startBracketMonitor(): void {
  logger.info({ intervalMs: MONITOR_INTERVAL_MS }, "Bracket monitor started");
  setInterval(() => {
    checkActiveBrackets().catch((err) => {
      logger.error({ err }, "bracketMonitor: unhandled error in check loop");
    });
  }, MONITOR_INTERVAL_MS);
}
