// Pure position maths: sizing, exits, trailing stops, drift trims, trust learning, pace, pairing.
import { PILOT, SIZING, type Rules } from "@/config";
import { round2 } from "@/lib/time";

export interface SizeInput {
  equity: number;
  cash: number;
  price: number;
  sourceTrust: number;
  existingValue: number;
  rules: Rules;
  targetPct: number; // usually rules.target_position_pct; the pace manager may lower it
}

export interface SizeResult {
  qty: number;
  notional: number;
  limitedBy: "target" | "stock_cap" | "cash_reserve";
}

export function sizeEntry(i: SizeInput): SizeResult {
  const trustScale = Math.min(1, i.sourceTrust / SIZING.trustReference);
  const targetPct = Math.min(i.targetPct, i.rules.target_position_pct, i.rules.max_position_pct);
  const target = (targetPct / 100) * trustScale * i.equity;
  const capRoom = (i.rules.max_position_pct / 100) * i.equity - i.existingValue;
  const cashRoom = i.cash - (i.rules.cash_reserve_pct / 100) * i.equity;
  const dollars = Math.max(0, Math.min(target, capRoom, cashRoom));
  const limitedBy = dollars === target ? "target" : dollars === capRoom ? "stock_cap" : "cash_reserve";
  const qty = i.price > 0 ? Math.floor(dollars / i.price) : 0;
  return { qty, notional: round2(qty * i.price), limitedBy };
}

export function bracketPrices(fillPrice: number, rules: Rules) {
  return {
    stop: round2(fillPrice * (1 - rules.stop_loss_pct / 100)),
    target: round2(fillPrice * (1 + rules.take_profit_pct / 100)),
  };
}

/** New stop after a price high. Moves to break-even once up trail_trigger_pct, then trails; never loosens. */
export function trailStop(entry: number, high: number, currentStop: number, rules: Rules): number {
  if (high < entry * (1 + rules.trail_trigger_pct / 100)) return currentStop;
  const candidate = round2(Math.max(entry, high * (1 - rules.trail_pct / 100)));
  return Math.max(currentStop, candidate);
}

/** Shares to sell to bring a position back to the target size when it has grown above the cap. */
export function driftTrimQty(marketValue: number, price: number, equity: number, rules: Rules): number {
  if (marketValue <= (rules.max_position_pct / 100) * equity) return 0;
  const targetUsd = (Math.min(rules.target_position_pct, rules.max_position_pct) / 100) * equity;
  return Math.ceil((marketValue - targetUsd) / price);
}

export type TimeExit = null | "time" | "friday_close";

/** Whether a position must be closed now because of the holding limit or the pilot's last day. */
export function timeExitDue(dayNum: number, etDate: string, etHHMM: string, rules: Rules): TimeExit {
  // Exits start 10 minutes before the deadline so a slow cycle still finishes by exit_by_et.
  const windowStart = subtractMinutes(rules.exit_by_et, 10);
  if (etDate >= PILOT.lastDay && etHHMM >= windowStart) return "friday_close";
  if (dayNum > rules.max_hold_days) return "time";
  if (dayNum === rules.max_hold_days && etHHMM >= windowStart) return "time";
  return null;
}

function subtractMinutes(hhmm: string, m: number): string {
  const [h, mm] = hhmm.split(":").map(Number);
  const t = h * 60 + mm - m;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

export function entryWindowOpen(etDate: string, etHHMM: string, rules: Rules): boolean {
  if (etHHMM < rules.entry_not_before_et) return false;
  if (etDate >= PILOT.lastDay && etHHMM >= rules.friday_no_entries_after_et) return false;
  // No new entry that could not be held at least into the next morning's checks: stop 30 minutes before the exit deadline.
  if (etHHMM >= subtractMinutes(rules.exit_by_et, 30)) return false;
  return true;
}

// ---------- learning ----------

export const BETA_WEIGHT = 4;

export function betaStart(startMean: number) {
  return { alpha: startMean * BETA_WEIGHT, beta: (1 - startMean) * BETA_WEIGHT };
}

export function betaUpdate(alpha: number, beta: number, win: boolean) {
  const a = alpha + (win ? 1 : 0);
  const b = beta + (win ? 0 : 1);
  return { alpha: a, beta: b, mean: a / (a + b) };
}

// ---------- pace manager ----------

export interface PaceInput {
  completed: number;
  open: number;
  now: Date;
  rules: Rules;
}

export interface PaceState {
  projection: number;
  stage: 0 | 1 | 2;
  targetPct: number;
  minScore: number;
  note: string;
}

const WED_CLOSE = Date.parse("2026-12-16T21:00:00Z");
const THU_CLOSE = Date.parse("2026-12-17T21:00:00Z");

/** Every open position closes by Friday, so projection = completed + open. */
export function paceState(i: PaceInput): PaceState {
  const projection = i.completed + i.open;
  const base: PaceState = {
    projection,
    stage: 0,
    targetPct: i.rules.target_position_pct,
    minScore: i.rules.min_score,
    note: `On pace: ${projection} trades projected (${PILOT.paceTarget} wanted).`,
  };
  const t = i.now.getTime();
  if (t < WED_CLOSE || projection >= PILOT.paceTarget) return base;

  const smaller = Math.min(SIZING.paceTargetPct, i.rules.target_position_pct);
  const stage2 = t >= THU_CLOSE || projection < 12;
  if (!stage2) {
    return { ...base, stage: 1, targetPct: smaller, note: `Behind pace after Wednesday's close (${projection} of ${PILOT.paceTarget} projected), so new positions are sized at ${smaller}% to free more slots.` };
  }
  const minScore = Math.max(i.rules.min_score_floor, i.rules.min_score - 10);
  return { ...base, stage: 2, targetPct: smaller, minScore, note: `Still behind pace (${projection} of ${PILOT.paceTarget} projected): positions sized at ${smaller}% and the score bar lowered to ${minScore} (never below ${i.rules.min_score_floor}).` };
}

// ---------- completed-trade pairing ----------

export interface Fill {
  side: "buy" | "sell";
  qty: number;
  price: number;
  at: string;
}

export interface Paired {
  closed: boolean;
  entryQty: number;
  entryAvg: number;
  entryAt: string | null;
  exitQty: number;
  exitAvg: number | null;
  exitAt: string | null;
  pnlUsd: number | null;
  pnlPct: number | null;
}

/** Pairs a trade's entry fills with the exit fills that took the position back to zero. */
export function pairFills(fills: Fill[]): Paired {
  const sorted = [...fills].sort((a, b) => a.at.localeCompare(b.at));
  let bq = 0, bv = 0, sq = 0, sv = 0;
  let entryAt: string | null = null, exitAt: string | null = null;
  for (const f of sorted) {
    if (f.side === "buy") {
      bq += f.qty; bv += f.qty * f.price; entryAt ??= f.at;
    } else {
      sq += f.qty; sv += f.qty * f.price; exitAt = f.at;
    }
  }
  const entryAvg = bq ? bv / bq : 0;
  const closed = bq > 0 && Math.abs(sq - bq) < 1e-9;
  const exitAvg = sq ? sv / sq : null;
  const pnlUsd = closed && exitAvg !== null ? round2(sv - bv) : null;
  const pnlPct = closed && exitAvg !== null ? Math.round(((exitAvg / entryAvg - 1) * 100) * 100) / 100 : null;
  return { closed, entryQty: bq, entryAvg, entryAt, exitQty: sq, exitAvg, exitAt: closed ? exitAt : null, pnlUsd, pnlPct };
}
