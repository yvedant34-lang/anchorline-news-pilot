// Turns the fields Gemini extracted from Karthik's email into a new rules version. Pure.
import { RULE_BOUNDS, type Rules } from "@/config";
import { etToDate } from "@/lib/time";

export interface RequestedChange {
  field: string;
  new_value: number | string | boolean | string[] | null;
  effective: string;
  quote: string;
}

export interface Applied {
  field: keyof Rules;
  from: unknown;
  to: unknown;
  quote: string;
}

export interface Refused {
  field: string;
  value: unknown;
  why: string;
  quote: string;
}

export interface ChangeResult {
  rules: Rules;
  applied: Applied[];
  refused: Refused[];
  effectiveFrom: string; // ISO
}

const NUMERIC: (keyof Rules)[] = ["max_position_pct", "stop_loss_pct", "take_profit_pct", "max_hold_days", "cash_reserve_pct", "sector_cap_pct", "max_positions", "min_score"];

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const m = /-?\d+(\.\d+)?/.exec(v);
    if (m) return Number(m[0]);
  }
  return null;
}

function list(v: unknown): string[] | null {
  if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
  if (typeof v === "string") return v.split(/[,;]| and /).map((s) => s.trim()).filter(Boolean);
  return null;
}

/** A time without an offset is New York time; a bare date means that day's 9:30 am open. */
export function parseEffective(v: string): Date | null {
  const s = v.trim();
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(s);
  if (m) return etToDate(m[1], m[2] ?? "09:30");
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t) : null;
}

/** When the requested changes start: the latest future time asked for, otherwise now. */
export function effectiveTime(changes: RequestedChange[], now: Date): Date {
  let at = now;
  for (const c of changes) {
    if (!c.effective || c.effective === "now") continue;
    const t = parseEffective(c.effective);
    if (t && t > at) at = t;
  }
  return at;
}

