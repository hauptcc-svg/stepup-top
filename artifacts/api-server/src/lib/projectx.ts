import { logger } from "./logger";

const PROJECTX_API_BASE = "https://api.thefuturesdesk.projectx.com";
const AUTH_URL = `${PROJECTX_API_BASE}/api/Auth/loginKey`;
const ORDER_URL = `${PROJECTX_API_BASE}/api/Order/place`;

const USERNAME = process.env.PROJECTX_USERNAME;
const API_KEY = process.env.PROJECTX_API_KEY;
const ACCOUNT_ID_RAW = process.env.PROJECTX_ACCOUNT_ID ?? "";
// ProjectX account IDs may be in the form "50KTC-V2-415514-13177284" or purely numeric.
// Extract digits only as a fallback; prefer the raw value for the API call.
const ACCOUNT_ID = ACCOUNT_ID_RAW;

let cachedToken: string | null = null;
let lastAuthTime: Date | null = null;
const TOKEN_TTL_MS = 23 * 60 * 60 * 1000; // 23 hours

function isTokenExpired(): boolean {
  if (!lastAuthTime) return true;
  return Date.now() - lastAuthTime.getTime() > TOKEN_TTL_MS;
}

export async function authenticate(): Promise<boolean> {
  if (!USERNAME || !API_KEY) {
    logger.error("PROJECTX_USERNAME or PROJECTX_API_KEY not set");
    return false;
  }

  try {
    const response = await fetch(AUTH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userName: USERNAME, apiKey: API_KEY }),
    });

    if (!response.ok) {
      logger.error({ status: response.status }, "ProjectX auth HTTP error");
      return false;
    }

    const data = (await response.json()) as { success: boolean; token?: string; errorMessage?: string };

    if (data.success && data.token) {
      cachedToken = data.token;
      lastAuthTime = new Date();
      logger.info("ProjectX authentication successful");
      return true;
    } else {
      logger.error({ errorCode: (data as any).errorCode, errorMessage: data.errorMessage }, "ProjectX auth failed — check credentials in secrets");
      return false;
    }
  } catch (err) {
    logger.error({ err }, "ProjectX auth request error");
    return false;
  }
}

export async function getToken(): Promise<string | null> {
  if (cachedToken && !isTokenExpired()) {
    return cachedToken;
  }
  const ok = await authenticate();
  return ok ? cachedToken : null;
}

export interface PlaceOrderOptions {
  contractId: string;
  side: 0 | 1; // 0 = Buy, 1 = Sell
  size: number;
  orderType: 1 | 2; // 1 = Limit, 2 = Market
  limitPrice?: number | null;
  stopPrice?: number | null;
}

export interface OrderResponse {
  success: boolean;
  orderId?: string;
  errorMessage?: string;
}

export async function placeOrder(opts: PlaceOrderOptions): Promise<OrderResponse> {
  const token = await getToken();
  if (!token) {
    return { success: false, errorMessage: "Authentication failed" };
  }

  const payload = {
    accountId: ACCOUNT_ID,
    contractId: opts.contractId,
    type: opts.orderType,
    side: opts.side,
    size: opts.size,
    limitPrice: opts.limitPrice ?? null,
    stopPrice: opts.stopPrice ?? null,
    trailPrice: null,
    customTag: null,
    stopLossBracket: null,
    takeProfitBracket: null,
  };

  try {
    const response = await fetch(ORDER_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const text = await response.text();
      logger.error({ status: response.status, body: text }, "ProjectX order HTTP error");
      return { success: false, errorMessage: `HTTP ${response.status}: ${text}` };
    }

    const data = (await response.json()) as { success: boolean; orderId?: string; errorMessage?: string };

    if (data.success) {
      logger.info(
        { orderId: data.orderId, contract: opts.contractId, side: opts.side, size: opts.size },
        "Order placed successfully"
      );
      return { success: true, orderId: data.orderId };
    } else {
      logger.error({ errorMessage: data.errorMessage }, "Order placement failed");
      return { success: false, errorMessage: data.errorMessage ?? "Unknown error" };
    }
  } catch (err) {
    logger.error({ err }, "Order request error");
    return { success: false, errorMessage: String(err) };
  }
}

export function getAccountId(): string {
  return ACCOUNT_ID;
}

export function getUsername(): string | undefined {
  return USERNAME;
}

export function isAuthConfigured(): boolean {
  return !!(USERNAME && API_KEY && ACCOUNT_ID);
}
