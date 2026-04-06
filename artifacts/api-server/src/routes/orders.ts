import { Router, type IRouter } from "express";
import { db, ordersTable, activityLogsTable, botConfigTable } from "@workspace/db";
import {
  ListOrdersResponse,
  GetOrderStatsResponse,
  PlaceTestOrderBody,
  PlaceTestOrderResponse,
  GetLogsResponse,
} from "@workspace/api-zod";
import { placeOrder, resolveContractId, normalizeSymbol } from "../lib/projectx";
import { desc, count, eq, gte, sql } from "drizzle-orm";

const router: IRouter = Router();

router.get("/orders", async (_req, res): Promise<void> => {
  const orders = await db
    .select()
    .from(ordersTable)
    .orderBy(desc(ordersTable.createdAt))
    .limit(200);
  // Zod schema expects orderId as string | undefined, not null — normalize here
  const normalized = orders.map((o) => ({ ...o, orderId: o.orderId ?? undefined }));
  res.json(ListOrdersResponse.parse(normalized));
});

router.get("/orders/stats", async (_req, res): Promise<void> => {
  const allOrders = await db.select().from(ordersTable);

  const now = new Date();
  const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const totalOrders = allOrders.length;
  const filledOrders = allOrders.filter((o) => o.status === "filled").length;
  const rejectedOrders = allOrders.filter((o) => o.status === "rejected").length;
  const webhookOrders = allOrders.filter((o) => o.source === "webhook").length;
  const manualOrders = allOrders.filter((o) => o.source === "manual").length;
  const buyOrders = allOrders.filter((o) => o.side === "buy").length;
  const sellOrders = allOrders.filter((o) => o.side === "sell").length;
  const last24hOrders = allOrders.filter((o) => o.createdAt >= since24h).length;

  const contractCounts: Record<string, number> = {};
  for (const o of allOrders) {
    contractCounts[o.contract] = (contractCounts[o.contract] ?? 0) + 1;
  }
  const topContract = Object.entries(contractCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  res.json(
    GetOrderStatsResponse.parse({
      totalOrders,
      filledOrders,
      rejectedOrders,
      webhookOrders,
      manualOrders,
      buyOrders,
      sellOrders,
      topContract,
      last24hOrders,
    })
  );
});

router.post("/orders/test", async (req, res): Promise<void> => {
  const parsed = PlaceTestOrderBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.message });
    return;
  }

  const { contract: rawContract, side, size, order_type: orderType, price } = parsed.data;

  // Normalize symbol (e.g. NAS100 → MNQ) then resolve to a TopstepX contract ID
  const contract = normalizeSymbol(rawContract);
  const resolvedContractId = await resolveContractId(contract);
  if (!resolvedContractId) {
    res.status(400).json({
      success: false,
      message: `Unknown contract: "${contract}". Could not resolve to an active TopstepX contract.`,
    });
    return;
  }

  const orderSide: 0 | 1 = side === "buy" ? 0 : 1;
  const orderTypeCode: 1 | 2 = orderType === "limit" ? 1 : 2;

  const result = await placeOrder({
    contractId: resolvedContractId,
    side: orderSide,
    size,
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
        size,
        orderType: orderType ?? "market",
        price: price ?? null,
        status: "filled",
        source: "manual",
      })
      .returning();

    await db.insert(activityLogsTable).values({
      eventType: "order_placed",
      message: `Manual test order: ${side.toUpperCase()} ${size} ${contract} (ID: ${result.orderId})`,
      details: JSON.stringify({ orderId: result.orderId }),
    });

    res.json(
      PlaceTestOrderResponse.parse({
        success: true,
        orderId: result.orderId ?? undefined,
        contract: order.contract,
        side: order.side,
        size: order.size,
        message: "Test order placed successfully",
        timestamp: order.createdAt.toISOString(),
      })
    );
  } else {
    await db.insert(ordersTable).values({
      orderId: null,
      contract: contract.toUpperCase(),
      side,
      size,
      orderType: orderType ?? "market",
      price: price ?? null,
      status: "rejected",
      errorMessage: result.errorMessage ?? null,
      source: "manual",
    });

    await db.insert(activityLogsTable).values({
      eventType: "order_failed",
      message: `Manual test order failed: ${side.toUpperCase()} ${size} ${contract}`,
      details: result.errorMessage ?? undefined,
    });

    res.status(400).json({
      success: false,
      message: result.errorMessage ?? "Order failed",
    });
  }
});

router.get("/logs", async (_req, res): Promise<void> => {
  const logs = await db
    .select()
    .from(activityLogsTable)
    .orderBy(desc(activityLogsTable.createdAt))
    .limit(100);
  res.json(GetLogsResponse.parse(logs));
});

export default router;
