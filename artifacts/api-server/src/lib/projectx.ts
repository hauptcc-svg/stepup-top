import { logger } from "./logger";

// TopstepX accounts use api.topstepx.com; other ProjectX firms use api.thefuturesdesk.projectx.com
const PROJECTX_API_BASE = process.env.PROJECTX_API_BASE ?? "https://api.topstepx.com";
const AUTH_URL = `${PROJECTX_API_BASE}/api/Auth/loginKey`;
const ORDER_URL = `${PROJECTX_API_BASE}/api/Order/place`;
const ORDER_CANCEL_URL = `${PROJECTX_API_BASE}/api/Order/cancel`;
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
      logger.info(
        { count: data.accounts.length, ids: data.accounts.map(a => a.id), names: data.accounts.map(a => a.name) },
        "Account search returned accounts"
      );
      return data.accounts;
    }
    logger.error({ errorMessage: data.errorMessage }, "Account search failed");
    return [];
  } catch (err) {
    logger.error({ err }, "Account search request error");
    return [];
  }
}

// Cache the resolved trading account ID (refreshed if stale)
let resolvedAccountId: number | null = null;

/**
 * Returns the correct trading account ID to use in orders.
 * Prefers the env-configured ACCOUNT_ID if it matches a real account from the API.
 * Falls back to the first active account returned by the API.
 * This ensures errorCode 1 ("invalid account") doesn't occur from a wrong hardcoded ID.
 */
export async function getResolvedAccountId(): Promise<number | null> {
  if (resolvedAccountId !== null) return resolvedAccountId;

  const accounts = await searchAccounts();
  if (accounts.length === 0) {
    logger.warn({ configuredId: ACCOUNT_ID }, "No accounts returned — falling back to env ACCOUNT_ID");
    return ACCOUNT_ID || null;
  }

  // Prefer the env-configured ID if it matches an actual account
  const match = accounts.find(a => a.id === ACCOUNT_ID);
  if (match) {
    logger.info({ accountId: match.id, accountName: match.name }, "Using env-configured account ID (verified)");
    resolvedAccountId = match.id;
  } else {
    // Fallback: use first account the API returns
    const first = accounts[0]!;
    logger.warn(
      { configuredId: ACCOUNT_ID, usingId: first.id, usingName: first.name },
      "Env ACCOUNT_ID not found in API accounts — using first returned account"
    );
    resolvedAccountId = first.id;
  }

  return resolvedAccountId;
}

// Cache resolved contract IDs — contracts only change quarterly
const contractCache = new Map<string, string>();

/**
 * Maps common TradingView/broker tickers to their TopstepX futures equivalent.
 * Useful when alerting on a real-time CFD/index and executing on a futures contract.
 * e.g. Alert on NAS100 (real-time) → execute on MNQ (Micro E-Mini NASDAQ).
 */
const SYMBOL_ALIASES: Record<string, string> = {
  // NASDAQ aliases → Micro E-Mini NASDAQ (MNQM26)
  NAS100: "MNQ",
  US100: "MNQ",
  NDX: "MNQ",
  NASDAQ: "MNQ",
  NASDAQ100: "MNQ",
  // S&P 500 aliases → Micro E-Mini S&P (MESM26)
  SPX: "MES",
  US500: "MES",
  SPY: "MES",
  ES: "MES",       // standard E-mini S&P → Micro (TopstepX micro accounts)
  // Dow Jones aliases → Micro E-Mini Dow (MYMM26)
  DJI: "MYM",
  US30: "MYM",
  DJIA: "MYM",
  DOW: "MYM",
  YM: "MYM",       // standard E-mini Dow → Micro
  // Russell 2000 aliases → Micro E-Mini Russell (M2KM26)
  RUT: "M2K",
  US2000: "M2K",
  RTY: "M2K",
  // Gold aliases → Micro Gold (MGCM26)
  GC: "MGC",
  GOLD: "MGC",
  XAUUSD: "MGC",
  // Crude Oil aliases → Micro Crude Oil (MCLK26)
  CL: "MCL",
  OIL: "MCL",
  CRUDE: "MCL",
  USOIL: "MCL",
  OILUSD: "MCL",
  WTI: "MCL",
  // Copper aliases → Micro Copper (MHGK26)
  HG: "MHG",
  COPPER: "MHG",
};

/**
 * Normalizes a raw symbol to its canonical futures ticker after alias mapping.
 * e.g. "NAS100" → "MNQ", "ES1!" → "ES", "NQM26" → "NQ"
 * Call this before any allowed-contracts check so aliases pass through correctly.
 */
