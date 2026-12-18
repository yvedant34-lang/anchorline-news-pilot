// One function per scheduled job. Each runs inside runJob (lock + runs row).
import "server-only";
import { PILOT, RULE_DEFAULTS, env } from "@/config";
import * as A from "@/lib/alpaca";
import { activeRules, configState, db, must, universe, updateConfigState } from "@/lib/db";
import { pingGemini } from "@/lib/gemini";
import { processInbox } from "@/lib/mail/inbox";
import { sendToKarthik, textToHtml, verifySmtp } from "@/lib/mail/send";
import { evaluate, ingest } from "@/lib/news/pipeline";
import { buildDailyReport } from "@/lib/report";
import { betaUpdate, paceState } from "@/lib/rules-math";
import { runJob, type JobContext, type JobResult } from "@/lib/runs";
import { etParts } from "@/lib/time";
import {
  cancelNonCompliantPending, loadMarket, managePositions, placeEntries, priceAt, riskChecks, snapshot, syncOrders,
} from "@/lib/trading";

const TRADING_LOCK = "trading";

// ---------- preflight (6:30 pm IST) ----------

async function preflight(ctx: JobContext): Promise<string> {
  const c = A.graded();
  A.assertPaper(c);
  const [clock, calendar] = await Promise.all([A.getClock(c), A.getCalendar(c, etParts(new Date()).date, etParts(new Date()).date)]);
  const today = etParts(new Date()).date;
  const tradingDay = calendar.some((d) => d.date === today);

  let config = await A.getAccountConfig(c);
  if (config.max_margin_multiplier !== "1" || config.no_shorting !== true) {
    config = await A.setCashOnly(c);
    ctx.note("Account was not cash-only; set max margin multiplier 1 and shorting off.");
  }
  if (config.max_margin_multiplier !== "1" || config.no_shorting !== true) throw new Error("Account configuration read back is not cash-only with shorting off.");
  await updateConfigState({ account_config: { max_margin_multiplier: config.max_margin_multiplier, no_shorting: config.no_shorting }, account_config_checked_at: new Date().toISOString() });

  const account = await A.getAccount(c);
  if (account.trading_blocked || account.account_blocked) throw new Error("Alpaca reports the account as blocked.");
  await activeRules();

  const checks: string[] = [`paper URL ok`, `cash-only (margin ${config.max_margin_multiplier}, no shorting ${config.no_shorting})`, `equity $${Number(account.equity).toFixed(0)}`];
  try { await pingGemini(); checks.push("Gemini ok"); } catch (e) { ctx.note(`Gemini check failed: ${(e as Error).message}`); }
  try {
    await verifySmtp();
    checks.push("email ok");
    // Brief's connection test: one email to Karthik the first time the mail login works.
    const sent = must(await db().from("emails_out").select("id").eq("kind", "test").eq("status", "sent").limit(1), "checking test email") as { id: number }[];
    if (!sent.length) {
      const text = `The Anchorline news pilot is connected.\n\nAlpaca paper account: cash only, no short selling, equity $${Number(account.equity).toFixed(0)}.\nNews sources: SEC EDGAR filings and Alpaca news.\nDashboard: ${env.publicBaseUrl}/karthik\n\nReply to this address to change the pilot's conditions. Only emails from this address are acted on.`;
      const r = await sendToKarthik({ kind: "test", subject: "Anchorline pilot: system connected", text, html: textToHtml(text) });
      checks.push(`test email ${r.status}`);
    }
  } catch (e) { ctx.note(`Email check failed: ${(e as Error).message}`); }
  checks.push(tradingDay ? `today ${today} is a trading day` : `today ${today} is not a trading day; trading jobs will skip`);
  checks.push(`market ${clock.is_open ? "open" : "closed"}, next open ${clock.next_open}`);
  checks.push(`DRY_RUN=${env.dryRun}, TRADING_ENABLED=${env.tradingEnabled}`);
  return `Preflight: ${checks.join("; ")}.`;
}

// ---------- preopen (7:00 pm IST) ----------

async function refreshUniverseStats(c: A.AlpacaCreds, ctx: JobContext) {
  const end = new Date(Date.now() - 20 * 60_000).toISOString();
  const start = new Date(Date.now() - 45 * 86400_000).toISOString();
  const bars = await A.getBars(c, universe.map((u) => u.symbol), "1Day", start, end, "sip");
  const rules = (await activeRules()).rules;
  const stats: Record<string, { price: number; adv: number; eligible: boolean }> = {};
  for (const u of universe) {
    const b = (bars[u.symbol] ?? []).slice(-20);
    if (!b.length) continue;
    const price = b[b.length - 1].c;
    const adv = b.reduce((a, x) => a + x.c * x.v, 0) / b.length;
    stats[u.symbol] = { price, adv: Math.round(adv), eligible: price >= rules.min_price && adv >= rules.min_adv_usd };
  }
  await updateConfigState({ universe_stats: stats, universe_stats_at: new Date().toISOString() });
  ctx.count("universe_eligible", Object.values(stats).filter((s) => s.eligible).length);
  ctx.count("universe_priced", Object.keys(stats).length);
}

