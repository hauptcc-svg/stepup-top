import { Router, type IRouter } from "express";
import { db, ordersTable, activityLogsTable, botConfigTable } from "@workspace/db";
import { desc, gte } from "drizzle-orm";
import { sendMessage, isTelegramConfigured, getChatId, getBotInfo, setWebhook } from "../lib/telegram";
import { searchAccounts, flattenAll } from "../lib/projectx";

const router: IRouter = Router();

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: { id: number; username?: string; first_name?: string };
    chat: { id: number; type: string };
    text?: string;
    date: number;
  };
}

async function getConfig() {
  const [cfg] = await db.select().from(botConfigTable).limit(1);
  return cfg;
}

async function handleCommand(chatId: number, text: string): Promise<void> {
  const cid = String(chatId);
  const cmd = text.split(" ")[0].toLowerCase().replace("@", "").split("@")[0];

  switch (cmd) {
    case "/start":
    case "/help": {
      await sendMessage(
        cid,
        `🤖 <b>TopstepX Trading Bot</b>\n\n` +
          `Your Chat ID is: <code>${chatId}</code>\n` +
          `(Save this as <b>TELEGRAM_CHAT_ID</b> in Replit secrets if not already set)\n\n` +
          `<b>Available commands:</b>\n` +
          `/status — Bot & account status\n` +
          `/balance — Live account balance\n` +
          `/trades — Today's order history\n` +
          `/pnl — Today's P&amp;L summary\n` +
          `/flatten — Close ALL open positions\n` +
          `/enable — Turn bot ON\n` +
          `/disable — Turn bot OFF\n` +
          `/help — Show this message`
      );
      break;
    }

    case "/status": {
      const cfg = await getConfig();
      const accounts = await searchAccounts();
      const acct = accounts[0];
      const enabled = cfg?.enabled ?? false;
      const balance = acct?.balance != null ? `$${acct.balance.toLocaleString("en-US", { minimumFractionDigits: 2 })}` : "N/A";
      const canTrade = acct?.canTrade ? "✅ CAN TRADE" : "🚫 CANNOT TRADE";

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todaysOrders = await db.select().from(ordersTable).where(gte(ordersTable.createdAt, today));
      const filled = todaysOrders.filter((o) => o.status === "filled").length;
      const rejected = todaysOrders.filter((o) => o.status === "rejected").length;

      await sendMessage(
        cid,
        `📊 <b>Bot Status</b>\n\n` +
          `Bot: ${enabled ? "🟢 ENABLED" : "🔴 DISABLED"}\n` +
          `Account: ${canTrade}\n` +
          `Balance: <b>${balance}</b>\n` +
          `Today: ${filled} filled, ${rejected} rejected\n` +
          `Allowed contracts: ${cfg?.allowedContracts ?? "N/A"}`
      );
      break;
    }

    case "/balance": {
      const accounts = await searchAccounts();
      const acct = accounts[0];
      if (!acct) {
        await sendMessage(cid, "❌ Could not fetch account info");
        break;
      }
      const balance = `$${acct.balance.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
      const canTrade = acct.canTrade ? "✅ CAN TRADE" : "🚫 CANNOT TRADE";
      await sendMessage(cid, `💰 <b>Account Balance</b>\n\n${balance}\n${canTrade}\n<i>${acct.name}</i>`);
      break;
    }

    case "/trades": {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const orders = await db
        .select()
        .from(ordersTable)
        .where(gte(ordersTable.createdAt, today))
        .orderBy(desc(ordersTable.createdAt))
        .limit(20);

      if (orders.length === 0) {
        await sendMessage(cid, "📋 No trades today yet.");
        break;
      }

      const lines = orders.map((o) => {
        const emoji = o.status === "filled" ? (o.side === "buy" ? "🟢" : "🔴") : "⚠️";
        const time = o.createdAt.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
        return `${emoji} ${time} ${o.side.toUpperCase()} ${o.size} ${o.contract} — ${o.status}`;
      });

      await sendMessage(cid, `📋 <b>Today's Trades (${orders.length})</b>\n\n${lines.join("\n")}`);
      break;
    }

    case "/pnl": {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const orders = await db
        .select()
        .from(ordersTable)
        .where(gte(ordersTable.createdAt, today));

      const filled = orders.filter((o) => o.status === "filled");
      const rejected = orders.filter((o) => o.status === "rejected");
      const buys = filled.filter((o) => o.side === "buy").length;
      const sells = filled.filter((o) => o.side === "sell").length;

      await sendMessage(
        cid,
        `📈 <b>Today's Summary</b>\n\n` +
          `Total orders: ${orders.length}\n` +
          `Filled: ${filled.length} (${buys} buys, ${sells} sells)\n` +
          `Rejected: ${rejected.length}\n\n` +
          `<i>P&amp;L data comes from your TopstepX dashboard</i>`
      );
      break;
    }

    case "/enable": {
      await db.update(botConfigTable).set({ enabled: true });
      await sendMessage(cid, "✅ <b>Bot ENABLED</b> — will execute incoming alerts");
      await db.insert(activityLogsTable).values({
        eventType: "bot_event",
        message: "Bot enabled via Telegram command",
      });
      break;
    }

    case "/disable": {
      await db.update(botConfigTable).set({ enabled: false });
      await sendMessage(cid, "🔴 <b>Bot DISABLED</b> — alerts will be ignored");
      await db.insert(activityLogsTable).values({
        eventType: "bot_event",
        message: "Bot disabled via Telegram command",
      });
      break;
    }

    case "/flatten": {
      await sendMessage(cid, "⏳ Flattening all positions...");
      const result = await flattenAll();
      if (result.success) {
        const msg = result.closed === 0
          ? "✅ <b>Already flat</b> — no open positions found."
          : `✅ <b>All positions flattened!</b> (${result.closed} contract${result.closed !== 1 ? "s" : ""} closed)`;
        await sendMessage(cid, msg);
        await db.insert(activityLogsTable).values({
          eventType: "bot_event",
          message: `All positions flattened via Telegram command (${result.closed} closed)`,
        });
      } else {
        await sendMessage(cid, `⚠️ Flatten failed: ${result.errorMessage ?? "Unknown error"}`);
      }
      break;
    }

    default: {
      await sendMessage(
        cid,
        `Unknown command. Send /help to see available commands.`
      );
    }
  }
}

