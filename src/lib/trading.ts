// Order execution and position management. Alpaca is the source of truth; the database mirrors it.
import "server-only";
import { HARD_LIMITS, NEVER_LONG_EVENT_TYPES, PILOT, env, type Rules } from "@/config";
import * as A from "@/lib/alpaca";
import { db, must, universeBySymbol, type ConfigState } from "@/lib/db";
import { checkGate, type GateState } from "@/lib/gate";
import { sendToKarthik, textToHtml } from "@/lib/mail/send";
import { bracketPrices, driftTrimQty, entryWindowOpen, pairFills, sizeEntry, timeExitDue, trailStop, type Fill } from "@/lib/rules-math";
import type { JobContext } from "@/lib/runs";
import { etParts, round2, tradingDayNumber } from "@/lib/time";

export interface Trade {
  id: string;
  symbol: string;
  sector: string | null;
  status: string;
  qty: number | null;
  entry_order_id: string | null;
  entry_price: number | null;
  entry_at: string | null;
  entry_trading_date: string | null;
  stop_price: number | null;
  target_price: number | null;
  high_water: number | null;
  trail_active: boolean;
  tp_leg_id: string | null;
  sl_leg_id: string | null;
  exit_reason: string | null;
  created_at: string;
  notes: string[];
}

export interface Market {
  c: A.AlpacaCreds;
  now: Date;
  et: ReturnType<typeof etParts>;
  open: boolean;
  simulated: boolean;
  account: A.Account;
  equity: number;
  cash: number;
  positions: A.Position[];
  tradingDates: string[];
}

export async function loadMarket(c: A.AlpacaCreds, ctx: JobContext): Promise<Market> {
  A.assertPaper(c);
  const now = new Date();
  const [clock, account, positions, calendar] = await Promise.all([
    A.getClock(c),
    A.getAccount(c),
    A.listPositions(c),
    A.getCalendar(c, "2026-12-01", "2026-12-31"),
  ]);
  // A dry run on a closed market treats it as open so every step can be exercised without orders.
  const simulated = env.dryRun && !clock.is_open;
  if (simulated) ctx.note("Market closed: dry run treats it as open; no orders are sent.");
  const equity = Number(account.equity);
  // A cash-only account: never spend more than both cash and buying power.
  const cash = Math.min(Number(account.cash), Number(account.buying_power));
  return { c, now, et: etParts(now), open: clock.is_open || simulated, simulated, account, equity, cash, positions, tradingDates: calendar.map((d) => d.date) };
}

async function openTrades(): Promise<Trade[]> {
  return must(await db().from("trades").select("*").in("status", ["pending", "open"]).order("created_at"), "reading open trades") as Trade[];
}

async function noteTrade(t: Trade, note: string, patch: Record<string, unknown> = {}) {
  must(await db().from("trades").update({ ...patch, notes: [...(t.notes ?? []), `${new Date().toISOString()} ${note}`], updated_at: new Date().toISOString() }).eq("id", t.id), "updating trade");
}

// ---------- sync ----------

export async function syncOrders(m: Market, rules: Rules, ctx: JobContext) {
  const orders = await A.listOrders(m.c, "all", `${PILOT.firstDay}T00:00:00Z`);
  const flat: { o: A.Order; parent: string | null }[] = [];
  for (const o of orders) {
    flat.push({ o, parent: null });
    for (const l of o.legs ?? []) flat.push({ o: l, parent: o.id });
  }
  const tradeOf = (o: A.Order, parent: string | null) => {
    const own = /^ANC-(T\d+)-/.exec(o.client_order_id)?.[1];
    if (own) return own;
    const p = parent ? orders.find((x) => x.id === parent) : null;
    return p ? /^ANC-(T\d+)-/.exec(p.client_order_id)?.[1] ?? null : null;
  };
  const known = new Set((must(await db().from("trades").select("id"), "reading trade ids") as { id: string }[]).map((r) => r.id));
  const rows = flat.map(({ o, parent }) => {
    const t = tradeOf(o, parent);
    return {
      id: o.id, client_order_id: o.client_order_id, trade_id: t && known.has(t) ? t : null, parent_id: parent, symbol: o.symbol, side: o.side,
      type: o.type, order_class: o.order_class, qty: o.qty ? Number(o.qty) : null, filled_qty: Number(o.filled_qty),
      filled_avg_price: o.filled_avg_price ? Number(o.filled_avg_price) : null, limit_price: o.limit_price ? Number(o.limit_price) : null,
      stop_price: o.stop_price ? Number(o.stop_price) : null, status: o.status, submitted_at: o.submitted_at, filled_at: o.filled_at,
      updated_at: o.updated_at, raw: o,
    };
  });
  if (rows.length) must(await db().from("orders").upsert(rows, { onConflict: "id" }), "mirroring orders");
  ctx.count("orders_synced", rows.length);

  for (const t of await openTrades()) {
    if (t.status === "pending") await syncPendingEntry(m, t, rules, ctx);
    else await syncOpenTrade(m, t, ctx);
  }
}

