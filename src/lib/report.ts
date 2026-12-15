// Builds the daily report, the final report and the fact sheet used to answer Karthik's questions.
import "server-only";
import { HARD_LIMITS, PILOT, env } from "@/config";
import * as A from "@/lib/alpaca";
import { activeRules, configState, db, must } from "@/lib/db";
import { sourceLabel } from "@/lib/news/pipeline";
import { priceAt } from "@/lib/trading";
import { etParts, istString, tradingDayNumber } from "@/lib/time";

const sign = (n: number, d = 1) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(d)}`;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export async function performance(c: A.AlpacaCreds) {
  const [account, cfg] = await Promise.all([A.getAccount(c), configState()]);
  const equity = Number(account.equity);
  const lastEquity = Number(account.last_equity);
  const start = cfg.go_live_at ?? `${PILOT.firstDay}T14:30:00Z`;
  let spyStart: number | null = null;
  let spyNow: number | null = null;
  try {
    spyStart = await priceAt(c, "SPY", start);
    spyNow = (await A.getSnapshots(c, ["SPY"])).SPY?.latestTrade?.p ?? null;
  } catch {
    // SPY data missing: the report says so instead of guessing.
  }
  return {
    equity,
    lastEquity,
    portfolioPct: (equity / HARD_LIMITS.startingEquity - 1) * 100,
    dayPct: lastEquity ? (equity / lastEquity - 1) * 100 : 0,
    spyPct: spyStart && spyNow ? (spyNow / spyStart - 1) * 100 : null,
    cash: Number(account.cash),
    start,
  };
}

interface TradeRow {
  id: string; symbol: string; status: string; qty: number; entry_price: number | null; entry_at: string | null; exit_price: number | null;
  exit_at: string | null; exit_reason: string | null; pnl_usd: number | null; pnl_pct: number | null; reason: string; news_url: string;
  stop_price: number | null; target_price: number | null; entry_trading_date: string | null; excess_return_pct: number | null; spy_return_pct: number | null;
  source_id: string | null; headline: string | null;
}

export async function buildDailyReport(now = new Date()) {
  const c = A.graded();
  const p = await performance(c);
  const { rules, version } = await activeRules(now);
  const cfg = await configState();
  const last = must(await db().from("emails_out").select("sent_at").eq("kind", "report").eq("status", "sent").order("sent_at", { ascending: false }).limit(1), "reading last report");
  const since = last[0]?.sent_at ?? new Date(now.getTime() - 24 * 3600_000).toISOString();

  const trades = must(await db().from("trades").select("*").order("created_at"), "reading trades") as TradeRow[];
  const bought = trades.filter((t) => t.entry_at && t.entry_at >= since);
  const sold = trades.filter((t) => t.status === "closed" && t.exit_at && t.exit_at >= since);
  const open = trades.filter((t) => t.status === "open");
  const closed = trades.filter((t) => t.status === "closed");
  const positions = await A.listPositions(c);
  const calendar = await A.getCalendar(c, "2026-12-01", "2026-12-31");
  const today = etParts(now).date;

  const rejected = must(await db().from("candidates").select("symbol, score, rejection_reason, headline, news_url").eq("decision", "rejected").gte("created_at", since).order("score", { ascending: false, nullsFirst: false }), "reading rejected candidates") as { symbol: string; score: number | null; rejection_reason: string; headline: string; news_url: string }[];
  const newsCount = (await db().from("news_items").select("id", { count: "exact", head: true }).gte("ingested_at", since)).count ?? 0;
  const ruleChanges = must(await db().from("rules_versions").select("version, quote, summary, effective_from, source").gte("created_at", since).neq("source", "initial").order("version"), "reading rule changes") as { version: number; quote: string; summary: string; effective_from: string }[];
  const trustChanges = must(await db().from("source_trust_history").select("kind, key, before, after, trade_id").gte("created_at", since).order("created_at"), "reading trust changes") as { kind: string; key: string; before: number; after: number; trade_id: string }[];
  const cost = must(await db().from("ai_calls").select("cost_usd, tokens_in, tokens_out").gte("created_at", since), "reading AI cost") as { cost_usd: number; tokens_in: number; tokens_out: number }[];
  const costUsd = cost.reduce((a, r) => a + Number(r.cost_usd), 0);
  const tokens = cost.reduce((a, r) => a + r.tokens_in + r.tokens_out, 0);
  const ignored = must(await db().from("emails_in").select("from_address, subject, received_at").eq("classification", "ignored").eq("pilot_related", true).gte("processed_at", since), "reading ignored emails") as { from_address: string; subject: string; received_at: string }[];
  const refusedMail = must(await db().from("emails_in").select("subject, action_taken").eq("classification", "refused").gte("processed_at", since), "reading refused emails") as { subject: string; action_taken: string }[];

  const dayLabel = now.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
  const spyTxt = p.spyPct === null ? "S&P 500 n/a" : `S&P 500 ${sign(p.spyPct)}%`;
  const subject = `Anchorline pilot, ${dayLabel}: ${bought.length} bought, ${sold.length} sold, portfolio ${sign(p.portfolioPct)}% vs ${spyTxt}`;

  const L: string[] = [];
  const quiet = !bought.length && !sold.length;
  if (quiet) {
    const top = rejected[0];
    L.push(`No trades in the last session. ${newsCount} news items reviewed; none passed the bar.${top ? ` Closest call: ${top.symbol}${top.score ? `, score ${Number(top.score).toFixed(0)}` : ""}: ${top.rejection_reason}` : ""}`);
  } else {
    L.push(`${bought.length} bought and ${sold.length} sold in the last session. Portfolio ${usd(p.equity)}, ${sign(p.portfolioPct)}% since the start against ${spyTxt.replace("S&P 500 ", "")} for the S&P 500.`);
  }
  if (cfg.kill_switch) L.push("The kill switch is on: every position was closed and trading has stopped for the pilot.");

  L.push("", "Trades in the last session");
  if (!bought.length && !sold.length) L.push("None.");
  for (const t of bought) L.push(`- Bought ${t.qty} ${t.symbol} at $${t.entry_price?.toFixed(2)} (${t.id}, ${usd((t.entry_price ?? 0) * t.qty)}). Why: ${firstSentence(t.reason)} News: ${t.news_url}${t.status === "closed" ? ` Result: ${sign(t.pnl_pct ?? 0)}% (${t.exit_reason}).` : ""}`);
  for (const t of sold.filter((x) => !bought.includes(x))) L.push(`- Sold ${t.qty} ${t.symbol} at $${t.exit_price?.toFixed(2)} (${t.id}, ${t.exit_reason}). Result: ${sign(t.pnl_pct ?? 0)}% ($${t.pnl_usd?.toFixed(0)})${t.excess_return_pct !== null ? `, ${sign(t.excess_return_pct)}% against the S&P 500` : ""}. Bought because: ${firstSentence(t.reason)} News: ${t.news_url}`);

  L.push("", "Open positions");
  if (!open.length) L.push("None.");
  for (const t of open) {
    const pos = positions.find((x) => x.symbol === t.symbol);
    const day = t.entry_trading_date ? tradingDayNumber(calendar.map((d) => d.date), t.entry_trading_date, today) : 1;
    L.push(`- ${t.symbol} (${t.id}): day ${Math.min(day, rules.max_hold_days)} of ${rules.max_hold_days}, P&L ${pos ? `${sign(Number(pos.unrealized_plpc) * 100)}% ($${Number(pos.unrealized_pl).toFixed(0)})` : "n/a"}, stop $${t.stop_price}, target $${t.target_price}.`);
  }

  L.push("", "Completed trades");
  L.push(`${closed.length} of ${PILOT.completedTradesNeeded} needed. ${cfg.pace_note ?? ""}`.trim());

  L.push("", "Decisions not taken");
  L.push(`${rejected.length} candidate${rejected.length === 1 ? "" : "s"} rejected.`);
  for (const r of rejected.slice(0, 3)) L.push(`- ${r.symbol}${r.score ? ` (score ${Number(r.score).toFixed(0)})` : ""}: ${r.rejection_reason} ${r.news_url}`);

  L.push("", "Rule changes");
  if (!ruleChanges.length && !refusedMail.length && !ignored.length) L.push("None received.");
  for (const r of ruleChanges) L.push(`- Rules v${r.version}, effective ${istString(new Date(r.effective_from))} IST: ${r.summary} (from your email: "${r.quote}")`);
  for (const r of refusedMail) L.push(`- Not applied: "${r.subject}". ${r.action_taken}`);
  for (const r of ignored) L.push(`- An email from ${r.from_address} ("${r.subject}") asked about the pilot. It was not from your verified address, so it was not read or followed.`);
  L.push(`Rules in force: v${version}.`);

  L.push("", "Source trust");
  if (!trustChanges.length) L.push("No changes (no trades closed since the last report).");
  for (const t of trustChanges) L.push(`- ${t.kind === "source" ? sourceLabel(t.key) : t.key.replace(/_/g, " ")}: ${Number(t.before).toFixed(2)} to ${Number(t.after).toFixed(2)} after ${t.trade_id}${t.after < t.before ? " (fell)" : ""}.`);

  L.push("", "Cost");
  L.push(`Gemini: ${tokens.toLocaleString("en-US")} tokens, $${costUsd.toFixed(4)} at list price (we are on the free tier, so nothing was charged). Hosting and database: $0 on free tiers.`);

  L.push("", `Dashboard: ${env.publicBaseUrl || "(link not set)"}`);
  return { subject, text: L.join("\n") };
}

function firstSentence(s: string) {
  const m = /^[\s\S]*?[.!?](\s|$)/.exec(s);
  return (m ? m[0] : s).trim();
}

/** Plain facts for answering a question from Karthik. No keys, config internals or emails. */
export async function factSheet(): Promise<string> {
  const c = A.graded();
  const p = await performance(c);
  const { rules, version } = await activeRules();
  const trades = must(await db().from("trades").select("id, symbol, status, qty, entry_price, exit_price, pnl_pct, pnl_usd, exit_reason, reason, entry_at, exit_at").order("created_at"), "reading trades") as TradeRow[];
  const lines = [
    `Portfolio value ${usd(p.equity)}; ${sign(p.portfolioPct)}% since the start; today ${sign(p.dayPct)}%; S&P 500 since start ${p.spyPct === null ? "not available" : sign(p.spyPct) + "%"}. Cash ${usd(p.cash)}.`,
    `Completed trades: ${trades.filter((t) => t.status === "closed").length} of ${PILOT.completedTradesNeeded}. Open: ${trades.filter((t) => t.status === "open").length}.`,
    `Rules v${version}: position ${rules.target_position_pct}% (cap ${rules.max_position_pct}%), stop ${rules.stop_loss_pct}%, target ${rules.take_profit_pct}%, hold up to ${rules.max_hold_days} trading days, cash reserve ${rules.cash_reserve_pct}%, sector cap ${rules.sector_cap_pct}%, max ${rules.max_positions} positions, min score ${rules.min_score}, excluded sectors ${rules.excluded_sectors.join(", ") || "none"}, excluded stocks ${rules.excluded_symbols.join(", ") || "none"}, buying paused ${rules.trading_paused ? "yes" : "no"}.`,
    ...trades.map((t) => `${t.id} ${t.symbol} ${t.status}: ${t.qty} shares, bought ${t.entry_price ?? "-"} at ${t.entry_at ?? "-"}, sold ${t.exit_price ?? "-"} at ${t.exit_at ?? "-"} (${t.exit_reason ?? "-"}), P&L ${t.pnl_pct ?? "-"}%. Reason: ${t.reason}`),
    `Dashboard: ${env.publicBaseUrl}`,
  ];
  return lines.join("\n");
}
