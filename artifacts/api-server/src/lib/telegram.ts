import { logger } from "./logger";

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim();
const BASE_URL = () => `https://api.telegram.org/bot${BOT_TOKEN}`;

export function isTelegramConfigured(): boolean {
  return !!BOT_TOKEN && !!process.env.TELEGRAM_CHAT_ID?.trim();
}

export function getChatId(): string | null {
  return process.env.TELEGRAM_CHAT_ID?.trim() || null;
}

export async function sendMessage(chatId: string, text: string, parseMode: "HTML" | "Markdown" = "HTML"): Promise<boolean> {
  if (!BOT_TOKEN) return false;
  try {
    const res = await fetch(`${BASE_URL()}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: parseMode }),
    });
    const data = (await res.json()) as { ok: boolean; description?: string };
    if (!data.ok) {
      logger.error({ description: data.description }, "Telegram sendMessage failed");
    }
    return data.ok;
  } catch (err) {
    logger.error({ err }, "Telegram sendMessage error");
    return false;
  }
}

export async function notifyOrderFilled(opts: {
  contract: string;
  side: string;
  size: number;
  orderId?: string | null;
  via?: string;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  const emoji = opts.side === "buy" ? "🟢" : "🔴";
  const via = opts.via ? ` <i>(via ${opts.via})</i>` : "";
  const msg =
    `${emoji} <b>ORDER FILLED</b>${via}\n` +
    `Contract: <b>${opts.contract}</b>\n` +
    `Side: <b>${opts.side.toUpperCase()}</b>\n` +
    `Size: <b>${opts.size}</b>\n` +
    (opts.orderId ? `Order ID: <code>${opts.orderId}</code>` : "");
  await sendMessage(chatId, msg);
}

export async function notifyOrderRejected(opts: {
  contract: string;
  side: string;
  size: number;
  reason?: string | null;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  const msg =
    `⚠️ <b>ORDER REJECTED</b>\n` +
    `Contract: <b>${opts.contract}</b>\n` +
    `Side: <b>${opts.side.toUpperCase()}</b>\n` +
    `Size: <b>${opts.size}</b>\n` +
    (opts.reason ? `Reason: ${opts.reason}` : "No reason provided");
  await sendMessage(chatId, msg);
}

export async function notifyPositionFlip(opts: {
  contract: string;
  side: string;
  effectiveSize: number;
  originalSize: number;
  existingNetSize: number;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  const wasDir = opts.existingNetSize > 0 ? "LONG" : "SHORT";
  const wasSize = Math.abs(opts.existingNetSize);
  const newDir = opts.side === "buy" ? "LONG" : "SHORT";
  const msg =
    `🔄 <b>POSITION FLIP</b>\n` +
    `Contract: <b>${opts.contract}</b>\n` +
    `Was: ${wasDir} ${wasSize} → Now: ${newDir} ${opts.originalSize}\n` +
    `Sent: <b>${opts.side.toUpperCase()} ${opts.effectiveSize}</b> (${wasSize} to close + ${opts.originalSize} to open)`;
  await sendMessage(chatId, msg);
}

export async function notifyDuplicateSignal(opts: {
  contract: string;
  side: string;
  size: number;
  fingerprint: string;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  await sendMessage(
    chatId,
    `🔁 <b>DUPLICATE SIGNAL REJECTED</b>\n` +
    `Contract: <b>${opts.contract}</b>\n` +
    `Side: <b>${opts.side.toUpperCase()}</b> | Size: <b>${opts.size}</b>\n` +
    `Fingerprint: <code>${opts.fingerprint}</code>\n` +
    `Reason: Identical signal received within 60s window — ignored`
  );
}

export async function notifySignalInFlight(opts: {
  contract: string;
  side: string;
  size: number;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  await sendMessage(
    chatId,
    `⏳ <b>SIGNAL REJECTED — ORDER IN-FLIGHT</b>\n` +
    `Contract: <b>${opts.contract}</b>\n` +
    `Side: <b>${opts.side.toUpperCase()}</b> | Size: <b>${opts.size}</b>\n` +
    `Reason: A previous order for <b>${opts.contract}</b> is still being processed`
  );
}

export async function notifyBotDisabled(contract: string, side: string): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  await sendMessage(chatId, `🚫 <b>Alert received but bot is DISABLED</b>\n${side.toUpperCase()} ${contract} — skipped`);
}

export async function notifySkippedSameDirection(opts: {
  contract: string;
  side: string;
  currentNetSize: number;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  const dir = opts.currentNetSize > 0 ? "LONG" : "SHORT";
  const size = Math.abs(opts.currentNetSize);
  await sendMessage(
    chatId,
    `⏭️ <b>SIGNAL SKIPPED — Already ${dir}</b>\n` +
    `Contract: <b>${opts.contract}</b>\n` +
    `Signal: <b>${opts.side.toUpperCase()}</b> (same direction as current ${dir} ${size})\n` +
    `<i>Same-direction guard active — no pyramid entries.</i>`
  );
}

export async function notifyPositionSizeExceeded(opts: {
  contract: string;
  side: string;
  requestedSize: number;
  maxSize: number;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  await sendMessage(
    chatId,
    `🛑 <b>ORDER BLOCKED — Max Position Size</b>\n` +
    `Contract: <b>${opts.contract}</b>\n` +
    `Signal: <b>${opts.side.toUpperCase()} ${opts.requestedSize}</b>\n` +
    `Max allowed: <b>${opts.maxSize}</b>\n` +
    `<i>Increase Max Position Size in bot config to allow this.</i>`
  );
}

export async function notifyBracketPlaced(opts: {
  contract: string;
  side: string;
  entryPrice?: number | null;
  tpPrice?: number | null;
  slPrice?: number | null;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  const entryPart = opts.entryPrice != null ? `Entry: <b>${opts.entryPrice}</b> | ` : "";
  const tpPart = opts.tpPrice != null ? `TP: <b>${opts.tpPrice}</b>` : "TP: —";
  const slPart = opts.slPrice != null ? `SL: <b>${opts.slPrice}</b>` : "SL: —";
  await sendMessage(
    chatId,
    `🎯 <b>Bracket set — ${opts.contract}</b>\n${entryPart}${tpPart} | ${slPart}`
  );
}

export async function notifyTpHit(opts: {
  contract: string;
  tpPrice: number;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  await sendMessage(
    chatId,
    `✅ <b>TP HIT — ${opts.contract}</b>\nClosed at <b>${opts.tpPrice}</b>`
  );
}

export async function notifySlHit(opts: {
  contract: string;
  slPrice: number;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  await sendMessage(
    chatId,
    `🛑 <b>SL HIT — ${opts.contract}</b>\nClosed at <b>${opts.slPrice}</b>`
  );
}

export async function notifyBracketClosed(opts: {
  contract: string;
  tpPrice?: number | null;
  slPrice?: number | null;
}): Promise<void> {
  const chatId = getChatId();
  if (!chatId) return;
  await sendMessage(
    chatId,
    `📊 <b>POSITION CLOSED — ${opts.contract}</b>\n` +
    (opts.tpPrice != null ? `TP was set at ${opts.tpPrice}\n` : "") +
    (opts.slPrice != null ? `SL was set at ${opts.slPrice}\n` : "") +
    `<i>Remaining bracket orders cancelled.</i>`
  );
}

export async function setWebhook(webhookUrl: string): Promise<boolean> {
  if (!BOT_TOKEN) return false;
  try {
    const res = await fetch(`${BASE_URL()}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: webhookUrl }),
    });
    const data = (await res.json()) as { ok: boolean; description?: string };
    logger.info({ ok: data.ok, description: data.description }, "Telegram webhook set");
    return data.ok;
  } catch (err) {
    logger.error({ err }, "Failed to set Telegram webhook");
    return false;
  }
}

export async function deleteWebhook(): Promise<void> {
  if (!BOT_TOKEN) return;
  await fetch(`${BASE_URL()}/deleteWebhook`, { method: "POST" }).catch(() => null);
}

export async function getBotInfo(): Promise<{ username: string; id: number } | null> {
  if (!BOT_TOKEN) return null;
  try {
    const res = await fetch(`${BASE_URL()}/getMe`);
    const data = (await res.json()) as { ok: boolean; result?: { username: string; id: number } };
    return data.ok ? (data.result ?? null) : null;
  } catch {
    return null;
  }
}