async function syncPendingEntry(m: Market, t: Trade, rules: Rules, ctx: JobContext) {
  if (!t.entry_order_id) return;
  const o = await A.getOrder(m.c, t.entry_order_id);
  const filledQty = Number(o.filled_qty);
  const ageMin = (m.now.getTime() - Date.parse(o.submitted_at ?? t.created_at)) / 60000;

  if (o.status === "filled") {
    await onEntryFilled(m, t, o, rules, ctx);
    return;
  }
  if (["canceled", "expired", "rejected"].includes(o.status) && filledQty === 0) {
    await noteTrade(t, `Entry order ${o.status}; nothing bought.`, { status: "not_filled" });
    await db().from("candidates").update({ decision: "rejected", rejection_reason: `Not filled (order ${o.status}).` }).eq("trade_id", t.id);
    ctx.count("not_filled");
    return;
  }
  if (ageMin >= rules.unfilled_cancel_minutes) {
    const legIds = (o.legs ?? []).map((l) => l.id);
    await A.cancelAndConfirm(m.c, [o.id, ...legIds]);
    const after = await A.getOrder(m.c, o.id);
    const got = Number(after.filled_qty);
    if (got === 0) {
      await noteTrade(t, `Not filled within ${rules.unfilled_cancel_minutes} minutes; cancelled.`, { status: "not_filled" });
      await db().from("candidates").update({ decision: "rejected", rejection_reason: `Not filled within ${rules.unfilled_cancel_minutes} minutes at the limit price.` }).eq("trade_id", t.id);
      ctx.count("not_filled");
    } else {
      // Partly filled: keep the shares we got and protect them with a fresh stop/target pair.
      const fill = Number(after.filled_avg_price);
      const { stop, target } = bracketPrices(fill, rules);
      const oco = env.dryRun ? null : await A.submitOco(m.c, t.symbol, got, target, stop, `ANC-${t.id}-oco1`);
      const sl = oco?.legs?.find((l) => l.type === "stop" || l.type === "stop_limit");
      await noteTrade(t, `Partly filled (${got} shares at $${fill.toFixed(2)}); rest cancelled; stop $${stop} and target $${target} placed.`, {
        status: "open", qty: got, entry_price: fill, entry_at: after.filled_at ?? m.now.toISOString(), entry_trading_date: etParts(new Date(after.filled_at ?? m.now)).date,
        stop_price: stop, target_price: target, high_water: fill, tp_leg_id: oco?.id ?? null, sl_leg_id: sl?.id ?? null,
      });
      ctx.count("entries_filled");
    }
  }
}

async function onEntryFilled(m: Market, t: Trade, o: A.Order, rules: Rules, ctx: JobContext) {
  const fill = Number(o.filled_avg_price);
  const { stop, target } = bracketPrices(fill, rules);
  let tp = o.legs?.find((l) => l.type === "limit");
  let sl = o.legs?.find((l) => l.type === "stop" || l.type === "stop_limit");
  // The legs were priced from the expected fill; re-set them from the actual fill.
  try {
    if (tp && A.isOpenStatus(tp.status) && Number(tp.limit_price) !== target) tp = await A.replaceOrder(m.c, tp.id, { limit_price: target });
    if (sl && A.isOpenStatus(sl.status) && Number(sl.stop_price) !== stop) sl = await A.replaceOrder(m.c, sl.id, { stop_price: stop });
  } catch (e) {
    ctx.note(`Could not re-set ${t.symbol} legs from the fill (${(e as Error).message}); will retry next cycle.`);
  }
  await noteTrade(t, `Bought ${o.filled_qty} at $${fill.toFixed(2)}; stop $${stop}, target $${target} set from the actual fill.`, {
    status: "open", qty: Number(o.filled_qty), entry_price: fill, entry_at: o.filled_at, entry_trading_date: etParts(new Date(o.filled_at ?? m.now)).date,
    stop_price: stop, target_price: target, high_water: fill, tp_leg_id: tp?.id ?? null, sl_leg_id: sl?.id ?? null,
  });
  ctx.count("entries_filled");
}

