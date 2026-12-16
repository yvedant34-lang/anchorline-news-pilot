// Read-only data for the dashboard views. Runs on the server; the service key never reaches the browser.
import "server-only";
import { HARD_LIMITS, MAIL, PILOT } from "@/config";
import { activeRules, configState, db, must } from "@/lib/db";

export async function loadDashboard() {
  const [rulesNow, cfg, trades, candidates, runs, emailsIn, emailsOut, rulesHist, sources, priors, trustHist, equity, ai] = await Promise.all([
    activeRules(),
    configState(),
    db().from("trades").select("*").not("status", "in", "(cancelled)").order("created_at", { ascending: false }),
    db().from("candidates").select("id, symbol, event_type, score, confidence, decision, rejection_reason, headline, news_url, source_id, created_at, moved_pct").order("created_at", { ascending: false }).limit(80),
    db().from("runs").select("job, started_at, finished_at, status, message").order("started_at", { ascending: false }).limit(200),
    db().from("emails_in").select("id, received_at, from_address, subject, verified, verification, classification, pilot_related, action_taken, rules_version").order("received_at", { ascending: false }).limit(100),
    db().from("emails_out").select("id, sent_at, kind, to_address, subject, status").order("sent_at", { ascending: false }).limit(100),
    db().from("rules_versions").select("version, effective_from, source, quote, summary").order("version", { ascending: false }),
    db().from("sources").select("*").order("trust", { ascending: false }),
    db().from("event_priors").select("*").order("prior", { ascending: false }),
    db().from("source_trust_history").select("*").order("created_at"),
    db().from("equity_snapshots").select("taken_at, kind, equity, cash, last_equity, spy_price").order("taken_at"),
    db().from("ai_calls").select("created_at, purpose, model, cost_usd, tokens_in, tokens_out, ok"),
  ]);

  const eq = must(equity, "reading equity") as { taken_at: string; equity: number; cash: number; last_equity: number; spy_price: number | null }[];
  const latest = eq.at(-1) ?? null;
  const firstWithSpy = eq.find((e) => e.spy_price);
  const latestSpy = [...eq].reverse().find((e) => e.spy_price);
  const spyPct = firstWithSpy && latestSpy ? (Number(latestSpy.spy_price) / Number(firstWithSpy.spy_price) - 1) * 100 : null;

  const aiRows = must(ai, "reading AI calls") as { created_at: string; purpose: string; model: string; cost_usd: number; tokens_in: number; tokens_out: number; ok: boolean }[];
  const costByDay = new Map<string, { cost: number; calls: number; tokens: number }>();
  for (const r of aiRows) {
    const d = r.created_at.slice(0, 10);
    const v = costByDay.get(d) ?? { cost: 0, calls: 0, tokens: 0 };
    v.cost += Number(r.cost_usd); v.calls += 1; v.tokens += r.tokens_in + r.tokens_out;
    costByDay.set(d, v);
  }
  const byPurpose = new Map<string, number>();
  for (const r of aiRows) byPurpose.set(r.purpose, (byPurpose.get(r.purpose) ?? 0) + 1);

  const runRows = must(runs, "reading runs") as { job: string; started_at: string; finished_at: string | null; status: string; message: string | null }[];
  const lastRun = new Map<string, (typeof runRows)[number]>();
  for (const r of runRows) if (!lastRun.has(r.job)) lastRun.set(r.job, r);

  // Other senders' mail is shown without address or subject: it is a personal inbox.
  const inbound = (must(emailsIn, "reading inbound mail") as Record<string, unknown>[]).map((e) =>
    e.from_address === MAIL.karthik || e.pilot_related ? e : { ...e, from_address: "another sender (hidden)", subject: "(personal mail, not read)" },
  );

  return {
    rules: rulesNow,
    cfg,
    startEquity: HARD_LIMITS.startingEquity,
    needed: PILOT.completedTradesNeeded,
    trades: must(trades, "reading trades") as Record<string, any>[],
    candidates: must(candidates, "reading candidates") as Record<string, any>[],
    runs: runRows,
    lastRun,
    emailsIn: inbound as Record<string, any>[],
    emailsOut: must(emailsOut, "reading sent mail") as Record<string, any>[],
    rulesHist: must(rulesHist, "reading rules history") as Record<string, any>[],
    sources: must(sources, "reading sources") as Record<string, any>[],
    priors: must(priors, "reading priors") as Record<string, any>[],
    trustHist: must(trustHist, "reading trust history") as Record<string, any>[],
    equity: eq,
    latest,
    spyPct,
    costByDay: [...costByDay.entries()].map(([day, v]) => ({ day, ...v })),
    byPurpose: [...byPurpose.entries()],
  };
}

export async function loadFamilies() {
  return must(await db().from("families").select("id, name, share_pct, contact_first_name").order("share_pct", { ascending: false }), "reading families") as { id: number; name: string; share_pct: number; contact_first_name: string }[];
}

/** Chart series: % change since the first snapshot for the portfolio and SPY, plus trade marks. */
export function chartData(d: Awaited<ReturnType<typeof loadDashboard>>) {
  const first = d.equity[0];
  const spy0 = d.equity.find((e) => e.spy_price)?.spy_price;
  const points = d.equity.map((e) => ({
    t: Date.parse(e.taken_at),
    pf: first ? (Number(e.equity) / d.startEquity - 1) * 100 : 0,
    spy: e.spy_price && spy0 ? (Number(e.spy_price) / Number(spy0) - 1) * 100 : null,
  }));
  const marks = d.trades.flatMap((t) => [
    ...(t.entry_at ? [{ t: Date.parse(t.entry_at), symbol: t.symbol, kind: "entry" as const }] : []),
    ...(t.exit_at ? [{ t: Date.parse(t.exit_at), symbol: t.symbol, kind: "exit" as const }] : []),
  ]);
  return { points, marks };
}
