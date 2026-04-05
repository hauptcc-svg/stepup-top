import { Router, type IRouter } from "express";
import { GetAccountResponse } from "@workspace/api-zod";
import { authenticate, getToken, getUsername, getAccountId, searchAccounts, isAuthConfigured } from "../lib/projectx";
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

export default router;