async function syncOpenTrade(m: Market, t: Trade, ctx: JobContext) {
  const pos = m.positions.find((p) => p.symbol === t.symbol);
  if (pos && Number(pos.qty) > 0) return;
  // Position is gone: collect every fill that belongs to this trade and pair them.
  const rows = must(await db().from("orders").select("id, side, filled_qty, filled_avg_price, filled_at, type, client_order_id").eq("trade_id", t.id).gt("filled_qty", 0), "reading trade fills") as {
    id: string; side: "buy" | "sell"; filled_qty: number; filled_avg_price: number; filled_at: string; type: string; client_order_id: string;
  }[];
  // Replaced legs get new ids that may not be nested under the parent any more: read them directly.
  for (const legId of [t.tp_leg_id, t.sl_leg_id]) {
    if (legId && !rows.some((r) => r.id === legId)) {
      const l = await A.getOrder(m.c, legId);
      if (Number(l.filled_qty) > 0) rows.push({ id: l.id, side: l.side, filled_qty: Number(l.filled_qty), filled_avg_price: Number(l.filled_avg_price), filled_at: l.filled_at ?? "", type: l.type, client_order_id: l.client_order_id });
    }
  }
  const fills: Fill[] = rows.map((r) => ({ side: r.side, qty: Number(r.filled_qty), price: Number(r.filled_avg_price), at: r.filled_at }));
  const p = pairFills(fills);
  if (!p.closed) {
    ctx.note(`${t.symbol} (${t.id}) shows no position but its fills do not add up yet; will check again next cycle.`);
    return;
  }
  let reason = t.exit_reason;
  if (!reason) {
    const lastSell = rows.filter((r) => r.side === "sell").sort((a, b) => a.filled_at.localeCompare(b.filled_at)).at(-1);
    if (lastSell?.id === t.tp_leg_id || lastSell?.type === "limit") reason = "target";
    else reason = t.trail_active ? "trail" : "stop";
  }
  await noteTrade(t, `Closed: sold at $${p.exitAvg?.toFixed(2)} (${reason}). P&L $${p.pnlUsd} (${p.pnlPct}%).`, {
    status: "closed", exit_price: p.exitAvg, exit_at: p.exitAt, exit_reason: reason, pnl_usd: p.pnlUsd, pnl_pct: p.pnlPct, entry_price: p.entryAvg,
  });
  ctx.count("trades_closed");
}

// ---------- exits ----------

/** Cancels the protective legs, waits for the cancel, then sells. Alpaca rejects a sell while legs hold the shares. */
export async function exitTrade(m: Market, t: Trade, reason: string, ctx: JobContext, qty?: number, rules?: Rules) {
  const pos = m.positions.find((p) => p.symbol === t.symbol);
  const held = pos ? Number(pos.qty) : 0;
  if (held <= 0) return;
  const sellQty = Math.min(qty ?? held, held);
  const partial = sellQty < held;
  if (env.dryRun) {
    ctx.note(`Dry run: would sell ${sellQty} ${t.symbol} (${reason}).`);
    return;
  }
  const legs = [t.tp_leg_id, t.sl_leg_id].filter((x): x is string => !!x);
  if (legs.length && !(await A.cancelAndConfirm(m.c, legs))) {
    ctx.note(`${t.symbol}: stop/target cancel not confirmed yet; the ${reason} exit will retry next cycle.`);
    return;
  }
  const used = must(await db().from("orders").select("client_order_id").eq("trade_id", t.id), "reading order ids") as { client_order_id: string }[];
  const tag = partial ? "trim" : "exit";
  const n = used.filter((u) => u.client_order_id?.startsWith(`ANC-${t.id}-${tag}`)).length;
  const clientId = `ANC-${t.id}-${tag}${n ? n + 1 : ""}`;
  try {
    await A.submitMarketSell(m.c, t.symbol, sellQty, clientId);
  } catch (e) {
    ctx.note(`${t.symbol}: sell order failed (${(e as Error).message}); will retry next cycle.`);
    // Put protection back so the shares are never left without a stop.
    if (t.stop_price && t.target_price) await reprotect(m, t, held, ctx, 0);
    return;
  }
  ctx.count(partial ? "trims" : "exits");
  if (partial) {
    const r = rules!;
    const stop = t.stop_price ?? bracketPrices(t.entry_price!, r).stop;
    const target = t.target_price ?? bracketPrices(t.entry_price!, r).target;
    await reprotect(m, { ...t, stop_price: stop, target_price: target }, held - sellQty, ctx, n + 1);
    await noteTrade(t, `Sold ${sellQty} shares (${reason}); ${held - sellQty} remain with stop $${stop} and target $${target}.`, { qty: held - sellQty });
  } else {
    await noteTrade(t, `Exit order sent for ${sellQty} shares (${reason}).`, { exit_reason: reason, tp_leg_id: null, sl_leg_id: null });
  }
}

