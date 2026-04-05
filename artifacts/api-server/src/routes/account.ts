import { Router, type IRouter } from "express";
import { GetAccountResponse } from "@workspace/api-zod";
import { authenticate, getToken, getUsername, getAccountId, isAuthConfigured } from "../lib/projectx";
import { db, activityLogsTable } from "@workspace/db";

const router: IRouter = Router();

router.get("/account", async (req, res): Promise<void> => {
  if (!isAuthConfigured()) {
    res.json(
      GetAccountResponse.parse({
        authenticated: false,
        error: "PROJECTX_USERNAME, PROJECTX_API_KEY, or PROJECTX_ACCOUNT_ID not configured",
      })
    );
    return;
  }

  const token = await getToken();
  if (!token) {
    await db.insert(activityLogsTable).values({
      eventType: "auth_failure",
      message: "Failed to authenticate with ProjectX",
    });

    res.json(
      GetAccountResponse.parse({
        authenticated: false,
        error: "Authentication failed — check your API key and username",
      })
    );
    return;
  }

  await db.insert(activityLogsTable).values({
    eventType: "auth_success",
    message: "Successfully authenticated with ProjectX",
  });

  res.json(
    GetAccountResponse.parse({
      authenticated: true,
      username: getUsername() ?? null,
      accountId: String(getAccountId()),
    })
  );
});

export default router;