async function preopen(ctx: JobContext): Promise<string> {
  const c = A.graded();
  const cfg = await configState();
  const today = etParts(new Date()).date;
  if (!cfg.universe_stats_at || etParts(new Date(cfg.universe_stats_at)).date !== today) await refreshUniverseStats(c, ctx);
  const { rules, version } = await activeRules();
  const since = cfg.last_news_check ?? new Date(Date.now() - 18 * 3600_000).toISOString();
  await ingest(c, since, ctx);
  await updateConfigState({ last_news_check: new Date().toISOString() });
  const pace = await currentPace(rules);
  const held = new Set((await A.listPositions(c)).map((p) => p.symbol));
  await evaluate(rules, version, pace.minScore, held, ctx);
  const planned = must(await db().from("candidates").select("symbol, score").eq("decision", "planned"), "reading plan") as { symbol: string; score: number }[];
  return `Pre-open plan: ${planned.length} candidate${planned.length === 1 ? "" : "s"} (${planned.map((p) => `${p.symbol} ${Number(p.score).toFixed(0)}`).join(", ") || "none"}). Entries go out from ${rules.entry_not_before_et} ET.`;
}

async function currentPace(rules: typeof RULE_DEFAULTS) {
  const [closed, open] = await Promise.all([
    db().from("trades").select("id", { count: "exact", head: true }).eq("status", "closed"),
    db().from("trades").select("id", { count: "exact", head: true }).in("status", ["open", "pending"]),
  ]);
  return paceState({ completed: closed.count ?? 0, open: open.count ?? 0, now: new Date(), rules });
}

// ---------- cycle (every 5 min in market hours) ----------

async function cycle(ctx: JobContext): Promise<string> {
  const c = A.graded();
  const m = await loadMarket(c, ctx);
  if (!m.tradingDates.includes(m.et.date) && !m.simulated) return "Not a trading day.";
  if (!m.open) return "Market closed.";
  const cfg = await configState();
  const { rules, version } = await activeRules(m.now);

  await snapshot(m, "cycle");
  await riskChecks(m, rules, cfg, ctx);
  await syncOrders(m, rules, ctx);
  await cancelNonCompliantPending(m, rules, ctx);

  // Positions may have changed during sync.
  m.positions = await A.listPositions(c);

  if (!cfg.universe_stats) await refreshUniverseStats(c, ctx);
  const since = new Date(Date.parse(cfg.last_news_check ?? new Date(Date.now() - 3600_000).toISOString()) - 10 * 60_000).toISOString();
  await ingest(c, since, ctx);
  await updateConfigState({ last_news_check: m.now.toISOString() });

  const pace = await currentPace(rules);
  if (pace.stage !== cfg.pace_stage) await updateConfigState({ pace_stage: pace.stage, pace_note: pace.note });
  const { exitReviews } = await evaluate(rules, version, pace.minScore, new Set(m.positions.map((p) => p.symbol)), ctx);

  await managePositions(m, rules, version, exitReviews, ctx);
  if (!cfg.kill_switch) await placeEntries(m, rules, version, await configState(), pace.minScore, pace.targetPct, ctx);
  return `Cycle done at ${m.et.hhmm} ET. Equity $${m.equity.toFixed(0)}, ${m.positions.length} position${m.positions.length === 1 ? "" : "s"}.`;
}

// ---------- exits (3:40 pm ET) ----------

async function exits(ctx: JobContext): Promise<string> {
  const c = A.graded();
  const m = await loadMarket(c, ctx);
  if (!m.open) return "Market closed.";
  const { rules, version } = await activeRules(m.now);
  await syncOrders(m, rules, ctx);
  m.positions = await A.listPositions(c);
  await managePositions(m, rules, version, [], ctx);
  return `Exit check at ${m.et.hhmm} ET.`;
}

// ---------- close_day (4:15 pm ET) ----------