async function reprotect(m: Market, t: Trade, qty: number, ctx: JobContext, n: number) {
  try {
    const oco = await A.submitOco(m.c, t.symbol, qty, t.target_price!, t.stop_price!, `ANC-${t.id}-oco${n + 1}`);
    const sl = oco.legs?.find((l) => l.type === "stop" || l.type === "stop_limit");
    await db().from("trades").update({ tp_leg_id: oco.id, sl_leg_id: sl?.id ?? null }).eq("id", t.id);
  } catch (e) {
    ctx.note(`${t.symbol}: could not re-place stop/target (${(e as Error).message}); retrying next cycle.`);
  }
}

export interface ExitReview { symbol: string; decision: { event_type: string; confidence: number; reason: string }; url: string; headline: string }

/**
 * Per position, in order: rule compliance after a Karthik change, time exit, bad-news exit,
 * stop/target re-set, trailing stop, drift trim.
 */
export async function managePositions(m: Market, rules: Rules, rulesVersion: number, exitReviews: ExitReview[], ctx: JobContext) {
  if (!m.open) return;
  for (const t of (await openTrades()).filter((x) => x.status === "open")) {
    const pos = m.positions.find((p) => p.symbol === t.symbol);
    if (!pos || !t.entry_price) continue;
    const price = Number(pos.current_price);
    const mv = Number(pos.market_value);
    const sector = universeBySymbol.get(t.symbol)?.sector ?? "Unclassified";

    // Rule compliance (Karthik may have tightened the rules mid-pilot)
    const excluded =
      rules.excluded_symbols.includes(t.symbol) ||
      rules.excluded_sectors.some((s) => s.toLowerCase() === sector.toLowerCase()) ||
      (rules.allowed_universe !== null && !rules.allowed_universe.includes(t.symbol));
    if (excluded) {
      await exitTrade(m, t, "rule_change", ctx);
      ctx.note(`Sold ${t.symbol}: no longer allowed under rules v${rulesVersion}.`);
      continue;
    }

    const dayNum = tradingDayNumber(m.tradingDates, t.entry_trading_date ?? m.et.date, m.et.date);
    const timeExit = timeExitDue(dayNum, m.et.date, m.et.hhmm, rules);
    if (timeExit) {
      await exitTrade(m, t, timeExit, ctx);
      continue;
    }

    const review = exitReviews.find((r) => r.symbol === t.symbol);
    if (review && (NEVER_LONG_EVENT_TYPES as readonly string[]).includes(review.decision.event_type) && review.decision.confidence >= rules.news_exit_min_confidence) {
      await exitTrade(m, t, "news_exit", ctx);
      await noteTrade(t, `Bad news: ${review.headline} (${review.url}). ${review.decision.reason}`);
      continue;
    }

    // Stops and targets follow the current rules; a trailing stop is never loosened.
    const base = bracketPrices(t.entry_price, rules);
    const high = Math.max(t.high_water ?? t.entry_price, price);
    let stop = t.trail_active ? (t.stop_price ?? base.stop) : base.stop;
    const trailed = trailStop(t.entry_price, high, stop, rules);
    const trailing = trailed > stop || t.trail_active;
    stop = trailed;
    const target = base.target;
    const patch: Record<string, unknown> = { high_water: high };
    if (!env.dryRun) {
      try {
        if (t.sl_leg_id && t.stop_price !== stop) {
          const o = await A.replaceOrder(m.c, t.sl_leg_id, { stop_price: stop });
          Object.assign(patch, { sl_leg_id: o.id, stop_price: stop, trail_active: trailing });
          ctx.note(`${t.symbol} stop moved to $${stop}${trailing ? " (trailing)" : ""}.`);
        }
        if (t.tp_leg_id && t.target_price !== target) {
          const o = await A.replaceOrder(m.c, t.tp_leg_id, { limit_price: target });
          Object.assign(patch, { tp_leg_id: o.id, target_price: target });
        }
      } catch (e) {
        ctx.note(`${t.symbol}: could not update stop/target (${(e as Error).message}).`);
      }
    }
    must(await db().from("trades").update(patch).eq("id", t.id), "saving high-water");

    const trim = driftTrimQty(mv, price, m.equity, rules);
    if (trim > 0) {
      await exitTrade(m, { ...t, ...patch } as Trade, "trim", ctx, trim, rules);
      ctx.note(`Trimmed ${trim} ${t.symbol}: it had grown to ${((mv / m.equity) * 100).toFixed(1)}% of the portfolio (cap ${rules.max_position_pct}%).`);
    }
  }
}

