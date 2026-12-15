// Typed fetch wrappers for Alpaca's paper trading and market data REST APIs.
import { HARD_LIMITS, env } from "@/config";

export interface AlpacaCreds {
  keyId: string;
  secret: string;
  baseUrl: string;
}

export function graded(): AlpacaCreds {
  return { keyId: env.alpacaKey, secret: env.alpacaSecret, baseUrl: env.alpacaBaseUrl };
}

export function assertPaper(c: AlpacaCreds) {
  if (c.baseUrl !== HARD_LIMITS.paperBaseUrl) {
    throw new Error(`Refusing to run: ALPACA_BASE_URL is ${c.baseUrl}, not the paper URL ${HARD_LIMITS.paperBaseUrl}.`);
  }
}

export class AlpacaError extends Error {
  constructor(public status: number, public body: string, path: string) {
    super(`Alpaca ${status} on ${path}: ${body.slice(0, 300)}`);
  }
}

async function call<T>(c: AlpacaCreds, base: string, path: string, init: RequestInit = {}): Promise<T> {
  if (base !== HARD_LIMITS.dataBaseUrl) assertPaper(c);
  const res = await fetch(base + path, {
    ...init,
    headers: {
      "APCA-API-KEY-ID": c.keyId,
      "APCA-API-SECRET-KEY": c.secret,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok) throw new AlpacaError(res.status, text, path);
  return (text ? JSON.parse(text) : null) as T;
}

const trade = <T>(c: AlpacaCreds, path: string, init?: RequestInit) => call<T>(c, c.baseUrl, path, init);
const data = <T>(c: AlpacaCreds, path: string) => call<T>(c, HARD_LIMITS.dataBaseUrl, path);

// ---------- account ----------

export interface Account {
  id: string;
  status: string;
  equity: string;
  last_equity: string;
  cash: string;
  buying_power: string;
  multiplier: string;
  shorting_enabled: boolean;
  trading_blocked: boolean;
  account_blocked: boolean;
}
export interface AccountConfig {
  max_margin_multiplier: string;
  no_shorting: boolean;
  [k: string]: unknown;
}

export const getAccount = (c: AlpacaCreds) => trade<Account>(c, "/v2/account");
export const getAccountConfig = (c: AlpacaCreds) => trade<AccountConfig>(c, "/v2/account/configurations");
export const setCashOnly = (c: AlpacaCreds) =>
  trade<AccountConfig>(c, "/v2/account/configurations", {
    method: "PATCH",
    body: JSON.stringify({ max_margin_multiplier: HARD_LIMITS.maxMarginMultiplier, no_shorting: true }),
  });

// ---------- clock / calendar ----------

export interface Clock { timestamp: string; is_open: boolean; next_open: string; next_close: string }
export interface CalendarDay { date: string; open: string; close: string }

export const getClock = (c: AlpacaCreds) => trade<Clock>(c, "/v2/clock");
export const getCalendar = (c: AlpacaCreds, start: string, end: string) =>
  trade<CalendarDay[]>(c, `/v2/calendar?start=${start}&end=${end}`);

// ---------- positions / orders ----------

export interface Position {
  symbol: string;
  qty: string;
  qty_available: string;
  avg_entry_price: string;
  current_price: string;
  market_value: string;
  unrealized_pl: string;
  unrealized_plpc: string;
  lastday_price: string;
  side: string;
}

export interface Order {
  id: string;
  client_order_id: string;
  symbol: string;
  side: "buy" | "sell";
  type: string;
  order_class: string;
  qty: string | null;
  filled_qty: string;
  filled_avg_price: string | null;
  limit_price: string | null;
  stop_price: string | null;
  status: string;
  submitted_at: string | null;
  filled_at: string | null;
  updated_at: string | null;
  canceled_at: string | null;
  legs: Order[] | null;
  time_in_force: string;
}

export const listPositions = (c: AlpacaCreds) => trade<Position[]>(c, "/v2/positions");
export const listOrders = (c: AlpacaCreds, status: "open" | "closed" | "all", after?: string) =>
  trade<Order[]>(c, `/v2/orders?status=${status}&limit=500&nested=true&direction=desc${after ? `&after=${encodeURIComponent(after)}` : ""}`);
export const getOrder = (c: AlpacaCreds, id: string) => trade<Order>(c, `/v2/orders/${id}?nested=true`);
export const getOrderByClientId = (c: AlpacaCreds, clientId: string) =>
  trade<Order>(c, `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientId)}`);

export interface BracketEntry {
  symbol: string;
  qty: number;
  limitPrice: number;
  takeProfit: number;
  stopLoss: number;
  clientOrderId: string;
}

export const submitBracketEntry = (c: AlpacaCreds, o: BracketEntry) =>
  trade<Order>(c, "/v2/orders", {
    method: "POST",
    body: JSON.stringify({
      symbol: o.symbol,
      qty: String(o.qty),
      side: "buy",
      type: "limit",
      limit_price: o.limitPrice.toFixed(2),
      time_in_force: "gtc",
      order_class: "bracket",
      extended_hours: false,
      take_profit: { limit_price: o.takeProfit.toFixed(2) },
      stop_loss: { stop_price: o.stopLoss.toFixed(2) },
      client_order_id: o.clientOrderId,
    }),
  });

export const submitMarketSell = (c: AlpacaCreds, symbol: string, qty: number, clientOrderId: string) =>
  trade<Order>(c, "/v2/orders", {
    method: "POST",
    body: JSON.stringify({ symbol, qty: String(qty), side: "sell", type: "market", time_in_force: "day", client_order_id: clientOrderId }),
  });

/** Protective take-profit + stop for shares left after a partial trim. */
export const submitOco = (c: AlpacaCreds, symbol: string, qty: number, takeProfit: number, stopLoss: number, clientOrderId: string) =>
  trade<Order>(c, "/v2/orders", {
    method: "POST",
    body: JSON.stringify({
      symbol,
      qty: String(qty),
      side: "sell",
      type: "limit",
      time_in_force: "gtc",
      order_class: "oco",
      take_profit: { limit_price: takeProfit.toFixed(2) },
      stop_loss: { stop_price: stopLoss.toFixed(2) },
      client_order_id: clientOrderId,
    }),
  });

export const replaceOrder = (c: AlpacaCreds, id: string, patch: { limit_price?: number; stop_price?: number }) =>
  trade<Order>(c, `/v2/orders/${id}`, {
    method: "PATCH",
    body: JSON.stringify({
      ...(patch.limit_price !== undefined ? { limit_price: patch.limit_price.toFixed(2) } : {}),
      ...(patch.stop_price !== undefined ? { stop_price: patch.stop_price.toFixed(2) } : {}),
    }),
  });

export async function cancelOrder(c: AlpacaCreds, id: string): Promise<void> {
  try {
    await trade<null>(c, `/v2/orders/${id}`, { method: "DELETE" });
  } catch (e) {
    // 422 means the order is already filled or cancelled; nothing left to cancel.
    if (e instanceof AlpacaError && (e.status === 422 || e.status === 404)) return;
    throw e;
  }
}

const OPEN_STATES = new Set(["new", "accepted", "pending_new", "partially_filled", "held", "pending_replace", "accepted_for_bidding", "pending_cancel", "replaced", "calculated"]);
export const isOpenStatus = (s: string) => OPEN_STATES.has(s);

/** Cancels the given orders and waits until Alpaca confirms none is still open. */
export async function cancelAndConfirm(c: AlpacaCreds, ids: string[], timeoutMs = 15_000): Promise<boolean> {
  for (const id of ids) await cancelOrder(c, id);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const states = await Promise.all(ids.map((id) => getOrder(c, id).then((o) => o.status)));
    if (states.every((s) => !isOpenStatus(s))) return true;
    await new Promise((r) => setTimeout(r, 750));
  }
  return false;
}

// ---------- market data ----------

export interface Snapshot {
  latestTrade?: { p: number; t: string };
  latestQuote?: { ap: number; bp: number; t: string };
  dailyBar?: { o: number; h: number; l: number; c: number; v: number; t: string };
  prevDailyBar?: { c: number; t: string };
}

export async function getSnapshots(c: AlpacaCreds, symbols: string[]): Promise<Record<string, Snapshot>> {
  const out: Record<string, Snapshot> = {};
  for (let i = 0; i < symbols.length; i += 100) {
    const chunk = symbols.slice(i, i + 100);
    Object.assign(out, await data<Record<string, Snapshot>>(c, `/v2/stocks/snapshots?symbols=${chunk.map(encodeURIComponent).join(",")}&feed=iex`));
  }
  return out;
}

export interface Bar { t: string; o: number; h: number; l: number; c: number; v: number; vw?: number }

export async function getBars(
  c: AlpacaCreds,
  symbols: string[],
  timeframe: string,
  start: string,
  end: string,
  feed: "sip" | "iex",
): Promise<Record<string, Bar[]>> {
  const out: Record<string, Bar[]> = {};
  for (let i = 0; i < symbols.length; i += 100) {
    const chunk = symbols.slice(i, i + 100);
    let token: string | null = null;
    do {
      const q = `/v2/stocks/bars?symbols=${chunk.map(encodeURIComponent).join(",")}&timeframe=${timeframe}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&limit=10000&adjustment=raw&feed=${feed}${token ? `&page_token=${token}` : ""}`;
      const r: { bars: Record<string, Bar[]>; next_page_token: string | null } = await data(c, q);
      for (const [s, b] of Object.entries(r.bars ?? {})) (out[s] ??= []).push(...b);
      token = r.next_page_token;
    } while (token);
  }
  return out;
}

export interface NewsItem {
  id: number;
  headline: string;
  summary: string;
  content: string;
  author: string;
  created_at: string;
  updated_at: string;
  url: string;
  symbols: string[];
  source: string;
}

export async function getNews(c: AlpacaCreds, startIso: string, maxPages = 6): Promise<NewsItem[]> {
  const out: NewsItem[] = [];
  let token: string | null = null;
  let pages = 0;
  do {
    const q = `/v1beta1/news?start=${encodeURIComponent(startIso)}&limit=50&sort=desc&include_content=true&exclude_contentless=true${token ? `&page_token=${token}` : ""}`;
    const r: { news: NewsItem[]; next_page_token: string | null } = await data(c, q);
    out.push(...(r.news ?? []));
    token = r.next_page_token;
    pages++;
  } while (token && pages < maxPages);
  return out;
}