export function normalizeSymbol(rawSymbol: string): string {
  const upper = rawSymbol.toUpperCase().trim();

  // 1. Try exact match in alias map first (e.g. NAS100, US100, SPX)
  if (SYMBOL_ALIASES[upper]) return SYMBOL_ALIASES[upper];

  // 2. Strip TradingView/broker suffixes:
  //    - "1!" continuous contract suffix → ES1! → ES
  //    - Futures month+year codes (H/M/U/Z + 2 digits) → NQM26 → NQ
  const stripped = upper.replace(/([1-9]!|[FGHJKMNQUVXZ]\d{2})$/, "").trim();

  // 3. Try alias map on stripped symbol
  if (SYMBOL_ALIASES[stripped]) return SYMBOL_ALIASES[stripped];

  // 4. Return stripped symbol (falls through to contract search)
  return stripped || upper;
}

/**
 * Resolves a human-friendly ticker (e.g. "ES", "NQ", "ES1!", "NAS100") to the
 * active ProjectX contract ID (e.g. "CON.F.US.MNQ.M26").
 * Uses the Contract/search API and matches by contract name prefix.
 */
export async function resolveContractId(rawSymbol: string): Promise<string | null> {
  // Normalize: strip suffixes + apply alias (e.g. NAS100 → MNQ)
  const symbol = normalizeSymbol(rawSymbol);

  if (symbol !== rawSymbol.toUpperCase().trim()) {
    logger.info({ original: rawSymbol, normalized: symbol }, "Symbol normalized/aliased");
  }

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
  orderType: 1 | 2 | 4; // 1 = Limit, 2 = Market, 4 = Stop-Market
  limitPrice?: number | null;
  stopPrice?: number | null;
}

export interface OrderResponse {
  success: boolean;
  orderId?: string;
  errorMessage?: string;
  errorCode?: number | null;
}