// ---------- kill switch / daily pause ----------

export async function riskChecks(m: Market, rules: Rules, cfg: ConfigState, ctx: JobContext) {
  const killLine = HARD_LIMITS.startingEquity * (1 - rules.kill_switch_pct / 100);
  if (!cfg.kill_switch && m.equity <= killLine) {
    await db().from("config_state").update({ kill_switch: true, kill_switch_at: m.now.toISOString() }).eq("id", 1);
    cfg.kill_switch = true;
    for (const o of await A.listOrders(m.c, "open")) if (/^ANC-T\d+-entry$/.test(o.client_order_id)) await A.cancelOrder(m.c, o.id);
    for (const t of (await openTrades()).filter((x) => x.status === "open")) await exitTrade(m, t, "kill", ctx);
    const text = `Equity is $${m.equity.toFixed(0)}, ${rules.kill_switch_pct}% or more below the $100,000 start. The system has closed every position and stopped trading for the rest of the pilot.`;
    await sendToKarthik({ kind: "kill", subject: "Anchorline pilot: kill switch triggered, all positions closed", text, html: textToHtml(text) }).catch((e) => ctx.note((e as Error).message));
    ctx.note("Kill switch triggered.");
  }
  const lastEquity = Number(m.account.last_equity);
  if (cfg.pause_date !== m.et.date && lastEquity > 0 && m.equity <= lastEquity * (1 - rules.daily_pause_pct / 100)) {
    await db().from("config_state").update({ pause_date: m.et.date }).eq("id", 1);
    cfg.pause_date = m.et.date;
    ctx.note(`Equity down ${(((lastEquity - m.equity) / lastEquity) * 100).toFixed(1)}% today: new entries paused until tomorrow; exits continue.`);
  }
}

// ---------- entries ----------

async function refPriceAt(c: A.AlpacaCreds, symbol: string, iso: string, now: Date): Promise<number | null> {
  const t = Date.parse(iso);
  const recent = now.getTime() - t < 16 * 60_000;
  const end = new Date(Math.min(t, now.getTime() - (recent ? 0 : 16 * 60_000))).toISOString();
  const start = new Date(t - 4 * 86400_000).toISOString();
  const bars = (await A.getBars(c, [symbol], "1Min", start, end, recent ? "iex" : "sip"))[symbol] ?? [];
  return bars.length ? bars[bars.length - 1].c : null;
}

export async function priceAt(c: A.AlpacaCreds, symbol: string, iso: string, now = new Date()) {
  return refPriceAt(c, symbol, iso, now);
}

interface Candidate {
  id: number; symbol: string; score: number; reason: string; evidence_quote: string; news_url: string; headline: string;
  published_at: string; source_id: string; source_trust: number; event_type: string; confidence: number; cluster_id: number;
}

