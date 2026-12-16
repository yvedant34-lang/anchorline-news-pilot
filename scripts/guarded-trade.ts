// One $5,000 paper trade on the TEST account (PA3CAJ7BN), placed exactly the way the pilot places
// trades: only from a news candidate the system scored at or above the bar, only after 9:45 am ET,
// through the same order gate (paper URL, 10% stock cap, 40% sector cap, 5% cash reserve, chase
// limit, universe eligibility, news link and reason), as a bracket order whose stop (-5%) and
// target (+10%) are re-set from the actual fill, and sold by 3:45 pm ET the same day (well inside
// the 3-trading-day limit). If no candidate clears the bar by 11:30 am ET, nothing is bought.
// The graded account is never touched.
// Run: node --env-file=.env.local <tsx cli> --tsconfig tsconfig.json scripts/guarded-trade.ts
import { createClient } from "@supabase/supabase-js";
import { RULE_DEFAULTS, type Rules } from "@/config";
import * as A from "@/lib/alpaca";
import { checkGate } from "@/lib/gate";
import { bracketPrices } from "@/lib/rules-math";
import { etParts } from "@/lib/time";
import universe from "../data/universe.json" with { type: "json" };

const DOLLARS = 5000;
const c: A.AlpacaCreds = { keyId: process.env.TEST_ALPACA_KEY_ID ?? "", secret: process.env.TEST_ALPACA_SECRET_KEY ?? "", baseUrl: process.env.ALPACA_BASE_URL ?? "" };
if (!c.keyId || c.keyId === process.env.ALPACA_KEY_ID) throw new Error("Refusing: test keys missing or equal to the graded keys.");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const log = (...a: unknown[]) => console.log(new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }), "IST |", ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hhmm = () => etParts(new Date()).hhmm;

async function rules(): Promise<Rules> {
  const { data } = await db.from("rules_versions").select("rules").lte("effective_from", new Date().toISOString()).order("version", { ascending: false }).limit(1);
  return { ...RULE_DEFAULTS, ...((data?.[0]?.rules as Partial<Rules>) ?? {}) };
}

const acct = await A.getAccount(c);
log(`Test account PA3CAJ7BN, equity $${acct.equity}. Graded account is not used.`);

// 1. Wait for the entry window (9:45 am ET).
for (;;) {
  let clock: Awaited<ReturnType<typeof A.getClock>>;
  try { clock = await A.getClock(c); } catch (e) { log(`Network error while waiting (${(e as Error).message}); retrying in 60 s.`); await sleep(60_000); continue; }
  if (clock.is_open && hhmm() >= RULE_DEFAULTS.entry_not_before_et) break;
  log(`Waiting for the market and the 9:45 am ET entry window (now ${hhmm()} ET, next open ${clock.next_open}).`);
  await sleep(clock.is_open ? 30_000 : 5 * 60_000);
}

// 2. Find a news candidate the system scored at or above the bar today, that passes the gate.
const r = await rules();
const stats = ((await db.from("config_state").select("universe_stats").eq("id", 1).single()).data?.universe_stats ?? {}) as Record<string, { eligible: boolean }>;
const uni = Object.fromEntries(universe.members.map((u) => [u.symbol, { sector: u.sector, eligible: stats[u.symbol]?.eligible ?? false }]));
const today = etParts(new Date()).date;
let placed: { order: A.Order; symbol: string; reason: string; url: string; headline: string } | null = null;

