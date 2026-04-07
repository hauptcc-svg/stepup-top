import { pgTable, serial, text, real, timestamp } from "drizzle-orm/pg-core";

export const bracketOrdersTable = pgTable("bracket_orders", {
  id: serial("id").primaryKey(),
  entryOrderId: text("entry_order_id"),
  contract: text("contract").notNull(),
  contractId: text("contract_id").notNull(),
  side: text("side").notNull(),
  entryPrice: real("entry_price"),
  tpPrice: real("tp_price"),
  slPrice: real("sl_price"),
  tpOrderId: text("tp_order_id"),
  slOrderId: text("sl_order_id"),
  status: text("status").notNull().default("active"),
  closedBy: text("closed_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type BracketOrder = typeof bracketOrdersTable.$inferSelect;