export async function placeEntries(m: Market, rules: Rules, rulesVersion: number, cfg: ConfigState, minScore: number, targetPct: number, ctx: JobContext) {
  const cutoff = new Date(m.now.getTime() - 24 * 3600_000).toISOString();
  const stale = must(await db().from("candidates").update({ decision: "rejected", rejection_reason: "News is more than 24 hours old; the chance has passed." }).eq("decision", "planned").lt("published_at", cutoff).select("id"), "expiring candidates");
  if (stale.length) ctx.count("candidates_expired", stale.length);

  const planned = must(await db().from("candidates").select("*").eq("decision", "planned").order("score", { ascending: false }), "reading planned candidates") as Candidate[];
  if (!planned.length) return;
  if (!m.open) return;
  if (!entryWindowOpen(m.et.date, m.et.hhmm, rules)) {
    ctx.note(`${planned.length} planned entr${planned.length === 1 ? "y waits" : "ies wait"} for the entry window (from ${rules.entry_not_before_et} ET).`);
    return;
  }

  const universe = Object.fromEntries(
    Object.entries(cfg.universe_stats ?? {}).map(([s, v]) => [s, { sector: universeBySymbol.get(s)?.sector ?? "Unclassified", eligible: v.eligible }]),
  );
  const pending = (await openTrades()).filter((t) => t.status === "pending").map((t) => t.symbol);
  const positions = m.positions.map((p) => ({ symbol: p.symbol, marketValue: Number(p.market_value), sector: universeBySymbol.get(p.symbol)?.sector ?? "Unclassified" }));
  let cash = m.cash;
  const snaps = await A.getSnapshots(m.c, planned.map((p) => p.symbol));

  for (const cand of planned) {
    const snap = snaps[cand.symbol];
    const last = snap?.latestTrade?.p ?? 0;
    const ask = snap?.latestQuote?.ap ?? 0;
    // IEX quotes can be stale or wide; use the last trade when the ask is missing or far off.
    const basis = ask > 0 && last > 0 && Math.abs(ask / last - 1) < 0.02 ? ask : last;
    if (!basis) {
      await reject(cand, "No current price available from Alpaca; skipped.");
      continue;
    }
    const limitPrice = round2(basis * (1 + rules.limit_buffer_pct / 100));
    let moved: number | null = null;
    try {
      const ref = await refPriceAt(m.c, cand.symbol, cand.published_at, m.now);
      if (ref) moved = Math.round(((last / ref - 1) * 100) * 10) / 10;
    } catch (e) {
      ctx.note(`${cand.symbol}: price at news time unavailable (${(e as Error).message}).`);
    }
    const existing = positions.find((p) => p.symbol === cand.symbol)?.marketValue ?? 0;
    const size = sizeEntry({ equity: m.equity, cash, price: limitPrice, sourceTrust: Number(cand.source_trust), existingValue: existing, rules, targetPct });
    const gateState: GateState = {
      baseUrl: m.c.baseUrl, tradingEnabled: env.tradingEnabled, marketOpen: m.open, killSwitch: cfg.kill_switch,
      dailyPause: cfg.pause_date === m.et.date, equity: m.equity, cash, positions, pendingEntrySymbols: pending, universe, rules, minScore,
    };
    const verdict = checkGate({ kind: "entry", symbol: cand.symbol, qty: size.qty, limitPrice, score: Number(cand.score), movedPct: moved, newsUrl: cand.news_url, reason: cand.reason }, gateState);
    if (!verdict.ok) {
      // Waiting conditions keep the candidate for a later cycle; everything else is final.
      if (["market_open", "max_positions", "cash_reserve"].includes(verdict.check)) {
        await db().from("candidates").update({ rejection_reason: `Waiting: ${verdict.reason}`, moved_pct: moved }).eq("id", cand.id);
      } else {
        await reject(cand, verdict.reason, moved);
      }
      ctx.count(`gate_${verdict.check}`);
      continue;
    }

    const { stop, target } = bracketPrices(limitPrice, rules);
    if (env.dryRun) {
      await db().from("candidates").update({ decision: "would_buy", moved_pct: moved, rejection_reason: `Dry run: would buy ${size.qty} ${cand.symbol} at limit $${limitPrice} (stop $${stop}, target $${target}).` }).eq("id", cand.id);
      ctx.note(`Dry run: would buy ${size.qty} ${cand.symbol} at $${limitPrice}.`);
      ctx.count("would_buy");
      continue;
    }

    const tradeId = must(await db().rpc("next_trade_id"), "allocating trade id") as string;
    const links = must(await db().from("news_clusters").select("links").eq("id", cand.cluster_id).single(), "reading news links") as { links: unknown[] };
    must(await db().from("trades").insert({
      id: tradeId, symbol: cand.symbol, sector: universeBySymbol.get(cand.symbol)?.sector, status: "pending", candidate_id: cand.id,
      reason: cand.reason, evidence_quote: cand.evidence_quote, news_url: cand.news_url, news_links: links.links, headline: cand.headline,
      source_id: cand.source_id, event_type: cand.event_type, confidence: cand.confidence, score: cand.score, rules_version: rulesVersion,
      qty: size.qty, entry_limit: limitPrice, stop_price: stop, target_price: target,
    }), "creating trade");
    try {
      const o = await A.submitBracketEntry(m.c, { symbol: cand.symbol, qty: size.qty, limitPrice, takeProfit: target, stopLoss: stop, clientOrderId: `ANC-${tradeId}-entry` });
      await db().from("trades").update({ entry_order_id: o.id }).eq("id", tradeId);
      await db().from("candidates").update({ decision: "entered", trade_id: tradeId, moved_pct: moved, rejection_reason: null }).eq("id", cand.id);
      pending.push(cand.symbol);
      cash -= size.qty * limitPrice;
      ctx.count("entries_sent");
      ctx.note(`Buy order ${tradeId}: ${size.qty} ${cand.symbol} at limit $${limitPrice}.`);
    } catch (e) {
      await db().from("trades").update({ status: "cancelled", notes: [`Order rejected by Alpaca: ${(e as Error).message}`] }).eq("id", tradeId);
      await reject(cand, `Alpaca rejected the order: ${(e as Error).message.slice(0, 200)}`, moved, tradeId);
    }
  }
}

