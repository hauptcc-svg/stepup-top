import { pgTable, text, serial, timestamp, integer, real } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const ordersTable = pgTable("orders", {
  id: serial("id").primaryKey(),
  orderId: text("order_id"),
  contract: text("contract").notNull(),
  side: text("side").notNull(), // buy | sell
  size: integer("size").notNull(),
  orderType: text("order_type").notNull().default("market"), // market | limit
  price: real("price"),
  status: text("status").notNull().default("pending"), // filled | rejected | pending | cancelled
  errorMessage: text("error_message"),
  source: text("source").notNull().default("webhook"), // webhook | manual
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertOrderSchema = createInsertSchema(ordersTable).omit({
  id: true,
  createdAt: true,
});

export type InsertOrder = z.infer<typeof insertOrderSchema>;
export type Order = typeof ordersTable.$inferSelect;
