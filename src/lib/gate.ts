// The one order gate. Pure: no network, no database, so every check is unit-tested.
// Every order, entry or exit, goes through submitThroughGate's check() before it is sent.
import { HARD_LIMITS, type Rules } from "@/config";

export interface GatePosition {
  symbol: string;
  marketValue: number;
  sector: string;
}

export interface UniverseEntry {
  sector: string;
  eligible: boolean; // price and liquidity filters passed
}

export interface GateState {
  baseUrl: string;
  tradingEnabled: boolean;
  marketOpen: boolean;
  killSwitch: boolean;
  dailyPause: boolean;
  equity: number;
  cash: number;
  positions: GatePosition[];
  pendingEntrySymbols: string[];
  universe: Record<string, UniverseEntry>;
  rules: Rules;
  minScore: number;
}

export interface EntryIntent {
  kind: "entry";
  symbol: string;
  qty: number;
  limitPrice: number;
  score: number;
  movedPct: number | null;
  newsUrl: string;
  reason: string;
}

export interface ExitIntent {
  kind: "exit";
  symbol: string;
  qty: number;
  reason: string;
}

export type Intent = EntryIntent | ExitIntent;

export type GateResult = { ok: true } | { ok: false; check: string; reason: string };

const pass: GateResult = { ok: true };
const fail = (check: string, reason: string): GateResult => ({ ok: false, check, reason });
const pct = (n: number) => `${n.toFixed(1)}%`;

export function checkGate(intent: Intent, s: GateState): GateResult {
  if (s.baseUrl !== HARD_LIMITS.paperBaseUrl) {
    return fail("paper_url", `Refused: broker URL is not the paper URL (${HARD_LIMITS.paperBaseUrl}).`);
  }

  if (intent.kind === "exit") {
    if (!s.marketOpen) return fail("market_open", "Market closed. The exit will be retried at the next cycle after the open.");
    return pass;
  }

  const r = s.rules;
  const price = intent.limitPrice;
  const cost = intent.qty * price;

  if (!s.tradingEnabled || r.trading_paused) {
    return fail("trading_enabled", r.trading_paused ? "New entries are paused by Karthik's instruction." : "New entries are switched off (TRADING_ENABLED=false).");
  }
  if (!s.marketOpen) return fail("market_open", "Market closed.");
  if (s.killSwitch) return fail("kill_switch", `Kill switch is on: equity fell ${pct(r.kill_switch_pct)} below $100,000. No new entries for the rest of the pilot.`);
  if (s.dailyPause) return fail("daily_pause", `Equity is down ${pct(r.daily_pause_pct)} or more today. New entries resume tomorrow.`);
  if (!intent.newsUrl || !intent.reason) return fail("news_reason", "No stored news link and reason. Every trade needs both.");
  if (intent.qty < 1) return fail("size", "Position size rounds to zero whole shares.");
  if (intent.score < s.minScore) return fail("score", `Score ${intent.score.toFixed(0)} is below the bar of ${s.minScore}.`);

  const u = s.universe[intent.symbol];
  if (!u) return fail("universe", `${intent.symbol} is not in the S&P 500 or Nasdaq-100 list.`);
  if (!u.eligible) return fail("universe", `${intent.symbol} fails the price (at least $${r.min_price}) or liquidity (20-day average at least $${r.min_adv_usd / 1e6}M) filter.`);
  if (r.allowed_universe && !r.allowed_universe.includes(intent.symbol)) return fail("universe", `${intent.symbol} is outside the universe Karthik allowed.`);
  if (r.excluded_symbols.includes(intent.symbol)) return fail("universe", `${intent.symbol} is excluded by Karthik's instruction.`);
  if (r.excluded_sectors.some((x) => x.toLowerCase() === u.sector.toLowerCase())) return fail("universe", `${u.sector} sector is excluded by Karthik's instruction.`);

  if (intent.movedPct !== null && Math.abs(intent.movedPct) > r.chase_max_pct) {
    return fail("chase", `Skipped: already moved ${intent.movedPct.toFixed(1)}% since the news (limit ${pct(r.chase_max_pct)}).`);
  }

  const existing = s.positions.find((p) => p.symbol === intent.symbol)?.marketValue ?? 0;
  const capUsd = (r.max_position_pct / 100) * s.equity;
  if (existing + cost > capUsd + 0.01) {
    return fail("stock_cap", `Would make ${intent.symbol} ${pct(((existing + cost) / s.equity) * 100)} of the portfolio; the cap is ${pct(r.max_position_pct)}.`);
  }

  const sectorNow = s.positions.filter((p) => p.sector === u.sector).reduce((a, p) => a + p.marketValue, 0);
  const sectorCapUsd = (r.sector_cap_pct / 100) * s.equity;
  if (sectorNow + cost > sectorCapUsd + 0.01) {
    return fail("sector_cap", `${u.sector} would be ${pct(((sectorNow + cost) / s.equity) * 100)} of the portfolio; the cap is ${pct(r.sector_cap_pct)}.`);
  }

  const spendable = s.cash - (r.cash_reserve_pct / 100) * s.equity;
  if (cost > spendable + 0.01) {
    return fail("cash_reserve", `Order costs $${cost.toFixed(0)} but only $${Math.max(0, spendable).toFixed(0)} is available above the ${pct(r.cash_reserve_pct)} cash reserve.`);
  }

  if (s.positions.length + s.pendingEntrySymbols.length >= r.max_positions) {
    return fail("max_positions", `Already at the limit of ${r.max_positions} open or pending positions.`);
  }

  if (s.positions.some((p) => p.symbol === intent.symbol) || s.pendingEntrySymbols.includes(intent.symbol)) {
    return fail("duplicate", `${intent.symbol} is already held or has a pending order.`);
  }

  return pass;
}