async function reject(cand: Candidate, reason: string, moved: number | null = null, tradeId: string | null = null) {
  await db().from("candidates").update({ decision: "rejected", rejection_reason: reason, moved_pct: moved, trade_id: tradeId }).eq("id", cand.id);
}

// ---------- snapshots ----------

export async function snapshot(m: Market, kind: "cycle" | "close") {
  let spy: number | null = null;
  try {
    spy = (await A.getSnapshots(m.c, ["SPY"])).SPY?.latestTrade?.p ?? null;
  } catch {
    spy = null;
  }
  await db().from("equity_snapshots").insert({ kind, equity: m.equity, cash: Number(m.account.cash), last_equity: Number(m.account.last_equity), spy_price: spy });
  if (m.positions.length) {
    await db().from("positions_snapshots").insert(m.positions.map((p) => ({
      symbol: p.symbol, qty: Number(p.qty), avg_entry_price: Number(p.avg_entry_price), current_price: Number(p.current_price),
      market_value: Number(p.market_value), unrealized_pl: Number(p.unrealized_pl),
    })));
  }
}

/** Cancels pending buy orders that the current rules no longer allow (Karthik's changes apply at once). */
export async function cancelNonCompliantPending(m: Market, rules: Rules, ctx: JobContext) {
  for (const t of (await openTrades()).filter((x) => x.status === "pending" && x.entry_order_id)) {
    const sector = universeBySymbol.get(t.symbol)?.sector ?? "Unclassified";
    const why = rules.trading_paused
      ? "buying paused by Karthik"
      : rules.excluded_symbols.includes(t.symbol) || rules.excluded_sectors.some((s) => s.toLowerCase() === sector.toLowerCase()) || (rules.allowed_universe !== null && !rules.allowed_universe.includes(t.symbol))
        ? "stock or sector no longer allowed"
        : null;
    if (!why || env.dryRun) continue;
    const o = await A.getOrder(m.c, t.entry_order_id!);
    await A.cancelAndConfirm(m.c, [o.id, ...(o.legs ?? []).map((l) => l.id)]);
    ctx.note(`Cancelled pending buy ${t.id} ${t.symbol}: ${why}.`);
  }
}