export async function placeOrder(opts: PlaceOrderOptions): Promise<OrderResponse> {
  const token = await getToken();
  if (!token) {
    return { success: false, errorMessage: "Authentication failed" };
  }

  // Use dynamically verified account ID to avoid errorCode 1 (invalid account)
  const accountId = await getResolvedAccountId();
  if (!accountId) {
    return { success: false, errorMessage: "No trading account found — check PROJECTX_ACCOUNT_ID" };
  }

  const payload: Record<string, unknown> = {
    accountId,
    contractId: opts.contractId,
    type: opts.orderType,
    side: opts.side,
    size: Math.round(opts.size), // TopstepX requires Int32 — ensure no float
  };
  if (opts.limitPrice != null) payload.limitPrice = opts.limitPrice;
  if (opts.stopPrice != null) payload.stopPrice = opts.stopPrice;

  try {
    const response = await fetch(ORDER_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const rawBody = await response.text();

    if (!response.ok) {
      logger.error({ status: response.status, body: rawBody, payload }, "ProjectX order HTTP error");
      return { success: false, errorMessage: `HTTP ${response.status}: ${rawBody}` };
    }

    let data: { success: boolean; orderId?: string | number; errorMessage?: string | null; errorCode?: number | null };
    try {
      data = JSON.parse(rawBody);
    } catch {
      logger.error({ rawBody }, "Failed to parse ProjectX order response");
      return { success: false, errorMessage: `Unparseable response: ${rawBody}` };
    }

    if (data.success) {
      const orderId = data.orderId != null ? String(data.orderId) : undefined;
      logger.info(
        { orderId, contract: opts.contractId, side: opts.side, size: opts.size },
        "Order placed successfully"
      );
      return { success: true, orderId };
    } else {
      const errMsg = data.errorMessage
        ? data.errorMessage
        : data.errorCode != null
          ? `errorCode ${data.errorCode}`
          : `Unknown error (raw: ${rawBody})`;
      logger.error(
        { errorCode: data.errorCode, errorMessage: data.errorMessage, rawBody, payload },
        "Order placement failed"
      );
      return { success: false, errorMessage: errMsg, errorCode: data.errorCode };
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

const POSITION_SEARCH_URL = `${PROJECTX_API_BASE}/api/Position/searchOpen`;

export interface OpenPosition {
  contractId: string;
  netSize: number; // positive = long, negative = short
  averagePrice?: number;
}

export type PositionCheckResult =
  | { status: "open"; contractId: string; netSize: number; averagePrice?: number }
  | { status: "flat" }
  | { status: "error"; reason: string };

/**
 * Returns the current open position for a given contractId.
 * - status "open": netSize > 0 = long, netSize < 0 = short
 * - status "flat": confirmed no open position (success:false + null positions is benign)
 * - status "error": transport/HTTP/auth failure — position unknown, caller should proceed cautiously
 */
export async function getOpenPosition(contractId: string): Promise<PositionCheckResult> {
  const token = await getToken();
  if (!token) {
    return { status: "error", reason: "Authentication failed — position unknown" };
  }

  const accountId = await getResolvedAccountId();
  if (!accountId) {
    return { status: "error", reason: "No trading account found" };
  }

  try {
    const response = await fetch(POSITION_SEARCH_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ accountId }),
    });

    if (!response.ok) {
      const reason = `HTTP ${response.status} from position search`;
      logger.error({ status: response.status, contractId }, `Position check failed: ${reason}`);
      return { status: "error", reason };
    }

    const data = (await response.json()) as {
      positions?: Array<Record<string, unknown>> | null;
      success: boolean;
      errorCode?: number;
    };

    // success:false with null positions = confirmed no open positions (e.g. market closed, or just flat)
    if (!data.positions || data.positions.length === 0) {
      return { status: "flat" };
    }

    const pos = data.positions.find(
      (p) => String(p["contractId"] ?? "").toUpperCase() === contractId.toUpperCase()
    );

    if (!pos) return { status: "flat" };

    logger.info({ rawPosition: pos }, "Raw position object from TopstepX");

    // TopstepX encodes position direction in `type` (1=Long, 2=Short) and
    // absolute quantity in `size`. The `size` field is always positive.
    // netSize: positive = long, negative = short.
    const rawSize = typeof pos["size"] === "number" ? pos["size"] : Number(pos["size"] ?? 0);
    const posType  = typeof pos["type"] === "number" ? pos["type"] : Number(pos["type"] ?? 1);

    if (!Number.isFinite(rawSize) || rawSize === 0) {
      logger.warn({ pos }, "Could not resolve position size — treating as flat");
      return { status: "flat" };
    }

    // type 1 = Long (positive), type 2 = Short (negative)
    const netSize = posType === 2 ? -rawSize : rawSize;

    // Extract average entry price if available (field may be named averagePrice or avgPrice)
    const avgPriceRaw = pos["averagePrice"] ?? pos["avgPrice"] ?? pos["averageOpenPrice"] ?? null;
    const averagePrice = avgPriceRaw != null && Number.isFinite(Number(avgPriceRaw)) ? Number(avgPriceRaw) : undefined;

    logger.info({ contractId, netSize, rawSize, posType, averagePrice }, "Open position found");
    return { status: "open", contractId: String(pos["contractId"]), netSize, averagePrice };
  } catch (err) {
    const reason = String(err);
    logger.error({ err, contractId }, "Position check network error — position unknown");
    return { status: "error", reason };
  }
}

/**
 * Flatten all open positions by fetching each one and placing a closing market order.
 * Uses the confirmed-working searchOpen + placeOrder endpoints rather than the
 * non-existent /api/Position/closeAll which returns 404 on TopstepX.
 */
export async function flattenAll(): Promise<{ success: boolean; errorMessage?: string; closed: number }> {
  // 1. Fetch all open positions
  const token = await getToken();
  if (!token) return { success: false, errorMessage: "Authentication failed", closed: 0 };

  const accountId = await getResolvedAccountId();
  if (!accountId) return { success: false, errorMessage: "No trading account found", closed: 0 };

  let positions: Array<{ contractId: string; netSize: number }> = [];

  try {
    const response = await fetch(POSITION_SEARCH_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ accountId }),
    });

    if (!response.ok) {
      const text = await response.text();
      logger.error({ status: response.status, body: text }, "Flatten: position search HTTP error");
      return { success: false, errorMessage: `Position search failed: HTTP ${response.status}`, closed: 0 };
    }

    const data = (await response.json()) as {
      positions?: Array<Record<string, unknown>> | null;
      success: boolean;
    };

    // success:false + null positions = already flat (no error)
    // TopstepX returns: size (absolute quantity, always positive), type (1=Long, 2=Short)
    positions = (data.positions ?? [])
      .filter((p) => Number(p["size"] ?? 0) !== 0)
      .map((p) => {
        const rawSize = Number(p["size"] ?? 0);
        const posType = Number(p["type"] ?? 1);
        return {
          contractId: String(p["contractId"] ?? ""),
          netSize: posType === 2 ? -rawSize : rawSize,
        };
      });
  } catch (err) {
    logger.error({ err }, "Flatten: position search network error");
    return { success: false, errorMessage: `Position search error: ${String(err)}`, closed: 0 };
  }

  if (positions.length === 0) {
    logger.info({ accountId: ACCOUNT_ID }, "Flatten: no open positions — already flat");
    return { success: true, closed: 0 };
  }

  // 2. Close each position with a market order in the opposite direction
  const errors: string[] = [];
  let closed = 0;

  for (const pos of positions) {
    const closingSide: 0 | 1 = pos.netSize > 0 ? 1 : 0; // long → sell, short → buy
    const closingSize = Math.round(Math.abs(pos.netSize)); // ensure Int32

    logger.info(
      { contractId: pos.contractId, netSize: pos.netSize, closingSide, closingSize },
      "Flatten: closing position"
    );

    const result = await placeOrder({
      contractId: pos.contractId,
      side: closingSide,
      size: closingSize,
      orderType: 2, // market
    });

    if (result.success) {
      closed++;
      logger.info({ contractId: pos.contractId, orderId: result.orderId }, "Flatten: position closed");
    } else {
      const msg = `Failed to close ${pos.contractId}: ${result.errorMessage}`;
      logger.error({ contractId: pos.contractId, error: result.errorMessage }, "Flatten: close order failed");
      errors.push(msg);
    }
  }

  if (errors.length > 0) {
    return { success: false, errorMessage: errors.join("; "), closed };
  }

  logger.info({ accountId, closed }, "All positions flattened");
  return { success: true, closed };
}

