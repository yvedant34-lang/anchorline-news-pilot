import { describe, expect, it } from "vitest";
import { RULE_DEFAULTS } from "@/config";
import { checkGate, type EntryIntent, type GateState } from "@/lib/gate";

const base = (over: Partial<GateState> = {}): GateState => ({
  baseUrl: "https://paper-api.alpaca.markets",
  tradingEnabled: true,
  marketOpen: true,
  killSwitch: false,
  dailyPause: false,
  equity: 100_000,
  cash: 100_000,
  positions: [],
  pendingEntrySymbols: [],
  universe: { NVDA: { sector: "Information Technology", eligible: true }, AAPL: { sector: "Information Technology", eligible: true }, PENNY: { sector: "Energy", eligible: false } },
  rules: RULE_DEFAULTS,
  minScore: 55,
  ...over,
});
const entry = (over: Partial<EntryIntent> = {}): EntryIntent => ({
  kind: "entry", symbol: "NVDA", qty: 70, limitPrice: 135, score: 70, movedPct: 1, newsUrl: "https://x", reason: "r", ...over,
});
const exit = { kind: "exit" as const, symbol: "NVDA", qty: 10, reason: "time" };
const check = (i: Parameters<typeof checkGate>[0], s: GateState) => { const r = checkGate(i, s); return r.ok ? "ok" : r.check; };

describe("order gate", () => {
  it("passes a clean entry", () => expect(check(entry(), base())).toBe("ok"));
  it("refuses a non-paper URL for entries and exits", () => {
    expect(check(entry(), base({ baseUrl: "https://api.alpaca.markets" }))).toBe("paper_url");
    expect(check(exit, base({ baseUrl: "https://api.alpaca.markets" }))).toBe("paper_url");
  });
  it("blocks entries when trading is disabled or paused by Karthik", () => {
    expect(check(entry(), base({ tradingEnabled: false }))).toBe("trading_enabled");
    expect(check(entry(), base({ rules: { ...RULE_DEFAULTS, trading_paused: true } }))).toBe("trading_enabled");
  });
  it("market closed blocks entries and exits", () => {
    expect(check(entry(), base({ marketOpen: false }))).toBe("market_open");
    expect(check(exit, base({ marketOpen: false }))).toBe("market_open");
  });
  it("exits pass every other check", () => {
    expect(check(exit, base({ tradingEnabled: false, killSwitch: true, dailyPause: true, cash: 0 }))).toBe("ok");
  });
  it("kill switch and daily pause block entries", () => {
    expect(check(entry(), base({ killSwitch: true }))).toBe("kill_switch");
    expect(check(entry(), base({ dailyPause: true }))).toBe("daily_pause");
  });
  it("needs a news link and reason", () => expect(check(entry({ newsUrl: "" }), base())).toBe("news_reason"));
  it("score below the bar", () => expect(check(entry({ score: 54 }), base())).toBe("score"));
  it("universe, eligibility and exclusions", () => {
    expect(check(entry({ symbol: "ZZZZ" }), base())).toBe("universe");
    expect(check(entry({ symbol: "PENNY" }), base())).toBe("universe");
    expect(check(entry(), base({ rules: { ...RULE_DEFAULTS, excluded_symbols: ["NVDA"] } }))).toBe("universe");
    expect(check(entry(), base({ rules: { ...RULE_DEFAULTS, excluded_sectors: ["information technology"] } }))).toBe("universe");
  });
  it("chase check", () => {
    expect(check(entry({ movedPct: 7.5 }), base())).toBe("chase");
    expect(check(entry({ movedPct: 6.9 }), base())).toBe("ok");
  });
  it("10% cap counts an existing position", () => {
    const s = base({ positions: [{ symbol: "NVDA", marketValue: 5_000, sector: "Information Technology" }] });
    // 5,000 held + 40 x 135 = 10,400 > 10,000
    expect(check(entry({ qty: 40 }), s)).toBe("stock_cap");
    expect(check(entry({ qty: 74 }), base())).toBe("ok"); // 9,990
    expect(check(entry({ qty: 75 }), base())).toBe("stock_cap"); // 10,125
  });
  it("sector cap", () => {
    const positions = [1, 2, 3, 4].map((i) => ({ symbol: `T${i}`, marketValue: 9_000, sector: "Information Technology" }));
    expect(check(entry({ qty: 70 }), base({ positions }))).toBe("sector_cap"); // 36,000 + 9,450
  });
  it("cash reserve", () => {
    expect(check(entry({ qty: 70 }), base({ cash: 14_000 }))).toBe("cash_reserve"); // 9,450 > 14,000 - 5,000
    expect(check(entry({ qty: 60 }), base({ cash: 14_000 }))).toBe("ok"); // 8,100
  });
  it("max positions counts pending orders", () => {
    const positions = Array.from({ length: 8 }, (_, i) => ({ symbol: `S${i}`, marketValue: 1_000, sector: `X${i}` }));
    expect(check(entry(), base({ positions, pendingEntrySymbols: ["AAPL", "MSFT"] }))).toBe("max_positions");
  });
  it("duplicate symbol held or pending", () => {
    expect(check(entry({ qty: 1 }), base({ positions: [{ symbol: "NVDA", marketValue: 100, sector: "Information Technology" }] }))).toBe("duplicate");
    expect(check(entry(), base({ pendingEntrySymbols: ["NVDA"] }))).toBe("duplicate");
  });
});
