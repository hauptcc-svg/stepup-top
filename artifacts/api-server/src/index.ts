import app from "./app";
import { logger } from "./lib/logger";
import { setWebhook } from "./lib/telegram";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // Auto-register Telegram webhook on startup if token is configured
  // Uses APP_URL env var if set, otherwise falls back to REPLIT_DOMAINS
  const appUrl =
    process.env.APP_URL?.trim() ||
    (process.env.REPLIT_DOMAINS
      ? `https://${process.env.REPLIT_DOMAINS.split(",")[0].trim()}`
      : null);

  if (appUrl && process.env.TELEGRAM_BOT_TOKEN) {
    setWebhook(`${appUrl}/api/telegram/webhook`)
      .then((ok) => {
        if (ok) logger.info({ appUrl }, "Telegram webhook registered");
        else logger.warn("Telegram webhook registration failed");
      })
      .catch((e) => logger.error({ err: e }, "Telegram webhook setup error"));
  }
});