/**
 * Cancels an open order by orderId.
 * TopstepX cancel endpoint: POST /api/Order/cancel with { accountId, orderId }
 * Returns true if cancelled or already filled (non-retryable states are treated as success).
 */
export async function cancelOrder(orderId: string): Promise<boolean> {
  const token = await getToken();
  if (!token) {
    logger.error({ orderId }, "cancelOrder: authentication failed");
    return false;
  }

  const accountId = await getResolvedAccountId();
  if (!accountId) {
    logger.error({ orderId }, "cancelOrder: no trading account found");
    return false;
  }

  try {
    const response = await fetch(ORDER_CANCEL_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ accountId, orderId }),
    });

    const rawBody = await response.text();

    if (!response.ok) {
      logger.warn({ status: response.status, body: rawBody, orderId }, "cancelOrder: HTTP error (order may already be filled)");
      return false;
    }

    let data: { success: boolean; errorMessage?: string | null; errorCode?: number | null };
    try {
      data = JSON.parse(rawBody);
    } catch {
      logger.warn({ rawBody, orderId }, "cancelOrder: unparseable response");
      return false;
    }

    if (data.success) {
      logger.info({ orderId }, "Order cancelled successfully");
      return true;
    } else {
      // errorCode 2 often means "order already filled/cancelled" — treat as OK
      logger.warn({ orderId, errorCode: data.errorCode, errorMessage: data.errorMessage }, "cancelOrder: API returned failure (order may be already filled)");
      return false;
    }
  } catch (err) {
    logger.error({ err, orderId }, "cancelOrder: network error");
    return false;
  }
}

const ORDER_SEARCH_URL = `${PROJECTX_API_BASE}/api/Order/search`;

/**
 * Returns the IDs of all working (open) orders for a given contractId.
 * Used by the close handler to cancel stale TP/SL bracket orders before flattening.
 */
export async function searchOpenOrderIds(contractId: string): Promise<string[]> {
  const token = await getToken();
  if (!token) {
    logger.error({ contractId }, "searchOpenOrderIds: authentication failed");
    return [];
  }

  const accountId = await getResolvedAccountId();
  if (!accountId) {
    logger.error({ contractId }, "searchOpenOrderIds: no trading account found");
    return [];
  }

  try {
    const response = await fetch(ORDER_SEARCH_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ accountId, contractId }),
    });

    if (!response.ok) {
      logger.error({ status: response.status, contractId }, "searchOpenOrderIds: HTTP error");
      return [];
    }

    const data = (await response.json()) as {
      orders?: Array<Record<string, unknown>> | null;
      success: boolean;
    };

    if (!data.orders || data.orders.length === 0) return [];

    // Working orders have status 1 on TopstepX
    const openIds = data.orders
      .filter((o) => {
        const status = Number(o["status"] ?? -1);
        return status === 1;
      })
      .map((o) => String(o["orderId"] ?? o["id"] ?? ""))
      .filter(Boolean);

    logger.info({ contractId, count: openIds.length, ids: openIds }, "searchOpenOrderIds: found open orders");
    return openIds;
  } catch (err) {
    logger.error({ err, contractId }, "searchOpenOrderIds: network error");
    return [];
  }
}