async function closeDay(ctx: JobContext): Promise<string> {
  const c = A.graded();
  const m = await loadMarket(c, ctx);
  const { rules } = await activeRules(m.now);
  // Sync with the market treated as closed: only bookkeeping, no orders.
  await syncOrders({ ...m, open: false }, rules, ctx);
  await snapshot(m, "close");

  const toLearn = must(await db().from("trades").select("*").eq("status", "closed").eq("learned", false), "reading closed trades") as {
    id: string; symbol: string; entry_at: string; exit_at: string; pnl_pct: number; source_id: string; event_type: string;
  }[];
  for (const t of toLearn) {
    let spyPct: number | null = null;
    try {
      const [a, b] = await Promise.all([priceAt(c, "SPY", t.entry_at), priceAt(c, "SPY", t.exit_at)]);
      if (a && b) spyPct = Math.round(((b / a - 1) * 100) * 100) / 100;
    } catch (e) {
      ctx.note(`SPY price for ${t.id} unavailable (${(e as Error).message}).`);
    }
    if (spyPct === null) continue; // learn only from a measured outcome; retried tomorrow
    const excess = Math.round((Number(t.pnl_pct) - spyPct) * 100) / 100;
    const win = excess > 0;
    for (const [table, kind, keyCol, key, valCol] of [
      ["sources", "source", "id", t.source_id, "trust"],
      ["event_priors", "event_type", "event_type", t.event_type, "prior"],
    ] as const) {
      const row = must(await db().from(table).select("*").eq(keyCol, key).maybeSingle(), `reading ${table}`) as Record<string, number> | null;
      if (!row) continue;
      const u = betaUpdate(Number(row.alpha), Number(row.beta), win);
      must(await db().from(table).update({ alpha: u.alpha, beta: u.beta, [valCol]: u.mean, wins: row.wins + (win ? 1 : 0), losses: row.losses + (win ? 0 : 1) }).eq(keyCol, key), `updating ${table}`);
      must(await db().from("source_trust_history").insert({ kind, key, before: row[valCol], after: u.mean, trade_id: t.id, outcome: win ? "win" : "loss" }), "saving trust history");
    }
    must(await db().from("trades").update({ spy_return_pct: spyPct, excess_return_pct: excess, learned: true }).eq("id", t.id), "saving trade outcome");
    ctx.count("learned");
  }
  return `Day closed. Equity $${m.equity.toFixed(0)}. Learned from ${ctx.counts.learned ?? 0} closed trade(s).`;
}

// ---------- report (7:30 pm IST) ----------

async function report(ctx: JobContext): Promise<string> {
  const today = etParts(new Date()).date;
  // No end date: on 18 Dec Karthik asked for the evening report to continue after the pilot week.
  if (today < PILOT.firstDay) return "Outside the pilot window.";
  const r = await buildDailyReport();
  const sent = await sendToKarthik({ kind: "report", subject: r.subject, text: r.text, html: textToHtml(r.text) });
  ctx.count("emails_sent");
  return `Daily report sent (email ${sent.id}): ${r.subject}`;
}

async function finalReport(ctx: JobContext): Promise<string> {
  const r = await buildDailyReport();
  const subject = r.subject.replace(/^Anchorline pilot, [^:]+:/, "Anchorline pilot final report:");
  const sent = await sendToKarthik({ kind: "final", subject, text: r.text, html: textToHtml(r.text) });
  ctx.count("emails_sent");
  return `Final report sent (email ${sent.id}).`;
}

// ---------- inbox (every 10 min) ----------

async function inbox(ctx: JobContext): Promise<string> {
  const cfg = await configState();
  if (!cfg.go_live_at) return "Not live yet: inbox not read.";
  await processInbox(cfg.go_live_at, ctx);
  return `Inbox checked: ${ctx.counts.mail_karthik ?? 0} from Karthik, ${ctx.counts.mail_ignored ?? 0} other.`;
}

async function health(): Promise<string> {
  const { count } = await db().from("runs").select("id", { count: "exact", head: true });
  return `Healthy. ${count ?? 0} job runs recorded.`;
}

export const JOBS: Record<string, { lock: string; lease: number; fn: (ctx: JobContext) => Promise<string> }> = {
  preflight: { lock: "preflight", lease: 120, fn: preflight },
  preopen: { lock: TRADING_LOCK, lease: 290, fn: preopen },
  report: { lock: "report", lease: 200, fn: report },
  cycle: { lock: TRADING_LOCK, lease: 290, fn: cycle },
  exits: { lock: TRADING_LOCK, lease: 290, fn: exits },
  close_day: { lock: TRADING_LOCK, lease: 290, fn: closeDay },
  inbox: { lock: "inbox", lease: 290, fn: inbox },
  final_report: { lock: "report", lease: 200, fn: finalReport },
  health: { lock: "health", lease: 60, fn: health },
};

export async function runNamedJob(name: string): Promise<JobResult | null> {
  const j = JOBS[name];
  if (!j) return null;
  return runJob(name, j.lock, j.lease, j.fn);
}