while (!placed && hhmm() < "11:30") {
  const { data } = await db.from("candidates").select("id, symbol, score, reason, news_url, headline, moved_pct, created_at, decision")
    .gte("score", r.min_score).in("decision", ["planned", "would_buy", "entered"]).gte("created_at", `${today}T13:00:00Z`).order("score", { ascending: false }).limit(10);
  const cands = (data ?? []) as { symbol: string; score: number; reason: string; news_url: string; headline: string; moved_pct: number | null }[];
  if (!cands.length) log(`No news item has scored ${r.min_score} or more yet today; checking again in 2 minutes.`);
  for (const cand of cands) {
    const [a, positions, snap] = await Promise.all([A.getAccount(c), A.listPositions(c), A.getSnapshots(c, [cand.symbol])]);
    const ask = snap[cand.symbol]?.latestQuote?.ap || snap[cand.symbol]?.latestTrade?.p;
    if (!ask) { log(`${cand.symbol}: no live quote, skipped.`); continue; }
    const limit = Math.round(ask * (1 + r.limit_buffer_pct / 100) * 100) / 100;
    const qty = Math.floor(DOLLARS / limit);
    const gate = checkGate(
      { kind: "entry", symbol: cand.symbol, qty, limitPrice: limit, score: Number(cand.score), movedPct: cand.moved_pct === null ? null : Number(cand.moved_pct), newsUrl: cand.news_url, reason: cand.reason },
      { baseUrl: c.baseUrl, tradingEnabled: true, marketOpen: true, killSwitch: false, dailyPause: false, equity: Number(a.equity), cash: Math.min(Number(a.cash), Number(a.buying_power)),
        positions: positions.map((p) => ({ symbol: p.symbol, marketValue: Number(p.market_value), sector: uni[p.symbol]?.sector ?? "Unclassified" })), pendingEntrySymbols: [], universe: uni, rules: r, minScore: r.min_score },
    );
    if (!gate.ok) { log(`${cand.symbol} score ${cand.score}: gate refused (${gate.check}: ${gate.reason}).`); continue; }
    const { stop, target } = bracketPrices(limit, r);
    log(`${cand.symbol} score ${cand.score} passed every gate check. Buying ${qty} shares at limit $${limit} = $${(qty * limit).toFixed(2)}.`);
    log(`News: ${cand.headline} — ${cand.news_url}`);
    log(`Reason: ${cand.reason}`);
    const order = await A.submitBracketEntry(c, { symbol: cand.symbol, qty, limitPrice: limit, takeProfit: target, stopLoss: stop, clientOrderId: `ANC-DEMO-${Date.now().toString(36)}-entry` });
    placed = { order, symbol: cand.symbol, reason: cand.reason, url: cand.news_url, headline: cand.headline };
    break;
  }
  if (!placed) await sleep(120_000);
}
if (!placed) { log("RESULT: no news item cleared the score bar and the gate by 11:30 am ET, so nothing was bought. That is the guardrail working."); process.exit(0); }

// 3. Fill within 5 minutes or cancel (unfilled_cancel_minutes).
let o = placed.order;
const t0 = Date.now();
while (o.status !== "filled" && Date.now() - t0 < r.unfilled_cancel_minutes * 60_000) { await sleep(3000); o = await A.getOrder(c, o.id); }
if (o.status !== "filled") { await A.cancelAndConfirm(c, [o.id]); log(`RESULT: order not filled in ${r.unfilled_cancel_minutes} minutes; cancelled (status ${o.status}).`); process.exit(0); }
const fill = Number(o.filled_avg_price);
const qty = Number(o.filled_qty);
const { stop, target } = bracketPrices(fill, r);
log(`FILLED ${qty} ${placed.symbol} at $${fill} = $${(qty * fill).toFixed(2)}. Re-setting stop $${stop} and target $${target} from the fill.`);
for (const leg of o.legs ?? []) await A.replaceOrder(c, leg.id, leg.type === "limit" ? { limit_price: target } : { stop_price: stop });

// 4. Hold until the target or stop fills, or sell at 3:45 pm ET.
for (;;) {
  const pos = (await A.listPositions(c)).find((p) => p.symbol === placed.symbol);
  if (!pos) { log("Position closed by its stop or target order."); break; }
  if (hhmm() >= RULE_DEFAULTS.exit_by_et) {
    const open = (await A.listOrders(c, "open")).flatMap((x) => [x, ...(x.legs ?? [])]).filter((x) => x.symbol === placed.symbol && A.isOpenStatus(x.status)).map((x) => x.id);
    await A.cancelAndConfirm(c, open);
    const sell = await A.submitMarketSell(c, placed.symbol, Number(pos.qty), `ANC-DEMO-${Date.now().toString(36)}-exit`);
    let s = sell;
    for (let i = 0; i < 40 && s.status !== "filled"; i++) { await sleep(3000); s = await A.getOrder(c, sell.id); }
    log(`Sold ${pos.qty} at $${s.filled_avg_price} at the 3:45 pm ET time exit.`);
    break;
  }
  log(`Holding ${pos.qty} ${placed.symbol}: price $${Number(pos.current_price).toFixed(2)}, P&L $${Number(pos.unrealized_pl).toFixed(2)}.`);
  await sleep(5 * 60_000);
}
log("RESULT: trade complete.");