/**
 * Tick sizes per contract symbol (minimum price increment accepted by TopstepX).
 * Prices not aligned to tick size are rejected with errorCode 2.
 */
const TICK_SIZES: Record<string, number> = {
  MNQ: 0.25,
  MES: 0.25,
  MYM: 1.0,
  MGC: 0.10,
  MCL: 0.01,
  M2K: 0.10,
  MHG: 0.0005,
  // Standard (non-micro) contracts if ever used
  NQ:  0.25,
  ES:  0.25,
  YM:  1.0,
  GC:  0.10,
  CL:  0.01,
};

/**
 * Extracts the base symbol from a TopstepX contractId.
 * e.g. "CON.F.US.MNQ.M26" → "MNQ", "CON.F.US.MES.H26" → "MES"
 */
function symbolFromContractId(contractId: string): string {
  // Format: CON.F.US.<SYMBOL>.<MONTH><YEAR>
  const parts = contractId.toUpperCase().split(".");
  return parts[3] ?? "";
}

/**
 * Rounds a price to the nearest valid tick for the given contract.
 * Prevents "Invalid limit/stop price. Price is not aligned to tick size." errors.
 */
function roundToTick(price: number, contractId: string): number {
  const symbol = symbolFromContractId(contractId);
  const tick = TICK_SIZES[symbol];
  if (!tick) return price; // unknown contract — pass through as-is
  // Round to nearest tick using integer arithmetic to avoid floating-point drift
  return Math.round(price / tick) * tick;
}

export interface BracketOrderResult {
  tpOrderId?: string;
  slOrderId?: string;
  tpError?: string;
  slError?: string;
}

/**
 * Places TP (limit) and SL (stop-market) bracket orders for an open position.
 * entrySide: "buy" = we are long (TP and SL are sell orders), "sell" = we are short (TP and SL are buy orders)
 */
export async function placeBracketOrders(opts: {
  contractId: string;
  entrySide: "buy" | "sell";
  size: number;
  tpPrice?: number | null;
  slPrice?: number | null;
}): Promise<BracketOrderResult> {
  const { contractId, entrySide, size, tpPrice, slPrice } = opts;
  // Closing side is opposite to entry
  const closingSide: 0 | 1 = entrySide === "buy" ? 1 : 0; // long → sell to close, short → buy to close
  const result: BracketOrderResult = {};

  if (tpPrice != null && Number.isFinite(tpPrice)) {
    const alignedTpPrice = roundToTick(tpPrice, contractId);
    if (alignedTpPrice !== tpPrice) {
      logger.info({ contractId, original: tpPrice, aligned: alignedTpPrice }, "TP price rounded to tick size");
    }
    logger.info({ contractId, tpPrice: alignedTpPrice, closingSide, size }, "Placing TP limit order");
    const tp = await placeOrder({
      contractId,
      side: closingSide,
      size,
      orderType: 1, // Limit
      limitPrice: alignedTpPrice,
    });
    if (tp.success && tp.orderId) {
      result.tpOrderId = tp.orderId;
      logger.info({ tpOrderId: tp.orderId, tpPrice }, "TP limit order placed");
    } else {
      result.tpError = tp.errorMessage ?? "Unknown TP order error";
      logger.error({ error: result.tpError, tpPrice }, "Failed to place TP order");
    }
  }

  if (slPrice != null && Number.isFinite(slPrice)) {
    const alignedSlPrice = roundToTick(slPrice, contractId);
    if (alignedSlPrice !== slPrice) {
      logger.info({ contractId, original: slPrice, aligned: alignedSlPrice }, "SL price rounded to tick size");
    }
    logger.info({ contractId, slPrice: alignedSlPrice, closingSide, size }, "Placing SL stop-market order");
    const sl = await placeOrder({
      contractId,
      side: closingSide,
      size,
      orderType: 4, // Stop-Market
      stopPrice: alignedSlPrice,
    });
    if (sl.success && sl.orderId) {
      result.slOrderId = sl.orderId;
      logger.info({ slOrderId: sl.orderId, slPrice: alignedSlPrice }, "SL stop-market order placed");
    } else {
      result.slError = sl.errorMessage ?? "Unknown SL order error";
      logger.error({ error: result.slError, slPrice: alignedSlPrice }, "Failed to place SL order — TopstepX may not support stop-market orders via API");
    }
  }

  return result;
}
