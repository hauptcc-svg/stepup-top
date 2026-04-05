import { logger } from "./logger";

// TopstepX accounts use api.topstepx.com; other ProjectX firms use api.thefuturesdesk.projectx.com
const PROJECTX_API_BASE = process.env.PROJECTX_API_BASE ?? "https://api.topstepx.com";
const AUTH_URL = `${PROJECTX_API_BASE}/api/Auth/loginKey`;
const ORDER_URL = `${PROJECTX_API_BASE}/api/Order/place`;
const ACCOUNT_SEARCH_URL = `${PROJECTX_API_BASE}/api/Account/search`;
const CONTRACT_SEARCH_URL = `${PROJECTX_API_BASE}/api/Contract/search`;

const USERNAME = process.env.PROJECTX_USERNAME?.trim();
const API_KEY = process.env.PROJECTX_API_KEY?.trim();
// Dashboard Account ID (integer) — e.g. 29127 from the ProjectX linked accounts page
const ACCOUNT_ID_STR = process.env.PROJECTX_ACCOUNT_ID ?? "";
const ACCOUNT_ID = parseInt(ACCOUNT_ID_STR, 10) || 0;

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
    logger.info({ url: AUTH_URL, userName: USERNAME }, "Attempting ProjectX auth");
    const response = await fetch(AUTH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userName: USERNAME, apiKey: API_KEY }),
    });

    const rawBody = await response.text();

    if (!response.ok) {
      logger.error({ status: response.status, body: rawBody }, "ProjectX auth HTTP error");
      return false;
    }

    let data: { success: boolean; token?: string; errorCode?: number; errorMessage?: string };
    try {
      data = JSON.parse(rawBody);
    } catch {
      logger.error({ rawBody }, "Failed to parse ProjectX auth response");
      return false;
    }

    if (data.success && data.token) {
      cachedToken = data.token;
      lastAuthTime = new Date();
      logger.info("ProjectX authentication successful");
      return true;
    } else {
      logger.error(
        { errorCode: data.errorCode, errorMessage: data.errorMessage },
        "ProjectX auth failed — errorCode 3 = invalid API key. Generate a new key at your ProjectX/TopstepX account portal."
      );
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

export interface AccountInfo {
  id: number;
  name: string;
  balance: number;
  canTrade: boolean;
}

export async function searchAccounts(): Promise<AccountInfo[]> {
  const token = await getToken();
  if (!token) return [];

  try {
    const response = await fetch(ACCOUNT_SEARCH_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ onlyActiveAccounts: true }),
    });

    if (!response.ok) {
      logger.error({ status: response.status }, "Account search HTTP error");
      return [];
    }

    const data = (await response.json()) as {
      accounts?: AccountInfo[];
      success: boolean;
      errorMessage?: string;
    };

    if (data.success && data.accounts) {
      return data.accounts;
    }
    logger.error({ errorMessage: data.errorMessage }, "Account search failed");
    return [];
  } catch (err) {
    logger.error({ err }, "Account search request error");
    return [];
  }
}

// Cache resolved contract IDs — contracts only change quarterly
const contractCache = new Map<string, string>();

/**
 * Resolves a human-friendly ticker (e.g. "ES", "NQ", "ES1!") to the
 * active ProjectX contract ID (e.g. "CON.F.US.EP.M26").
 * Uses the Contract/search API and matches by contract name prefix.
 */
export async function resolveContractId(rawSymbol: string): Promise<string | null> {
  // Clean common TradingView suffixes: ES1! → ES, NQ1! → NQ, ESM25 → ES
  const symbol = rawSymbol.replace(/[0-9!]+$/, "").toUpperCase().trim();

  if (contractCache.has(symbol)) {
    return contractCache.get(symbol)!;
  }

  const token = await getToken();
  if (!token) return null;

  try {
    const response = await fetch(CONTRACT_SEARCH_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ searchText: symbol, live: false }),
    });

    if (!response.ok) {
      logger.error({ status: response.status, symbol }, "Contract search HTTP error");
      return null;
    }

    const data = (await response.json()) as {
      contracts?: Array<{ id: string; name: string; activeContract: boolean }>;
      success: boolean;
    };

    if (!data.success || !data.contracts) return null;

    // Find the active contract whose name starts exactly with the symbol
    // (e.g. "NQ" matches "NQM6" but not "MNQ M6")
    const active = data.contracts
      .filter(c => c.activeContract && c.name.toUpperCase().startsWith(symbol))
      // Prefer the shortest name (front month, fewest extra chars)
      .sort((a, b) => a.name.length - b.name.length)[0];

    if (active) {
      logger.info({ symbol, contractId: active.id, contractName: active.name }, "Resolved contract ID");
      contractCache.set(symbol, active.id);
      return active.id;
    }

    logger.error({ symbol, available: data.contracts.map(c => c.name) }, "No active contract found for symbol");
    return null;
  } catch (err) {
    logger.error({ err, symbol }, "Contract resolution error");
    return null;
  }
}

export interface PlaceOrderOptions {
  contractId: string;
  side: 0 | 1; // 0 = Buy (Bid), 1 = Sell (Ask)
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

export function getAccountId(): number {
  return ACCOUNT_ID;
}

export function getAccountIdStr(): string {
  return ACCOUNT_ID_STR;
}

export function getUsername(): string | undefined {
  return USERNAME;
}

export function isAuthConfigured(): boolean {
  return !!(USERNAME && API_KEY);
}
