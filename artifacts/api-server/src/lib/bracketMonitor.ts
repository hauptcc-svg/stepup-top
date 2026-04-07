import { eq } from "drizzle-orm";
import { db, bracketOrdersTable, activityLogsTable } from "@workspace/db";
import { getOpenPosition, cancelOrder } from "./projectx";
import { notifyBracketClosed } from "./telegram";
import { logger } from "./logger";

const MONITOR_INTERVAL_MS = 30_000; // 30 seconds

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
    try {
      const posResult = await getOpenPosition(bracket.contractId);

      if (posResult.status === "error") {
        // Can't determine position — skip this tick
        logger.warn({ bracketId: bracket.id, reason: posResult.reason }, "bracketMonitor: position check failed — skipping");
        continue;
      }

      if (posResult.status === "flat") {
        // Position is closed — TP or SL was hit. Cancel remaining bracket orders.
        logger.info({ bracketId: bracket.id, contract: bracket.contract }, "bracketMonitor: position flat — cancelling remaining bracket orders");

        if (bracket.tpOrderId) {
          const cancelled = await cancelOrder(bracket.tpOrderId);
          logger.info({ tpOrderId: bracket.tpOrderId, cancelled }, "bracketMonitor: attempted TP order cancel");
        }
        if (bracket.slOrderId) {
          const cancelled = await cancelOrder(bracket.slOrderId);
          logger.info({ slOrderId: bracket.slOrderId, cancelled }, "bracketMonitor: attempted SL order cancel");
        }

        await db
          .update(bracketOrdersTable)
          .set({ status: "closed", closedBy: "tp_or_sl", updatedAt: new Date() })
          .where(eq(bracketOrdersTable.id, bracket.id));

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
        });

        await notifyBracketClosed({
          contract: bracket.contract,
          tpPrice: bracket.tpPrice,
          slPrice: bracket.slPrice,
        }).catch(() => null);
      }
      // status === "open" — position still active, nothing to do
    } catch (err) {
      logger.error({ err, bracketId: bracket.id }, "bracketMonitor: error processing bracket");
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
