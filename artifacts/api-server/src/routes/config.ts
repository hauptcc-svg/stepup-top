import { Router, type IRouter } from "express";
import { db, botConfigTable } from "@workspace/db";
import { GetConfigResponse, UpdateConfigBody, UpdateConfigResponse } from "@workspace/api-zod";

const router: IRouter = Router();

async function ensureConfig() {
  const [cfg] = await db.select().from(botConfigTable).limit(1);
  if (!cfg) {
    const [created] = await db
      .insert(botConfigTable)
      .values({
        enabled: true,
        defaultSize: 1,
        maxPositionSize: 1,
        allowedContracts: "ES,NQ,MES,MNQ,YM",
        telegramEnabled: false,
        tpPoints: null,
        slPoints: null,
      })
      .returning();
    return created;
  }
  return cfg;
}

router.get("/config", async (_req, res): Promise<void> => {
  const cfg = await ensureConfig();
  res.json(
    GetConfigResponse.parse({
      enabled: cfg.enabled,
      defaultSize: cfg.defaultSize,
      maxPositionSize: cfg.maxPositionSize,
      allowedContracts: cfg.allowedContracts.split(",").map((c) => c.trim()),
      telegramEnabled: cfg.telegramEnabled,
      tpPoints: cfg.tpPoints ?? null,
      slPoints: cfg.slPoints ?? null,
    })
  );
});

router.put("/config", async (req, res): Promise<void> => {
  const parsed = UpdateConfigBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request", details: parsed.error.message });
    return;
  }

  const existing = await ensureConfig();
  const updates = parsed.data;

  const [cfg] = await db
    .update(botConfigTable)
    .set({
      enabled: updates.enabled ?? existing.enabled,
      defaultSize: updates.defaultSize ?? existing.defaultSize,
      maxPositionSize: updates.maxPositionSize ?? existing.maxPositionSize,
      allowedContracts: updates.allowedContracts
        ? updates.allowedContracts.join(",")
        : existing.allowedContracts,
      telegramEnabled: updates.telegramEnabled ?? existing.telegramEnabled,
      tpPoints: "tpPoints" in updates ? (updates.tpPoints ?? null) : existing.tpPoints,
      slPoints: "slPoints" in updates ? (updates.slPoints ?? null) : existing.slPoints,
    })
    .returning();

  res.json(
    UpdateConfigResponse.parse({
      enabled: cfg.enabled,
      defaultSize: cfg.defaultSize,
      maxPositionSize: cfg.maxPositionSize,
      allowedContracts: cfg.allowedContracts.split(",").map((c) => c.trim()),
      telegramEnabled: cfg.telegramEnabled,
      tpPoints: cfg.tpPoints ?? null,
      slPoints: cfg.slPoints ?? null,
    })
  );
});

export default router;
