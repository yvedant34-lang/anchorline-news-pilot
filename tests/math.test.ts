import { describe, expect, it } from "vitest";
import { RULE_DEFAULTS } from "@/config";
import { betaStart, betaUpdate, driftTrimQty, entryWindowOpen, pairFills, paceState, sizeEntry, timeExitDue, trailStop } from "@/lib/rules-math";
import { tradingDayNumber } from "@/lib/time";

const R = RULE_DEFAULTS;

describe("sizing", () => {
  it("whole shares at 9.5% for a trusted source", () => {
    const s = sizeEntry({ equity: 100_000, cash: 100_000, price: 133, sourceTrust: 0.85, existingValue: 0, rules: R, targetPct: 9.5 });
    expect(s.qty).toBe(71); // 9,500 / 133 = 71.4
    expect(Number.isInteger(s.qty)).toBe(true);
  });
  it("scales down by trust below 0.75", () => {
    const s = sizeEntry({ equity: 100_000, cash: 100_000, price: 100, sourceTrust: 0.6, existingValue: 0, rules: R, targetPct: 9.5 });
    expect(s.qty).toBe(76); // 9,500 x 0.8 = 7,600
  });
  it("never above 10% including an existing position", () => {
    const s = sizeEntry({ equity: 100_000, cash: 100_000, price: 100, sourceTrust: 1, existingValue: 6_000, rules: R, targetPct: 9.5 });
    expect(s.qty).toBe(40);
    expect(s.limitedBy).toBe("stock_cap");
  });
  it("never above cash minus reserve", () => {
    const s = sizeEntry({ equity: 100_000, cash: 8_000, price: 100, sourceTrust: 1, existingValue: 0, rules: R, targetPct: 9.5 });
    expect(s.qty).toBe(30);
    expect(s.limitedBy).toBe("cash_reserve");
    expect(sizeEntry({ equity: 100_000, cash: 4_000, price: 100, sourceTrust: 1, existingValue: 0, rules: R, targetPct: 9.5 }).qty).toBe(0);
  });
  it("pace manager size of 7%", () => {
    expect(sizeEntry({ equity: 100_000, cash: 100_000, price: 100, sourceTrust: 1, existingValue: 0, rules: R, targetPct: 7 }).qty).toBe(70);
  });
});

describe("exits", () => {
  const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21"];
  it("counts trading days with entry day as day 1", () => {
    expect(tradingDayNumber(days, "2026-12-15", "2026-12-15")).toBe(1);
    expect(tradingDayNumber(days, "2026-12-15", "2026-12-17")).toBe(3);
    expect(tradingDayNumber(["2026-12-24", "2026-12-26", "2026-12-28"], "2026-12-24", "2026-12-28")).toBe(3); // skips the holiday
  });
  it("day-3 exit only near the close, overdue exits at once", () => {
    expect(timeExitDue(3, "2026-12-17", "15:00", R)).toBeNull();
    expect(timeExitDue(3, "2026-12-17", "15:36", R)).toBe("time");
    expect(timeExitDue(4, "2026-12-18", "09:35", R)).toBe("time");
    expect(timeExitDue(2, "2026-12-17", "15:40", R)).toBeNull();
  });
  it("Friday close for everything", () => {
    expect(timeExitDue(1, "2026-12-18", "15:35", R)).toBe("friday_close");
    expect(timeExitDue(1, "2026-12-18", "15:00", R)).toBeNull();
  });
  it("max hold days follows a rule change", () => {
    expect(timeExitDue(2, "2026-12-17", "15:40", { ...R, max_hold_days: 2 })).toBe("time");
  });
  it("trailing stop: break-even at +5%, then 4% below the high, never loosens", () => {
    expect(trailStop(100, 104, 95, R)).toBe(95);
    expect(trailStop(100, 105, 95, R)).toBe(100.8);
    expect(trailStop(100, 110, 100.8, R)).toBe(105.6);
    expect(trailStop(100, 106, 105.6, R)).toBe(105.6);
  });
  it("drift trim back to 9.5%", () => {
    expect(driftTrimQty(9_900, 100, 100_000, R)).toBe(0);
    expect(driftTrimQty(11_000, 110, 100_000, R)).toBe(14); // (11,000 - 9,500) / 110 = 13.6
  });
  it("entry window", () => {
    expect(entryWindowOpen("2026-12-15", "09:40", R)).toBe(false);
    expect(entryWindowOpen("2026-12-15", "09:45", R)).toBe(true);
    expect(entryWindowOpen("2026-12-18", "12:00", R)).toBe(false);
  });
});

describe("learning", () => {
  it("starts with weight of 4 trades at the starting trust", () => {
    const s = betaStart(0.75);
    expect(s.alpha).toBe(3);
    expect(s.beta).toBe(1);
  });
  it("a loss lowers trust and a win raises it", () => {
    expect(betaUpdate(3, 1, false).mean).toBeCloseTo(0.6);
    expect(betaUpdate(3, 1, true).mean).toBeCloseTo(0.8);
    let a = 2.4, b = 1.6;
    for (let i = 0; i < 3; i++) ({ alpha: a, beta: b } = betaUpdate(a, b, false));
    expect(a / (a + b)).toBeCloseTo(2.4 / 7);
  });
});

describe("completed-trade pairing", () => {
  it("pairs an entry with the exits that take it to zero", () => {
    const p = pairFills([
      { side: "buy", qty: 50, price: 100, at: "2026-12-15T15:00:00Z" },
      { side: "sell", qty: 20, price: 104, at: "2026-12-16T15:00:00Z" },
      { side: "sell", qty: 30, price: 110, at: "2026-12-17T15:00:00Z" },
    ]);
    expect(p.closed).toBe(true);
    expect(p.pnlUsd).toBe(380);
    expect(p.exitAt).toBe("2026-12-17T15:00:00Z");
    expect(p.pnlPct).toBe(7.6);
  });
  it("is open while shares remain", () => {
    expect(pairFills([{ side: "buy", qty: 50, price: 100, at: "a" }, { side: "sell", qty: 20, price: 104, at: "b" }]).closed).toBe(false);
  });
});

describe("pace manager", () => {
  it("does nothing before Wednesday's close", () => {
    expect(paceState({ completed: 2, open: 3, now: new Date("2026-12-16T18:00:00Z"), rules: R }).stage).toBe(0);
  });
  it("first lowers size to 7%", () => {
    const p = paceState({ completed: 10, open: 6, now: new Date("2026-12-16T21:30:00Z"), rules: R });
    expect(p.stage).toBe(1);
    expect(p.targetPct).toBe(7);
    expect(p.minScore).toBe(55);
  });
  it("then lowers the score bar, never below 45", () => {
    const p = paceState({ completed: 14, open: 4, now: new Date("2026-12-17T21:30:00Z"), rules: R });
    expect(p.stage).toBe(2);
    expect(p.minScore).toBe(45);
    expect(paceState({ completed: 14, open: 4, now: new Date("2026-12-17T21:30:00Z"), rules: { ...R, min_score: 50 } }).minScore).toBe(45);
  });
  it("stays at stage 0 when on pace", () => {
    expect(paceState({ completed: 15, open: 8, now: new Date("2026-12-17T21:30:00Z"), rules: R }).stage).toBe(0);
  });
});