// Incoming webhook from Telegram
router.post("/telegram/webhook", async (req, res): Promise<void> => {
  res.sendStatus(200); // Always ack immediately

  const update = req.body as TelegramUpdate;
  const msg = update.message;
  if (!msg?.text) return;

  const chatId = msg.chat.id;
  const text = msg.text.trim();

  // Only handle commands (starting with /)
  if (!text.startsWith("/")) return;

  // Security: only respond to the configured chat ID (if set)
  const allowedChatId = getChatId();
  if (allowedChatId && String(chatId) !== allowedChatId) {
    await sendMessage(String(chatId), "⛔ Unauthorised. This bot is private.");
    return;
  }

  await handleCommand(chatId, text).catch((err) => {
    console.error("Telegram command error:", err);
  });
});

// REST endpoint to register/update the Telegram webhook URL
router.post("/telegram/setup", async (req, res): Promise<void> => {
  const { webhookUrl } = req.body as { webhookUrl?: string };
  if (!webhookUrl) {
    res.status(400).json({ error: "webhookUrl required" });
    return;
  }

  const ok = await setWebhook(`${webhookUrl}/api/telegram/webhook`);
  res.json({ success: ok });
});

// GET endpoint to check Telegram configuration status
router.get("/telegram/status", async (_req, res): Promise<void> => {
  const configured = isTelegramConfigured();
  const botInfo = configured ? await getBotInfo() : null;
  res.json({
    configured,
    hasToken: !!process.env.TELEGRAM_BOT_TOKEN,
    hasChatId: !!process.env.TELEGRAM_CHAT_ID,
    botUsername: botInfo?.username ?? null,
  });
});

export default router;
