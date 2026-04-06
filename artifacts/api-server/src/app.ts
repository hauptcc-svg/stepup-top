import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());

// Accept JSON bodies regardless of Content-Type header.
// TradingView webhooks sometimes arrive with Content-Type: text/plain
// instead of application/json, which would leave req.body undefined.
app.use(express.json({ type: ["application/json", "text/plain", "*/*"] }));
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

// ── Error handler for non-JSON bodies sent to /api/webhook ────────────────
// TradingView alert names (e.g. "Any Alert", "Long Entry", "Short Entry")
// arrive as plain text and fail JSON.parse. We return HTTP 200 so TradingView
// doesn't mark those auxiliary alerts as failed deliveries.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error & { type?: string; status?: number }, req: Request, res: Response, _next: NextFunction) => {
  if (err.type === "entity.parse.failed" && req.path.includes("/webhook")) {
    logger.info({ body: String(req.body ?? "").slice(0, 200) }, "Webhook received non-JSON body — ignoring");
    res.status(200).json({ success: false, message: "Ignored: non-JSON payload" });
    return;
  }
  // For all other errors, return a generic 500
  logger.error({ err }, "Unhandled middleware error");
  res.status(500).json({ error: "Internal server error" });
});

export default app;