export function applyChanges(current: Rules, changes: RequestedChange[], knownSectors: string[], knownSymbols: Set<string>, now: Date): ChangeResult {
  const rules: Rules = { ...current, excluded_sectors: [...current.excluded_sectors], excluded_symbols: [...current.excluded_symbols] };
  const applied: Applied[] = [];
  const refused: Refused[] = [];
  const effectiveFrom = effectiveTime(changes, now).toISOString();

  for (const c of changes) {
    const f = c.field as keyof Rules;

    if (NUMERIC.includes(f)) {
      const v = num(c.new_value);
      const [lo, hi] = RULE_BOUNDS[f] ?? [-Infinity, Infinity];
      if (v === null) { refused.push({ field: c.field, value: c.new_value, why: "No number could be read from the request.", quote: c.quote }); continue; }
      if (v < lo || v > hi) { refused.push({ field: c.field, value: v, why: `Outside the allowed range ${lo} to ${hi}.`, quote: c.quote }); continue; }
      const value = ["max_hold_days", "max_positions"].includes(f) ? Math.round(v) : v;
      applied.push({ field: f, from: rules[f], to: value, quote: c.quote });
      (rules[f] as number) = value;
      if (f === "max_position_pct") {
        // New positions are sized just under the cap so price moves do not breach it at once.
        const target = Math.min(current.target_position_pct, Math.round(value * 0.95 * 100) / 100);
        if (target !== rules.target_position_pct) {
          applied.push({ field: "target_position_pct", from: rules.target_position_pct, to: target, quote: c.quote });
          rules.target_position_pct = target;
        }
      }
      continue;
    }

    if (f === "excluded_sectors") {
      const asked = list(c.new_value) ?? [];
      const matched: string[] = [];
      for (const a of asked) {
        const s = knownSectors.find((k) => k.toLowerCase() === a.toLowerCase() || k.toLowerCase().startsWith(a.toLowerCase()));
        if (s) matched.push(s);
        else refused.push({ field: c.field, value: a, why: `"${a}" is not a GICS sector name in our list (${knownSectors.join(", ")}).`, quote: c.quote });
      }
      if (matched.length) {
        const next = [...new Set([...rules.excluded_sectors, ...matched])];
        applied.push({ field: f, from: rules.excluded_sectors, to: next, quote: c.quote });
        rules.excluded_sectors = next;
      }
      continue;
    }

    if (f === "excluded_symbols" || f === "allowed_universe") {
      const asked = (list(c.new_value) ?? []).map((s) => s.toUpperCase());
      const ok = asked.filter((s) => knownSymbols.has(s));
      for (const s of asked.filter((x) => !knownSymbols.has(x))) refused.push({ field: c.field, value: s, why: `${s} is not in the S&P 500 or Nasdaq-100 list.`, quote: c.quote });
      if (!ok.length) continue;
      if (f === "excluded_symbols") {
        const next = [...new Set([...rules.excluded_symbols, ...ok])];
        applied.push({ field: f, from: rules.excluded_symbols, to: next, quote: c.quote });
        rules.excluded_symbols = next;
      } else {
        applied.push({ field: f, from: rules.allowed_universe ?? "all members", to: ok, quote: c.quote });
        rules.allowed_universe = ok;
      }
      continue;
    }

    if (f === "trading_paused") {
      const v = typeof c.new_value === "boolean" ? c.new_value : /^(true|yes|pause|stop|halt)/i.test(String(c.new_value));
      applied.push({ field: f, from: rules.trading_paused, to: v, quote: c.quote });
      rules.trading_paused = v;
      continue;
    }

    if (f === "report_time_ist") {
      const m = /(\d{1,2})[:.](\d{2})\s*(am|pm)?/i.exec(String(c.new_value));
      if (!m) { refused.push({ field: c.field, value: c.new_value, why: "No time could be read (expected HH:MM IST).", quote: c.quote }); continue; }
      let h = Number(m[1]);
      if (m[3]?.toLowerCase() === "pm" && h < 12) h += 12;
      if (m[3]?.toLowerCase() === "am" && h === 12) h = 0;
      const v = `${String(h).padStart(2, "0")}:${m[2]}`;
      // The report must still arrive before the US open (8:00 pm IST in December).
      if (v >= "20:00" || v < "06:00") { refused.push({ field: c.field, value: v, why: "The report has to go out before the US open at 8:00 pm IST.", quote: c.quote }); continue; }
      applied.push({ field: f, from: rules.report_time_ist, to: v, quote: c.quote });
      rules.report_time_ist = v;
      continue;
    }

    refused.push({ field: c.field, value: c.new_value, why: "This kind of change cannot be applied automatically. Please restate it as a limit (position size, stop, target, hold days, cash reserve, sector cap, number of positions, excluded sectors or stocks, minimum score, report time, or pause).", quote: c.quote });
  }
  return { rules, applied, refused, effectiveFrom };
}

const LABEL: Record<string, string> = {
  max_position_pct: "Largest single position (% of portfolio)",
  target_position_pct: "Size of a new position (% of portfolio)",
  stop_loss_pct: "Stop loss (% below the buy price)",
  take_profit_pct: "Profit target (% above the buy price)",
  max_hold_days: "Longest hold (trading days)",
  cash_reserve_pct: "Cash kept in reserve (% of portfolio)",
  sector_cap_pct: "Largest sector (% of portfolio)",
  max_positions: "Most positions at once",
  min_score: "Minimum score to trade",
  excluded_sectors: "Excluded sectors",
  excluded_symbols: "Excluded stocks",
  allowed_universe: "Stocks allowed",
  report_time_ist: "Daily report time (IST)",
  trading_paused: "New buying paused",
};
export const ruleLabel = (f: string) => LABEL[f] ?? f;

export function fmtValue(v: unknown): string {
  if (Array.isArray(v)) return v.length ? v.join(", ") : "none";
  if (typeof v === "boolean") return v ? "yes" : "no";
  return String(v);
}
