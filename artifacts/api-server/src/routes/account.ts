import { Router, type IRouter } from "express";
import { GetAccountResponse } from "@workspace/api-zod";
import { authenticate, getToken, getUsername, getAccountId, getResolvedAccountId, searchAccounts, isAuthConfigured } from "../lib/projectx";
import { db, activityLogsTable } from "@workspace/db";

const router: IRouter = Router();

router.get("/account", async (req, res): Promise<void> => {
  if (!isAuthConfigured()) {
    res.json(
      GetAccountResponse.parse({
        authenticated: false,
        error: "PROJECTX_USERNAME or PROJECTX_API_KEY not configured",
      })
    );
    return;
  }

  const token = await getToken();
  if (!token) {
    await db.insert(activityLogsTable).values({
      eventType: "auth_failure",
      message: "Failed to authenticate with ProjectX — check API key in secrets",
    });

    res.json(
      GetAccountResponse.parse({
        authenticated: false,
        error: "Authentication failed — errorCode 3 means invalid API key. Generate a new key at your ProjectX/TopstepX portal.",
      })
    );
    return;
  }

  await db.insert(activityLogsTable).values({
    eventType: "auth_success",
    message: "Successfully authenticated with ProjectX",
  });

  // Fetch live account data from ProjectX
  const accounts = await searchAccounts();
  const configuredId = getAccountId();
  // Match the configured account ID, or fall back to first account
  const account = accounts.find(a => a.id === configuredId) ?? accounts[0];

  res.json(
    GetAccountResponse.parse({
      authenticated: true,
      username: getUsername() ?? null,
      accountId: account ? String(account.id) : String(configuredId),
      balance: account?.balance ?? null,
      canTrade: account?.canTrade ?? null,
      accountName: account?.name ?? null,
    })
  );
});

// Debug endpoint — returns raw position data directly from the TopstepX API.
// Use this to identify the correct field name for position size.
// e.g. GET /api/debug/positions
router.get("/debug/positions", async (req, res): Promise<void> => {
  const token = await getToken();
  if (!token) {
    res.status(401).json({ error: "Authentication failed" });
    return;
  }

  const accountId = await getResolvedAccountId();
  if (!accountId) {
    res.status(400).json({ error: "No trading account found" });
    return;
  }

  try {
    const POSITION_SEARCH_URL = `${process.env.PROJECTX_API_BASE ?? "https://api.topstepx.com"}/api/Position/searchOpen`;
    const response = await fetch(POSITION_SEARCH_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ accountId }),
    });

    const rawBody = await response.text();
    let parsed: unknown;
    try { parsed = JSON.parse(rawBody); } catch { parsed = rawBody; }

    res.json({
      accountId,
      httpStatus: response.status,
      raw: parsed,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export default router;
