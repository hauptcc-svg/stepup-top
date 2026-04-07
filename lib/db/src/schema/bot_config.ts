import { pgTable, text, serial, boolean, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const botConfigTable = pgTable("bot_config", {
  id: serial("id").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  defaultSize: integer("default_size").notNull().default(1),
  maxPositionSize: integer("max_position_size").notNull().default(1),
  allowedContracts: text("allowed_contracts").notNull().default("ES,NQ,MES,MNQ,YM"),
  telegramEnabled: boolean("telegram_enabled").notNull().default(false),
  tpPoints: integer("tp_points"),
  slPoints: integer("sl_points"),
});

export const insertBotConfigSchema = createInsertSchema(botConfigTable).omit({ id: true });
export type InsertBotConfig = z.infer<typeof insertBotConfigSchema>;
export type BotConfig = typeof botConfigTable.$inferSelect;
