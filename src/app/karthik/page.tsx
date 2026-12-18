import { AutoRefresh } from "@/components/AutoRefresh";
import { chartData, loadDashboard } from "@/lib/dashboard";
import { PerfChart } from "@/components/PerfChart";
import { ViewNav } from "@/components/ViewNav";
import { LimitRadar, type Axis } from "@/components/LimitRadar";
import { MAIL, RULE_BOUNDS, env as appEnv } from "@/config";

export const dynamic = "force-dynamic";

const JOB_EVERY_MIN: Record<string, number> = { cycle: 5, inbox: 10 };

function Signed({ v, suffix = "%", digits = 2 }: { v: number | null | undefined; suffix?: string; digits?: number }) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return <span className="text-slate">n/a</span>;
  const n = Number(v);
  const up = n >= 0;
  return (
    <span className={`num ${up ? "text-gain" : "text-loss"}`}>
      {up ? "↑ +" : "↓ −"}
      {Math.abs(n).toFixed(digits)}
      {suffix}
    </span>
  );
}

const usd = (n: number | null | undefined) => (n === null || n === undefined ? "n/a" : `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
const ist = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) + " IST" : "n/a";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-[120px]">
      <h2>{title}</h2>
      <div className="mt-8 card">{children}</div>
    </section>
  );
}

function Bar({ label, value, limit, unit = "%" }: { label: string; value: number; limit: number; unit?: string }) {
  const pct = Math.max(0, Math.min(100, (value / (limit * 1.25)) * 100));
  const limitPos = (1 / 1.25) * 100;
  const near = value >= limit * 0.8;
  return (
    <div className="mb-3">
      <div className="flex justify-between text-[13px]">
        <span>{label}</span>
        <span className="num text-slate">
          {value.toFixed(1)}
          {unit} of {limit}
          {unit} limit
        </span>
      </div>
      <div className="relative mt-1 h-2 rounded bg-mist">
        <div className={`h-2 rounded ${value >= limit ? "bg-loss" : near ? "bg-iris" : "bg-teal"}`} style={{ width: `${pct}%` }} />
        <div className="absolute top-[-3px] h-[14px] w-[2px] bg-ink" style={{ left: `${limitPos}%` }} title="limit" />
      </div>
    </div>
  );
}

export default async function KarthikPage() {
  const d = await loadDashboard();
  const r = d.rules.rules;
  const equity = d.latest ? Number(d.latest.equity) : d.startEquity;
  const cash = d.latest ? Number(d.latest.cash) : d.startEquity;
  const ret = (equity / d.startEquity - 1) * 100;
  const today = d.latest?.last_equity ? (equity / Number(d.latest.last_equity) - 1) * 100 : null;
  const open = d.trades.filter((t) => t.status === "open");
  const closed = d.trades.filter((t) => t.status === "closed");
  const todayKey = new Date().toISOString().slice(0, 10);
  const costToday = d.costByDay.find((c) => c.day === todayKey)?.cost ?? 0;
  const lastCycle = d.lastRun.get("cycle");
  const late = (job: string) => {
    const run = d.lastRun.get(job);
    const every = JOB_EVERY_MIN[job];
    if (!run || !every) return false;
    return Date.now() - Date.parse(run.started_at) > (every * 2 + 1) * 60_000;
  };
  const largest = open.reduce((m, t) => Math.max(m, ((Number(t.qty) * Number(t.entry_price ?? 0)) / equity) * 100), 0);
  const sectors = new Map<string, number>();
  for (const t of open) sectors.set(t.sector ?? "Unclassified", (sectors.get(t.sector ?? "Unclassified") ?? 0) + Number(t.qty) * Number(t.entry_price ?? 0));
  const topSector = [...sectors.entries()].sort((a, b) => b[1] - a[1])[0];
  const drawdown = Math.max(0, -ret);

  return (
    <main className="mx-auto max-w-[1440px] px-10 pb-24">
      <AutoRefresh />
      <ViewNav active="/karthik" />
      <header className="z-10 md:sticky md:top-0 -mx-10 border-b border-mist bg-porcelain/90 px-10 py-6 backdrop-blur-md">
        <div className="flex flex-wrap items-end gap-x-10 gap-y-2">
          <div>
            <div className="text-[13px] text-slate">Portfolio value</div>
            <div className="stat">{usd(equity)}</div>
          </div>
          <div className="text-[15px]">
            <div className="text-[13px] text-slate">Since start</div>
            <Signed v={ret} /> <span className="text-slate">S&amp;P 500</span> <Signed v={d.spyPct} />
          </div>
          <div className="text-[15px]">
            <div className="text-[13px] text-slate">Today</div>
            <Signed v={today} />
          </div>
          <div className="text-[15px]">
            <div className="text-[13px] text-slate">Completed trades</div>
            <span className="num">{closed.length} of {d.needed}</span>
          </div>
          <div className="text-[15px]">
            <div className="text-[13px] text-slate">Cash</div>
            <span className="num">{((cash / equity) * 100).toFixed(1)}%</span>
          </div>
          <div className="text-[15px]">
            <div className="text-[13px] text-slate">Cost today</div>
            <span className="num">${costToday.toFixed(4)}</span>
          </div>
          <div className="text-[15px]">
            <div className="text-[13px] text-slate">System</div>
            <span className={late("cycle") ? "text-loss" : ""}>
              <span className={`mr-1 inline-block h-2 w-2 rounded-full ${late("cycle") || late("inbox") ? "bg-loss" : "bg-gain"}`} />
              {lastCycle ? `Last cycle ${ist(lastCycle.started_at)}` : "No cycle yet"}
            </span>
          </div>
        </div>
        {d.cfg.kill_switch && <p className="mt-2 text-[15px] text-loss">Kill switch is on: all positions were closed and trading has stopped.</p>}
        {d.cfg.pace_note && d.cfg.pace_stage > 0 && <p className="mt-2 text-[13px] text-slate">{d.cfg.pace_note}</p>}
      </header>

      <Section title="Performance">
        <PerfChart {...chartData(d)} />
      </Section>

      <Section title="Limit radar">
        <LimitRadar
          to={appEnv.mailAddress}
          axes={([
            ["max_position_pct", "Per stock", "%", 0.5, "Set the largest single position"],
            ["cash_reserve_pct", "Cash floor", "%", 0.5, "Set the cash kept in reserve"],
            ["sector_cap_pct", "Per sector", "%", 5, "Set the largest sector"],
            ["stop_loss_pct", "Stop loss", "%", 0.5, "Set the stop loss"],
            ["take_profit_pct", "Target", "%", 0.5, "Set the profit target"],
            ["max_hold_days", "Hold days", "d", 1, "Set the longest hold in trading days"],
            ["min_score", "Score bar", "", 1, "Set the minimum news score"],
          ] as const).map(([k, label, unit, step, phrase]): Axis => {
            const [lo, hi] = RULE_BOUNDS[k] ?? [0, 100];
            return { key: k, label, unit, step, phrase, lo, hi: k === "cash_reserve_pct" ? 30 : hi, value: Number(r[k]) };
          })}
        />
      </Section>

      <Section title="Guardrails">
        <Bar label="Largest position" value={largest} limit={r.max_position_pct} />
        <Bar label="Cash kept in reserve (needs at least)" value={Math.max(0, r.cash_reserve_pct * 2 - (cash / equity) * 100)} limit={r.cash_reserve_pct * 2} />
        <Bar label={`Largest sector${topSector ? ` (${topSector[0]})` : ""}`} value={topSector ? (topSector[1] / equity) * 100 : 0} limit={r.sector_cap_pct} />
        <Bar label="Today's loss against the pause line" value={Math.max(0, -(today ?? 0))} limit={r.daily_pause_pct} />
        <Bar label="Drop from $100,000 against the kill line" value={drawdown} limit={r.kill_switch_pct} />
        <p className="text-[13px] text-slate">Cash is {((cash / equity) * 100).toFixed(1)}% of the portfolio; at least {r.cash_reserve_pct}% is always kept. No margin, no short selling.</p>
      </Section>

      <Section title="Open positions">
        {open.length === 0 ? (
          <p className="text-[15px] text-slate">Positions appear here once a buy order fills. Entries go out from {r.entry_not_before_et} ET (8:15 pm IST).</p>
        ) : (
          <table className="w-full text-[15px]">
            <thead className="text-left text-[13px] text-slate">
              <tr><th>Stock</th><th>Trade</th><th>Bought</th><th>Stop</th><th>Target</th><th>Why we bought</th></tr>
            </thead>
            <tbody>
              {open.map((t) => (
                <tr key={t.id} className="border-t border-mist align-top">
                  <td className="py-2 font-medium">{t.symbol}</td>
                  <td className="num">{t.id}</td>
                  <td className="num">{t.qty} at {usd(t.entry_price)}</td>
                  <td className="num">{usd(t.stop_price)}{t.trail_active ? " (trailing)" : ""}</td>
                  <td className="num">{usd(t.target_price)}</td>
                  <td className="max-w-[480px]">{t.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Trades">
        {d.trades.length === 0 ? (
          <p className="text-[15px] text-slate">Trades appear here after the first buy order is sent. News is checked every 5 minutes while the US market is open.</p>
        ) : (
          d.trades.map((t) => (
            <details key={t.id} className="border-t border-mist py-2 first:border-t-0">
              <summary className="cursor-pointer text-[15px]">
                <span className="num mr-3 text-slate">{t.id}</span>
                <span className="mr-3 font-medium">{t.symbol}</span>
                <span className="mr-3">{t.status === "closed" ? `Sold (${t.exit_reason})` : t.status === "open" ? "Held" : t.status === "pending" ? "Buy order waiting" : "Not filled"}</span>
                {t.status === "closed" && <Signed v={t.pnl_pct} />}
              </summary>
              <div className="mt-2 grid gap-1 pl-4 text-[15px]">
                <p><span className="text-slate">News: </span><a className="text-teal underline" href={t.news_url} target="_blank" rel="noreferrer">{t.headline ?? t.news_url}</a></p>
                <p><span className="text-slate">Why we bought: </span>{t.reason}</p>
                {t.evidence_quote && <p><span className="text-slate">From the source: </span>&ldquo;{t.evidence_quote}&rdquo;</p>}
                <p className="num"><span className="text-slate">Event, confidence, score: </span>{String(t.event_type).replace(/_/g, " ")}, {t.confidence}, {Number(t.score).toFixed(1)}</p>
                <p className="num"><span className="text-slate">Bought: </span>{t.qty} at {usd(t.entry_price)} on {ist(t.entry_at)} (Alpaca order ANC-{t.id}-entry)</p>
                {t.status === "closed" && (
                  <p className="num"><span className="text-slate">Sold: </span>{usd(t.exit_price)} on {ist(t.exit_at)}; P&amp;L {usd(t.pnl_usd)} (<Signed v={t.pnl_pct} />); S&amp;P 500 over the same time <Signed v={t.spy_return_pct} />; difference <Signed v={t.excess_return_pct} /></p>
                )}
                {(t.news_links ?? []).length > 1 && (
                  <p><span className="text-slate">Same event elsewhere: </span>{(t.news_links as { url: string; source_id: string }[]).map((l) => <a key={l.url} className="mr-3 text-teal underline" href={l.url} target="_blank" rel="noreferrer">{l.source_id}</a>)}</p>
                )}
              </div>
            </details>
          ))
        )}
      </Section>

      <Section title="Decisions not taken">
        {d.candidates.filter((c) => c.decision !== "entered").length === 0 ? (
          <p className="text-[15px] text-slate">Every news item the system considers and does not buy is listed here with the reason.</p>
        ) : (
          <table className="w-full text-[15px]">
            <thead className="text-left text-[13px] text-slate"><tr><th>When</th><th>Stock</th><th>Score</th><th>Decision</th><th>Reason</th><th>News</th></tr></thead>
            <tbody>
              {d.candidates.filter((c) => c.decision !== "entered").map((c) => (
                <tr key={c.id} className="border-t border-mist align-top">
                  <td className="py-1 text-[13px] text-slate">{ist(c.created_at)}</td>
                  <td className="font-medium">{c.symbol}</td>
                  <td className="num">{c.score === null ? "–" : Number(c.score).toFixed(0)}</td>
                  <td>{c.decision === "planned" ? "Planned" : c.decision === "would_buy" ? "Would buy (dry run)" : c.decision === "exit_review" ? "Exit review" : "Rejected"}</td>
                  <td className="max-w-[420px]">{c.rejection_reason ?? ""}</td>
                  <td><a className="text-teal underline" href={c.news_url} target="_blank" rel="noreferrer">link</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Sources we trust">
        <table className="w-full text-[15px]">
          <thead className="text-left text-[13px] text-slate"><tr><th>Source</th><th>Trust now</th><th>Started at</th><th>Wins</th><th>Losses</th></tr></thead>
          <tbody>
            {d.sources.map((s) => (
              <tr key={s.id} className="border-t border-mist"><td className="py-1">{s.name}{s.enabled ? "" : " (added Wednesday)"}</td><td className="num">{Number(s.trust).toFixed(2)}</td><td className="num">{Number(s.starting_trust).toFixed(2)}</td><td className="num">{s.wins}</td><td className="num">{s.losses}</td></tr>
            ))}
          </tbody>
        </table>
        <h3 className="mt-4 text-[17px] font-medium">Event types</h3>
        <table className="w-full text-[15px]">
          <tbody>
            {d.priors.map((p) => (
              <tr key={p.event_type} className="border-t border-mist"><td className="py-1">{String(p.event_type).replace(/_/g, " ")}</td><td className="num">{Number(p.prior).toFixed(2)}</td><td className="num">{p.wins} won, {p.losses} lost</td></tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Rules">
        <p className="text-[15px]">Rules v{d.rules.version} in force since {ist(d.rules.effectiveFrom)}: new positions {r.target_position_pct}% (cap {r.max_position_pct}%), stop {r.stop_loss_pct}%, target {r.take_profit_pct}%, hold up to {r.max_hold_days} trading days, cash reserve {r.cash_reserve_pct}%, sector cap {r.sector_cap_pct}%, up to {r.max_positions} positions, minimum score {r.min_score}{r.excluded_sectors.length ? `, excluded sectors ${r.excluded_sectors.join(", ")}` : ""}{r.excluded_symbols.length ? `, excluded stocks ${r.excluded_symbols.join(", ")}` : ""}{r.trading_paused ? ", new buying paused" : ""}.</p>
        <ul className="mt-3 text-[15px]">
          {d.rulesHist.map((v) => (
            <li key={v.version} className="border-t border-mist py-1">v{v.version}, {new Date(v.effective_from) > new Date() ? "scheduled for " : ""}{ist(v.effective_from)}: {v.summary}{v.quote ? <> (from Karthik&rsquo;s email: &ldquo;{v.quote}&rdquo;)</> : null}</li>
          ))}
        </ul>
      </Section>

      <Section title="Email">
        <p className="mb-6 text-[14px]">The pilot sends from <span className="text-white">{appEnv.mailAddress}</span> and acts only on mail from <span className="text-white">{MAIL.karthik}</span> that passes DKIM or SPF. It never emails anyone else.</p>
        <h3 className="text-[17px] font-medium">Received</h3>
        {d.emailsIn.length === 0 ? <p className="text-[15px] text-slate">Emails received after go-live appear here with what the system did.</p> : (
          <table className="w-full text-[15px]">
            <tbody>
              {d.emailsIn.map((e) => (
                <tr key={e.id} className="border-t border-mist align-top"><td className="py-1 text-[13px] text-slate">{ist(e.received_at)}</td><td>{e.from_address}</td><td>{e.subject}</td><td>{e.verified ? "verified" : "not verified"}</td><td>{e.classification}</td><td className="max-w-[360px]">{e.action_taken}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        <h3 className="mt-4 text-[17px] font-medium">Sent</h3>
        <ul className="text-[15px]">
          {d.emailsOut.map((e) => <li key={e.id} className="border-t border-mist py-1"><span className="text-[13px] text-slate">{ist(e.sent_at)}</span> {e.subject} <span className="text-slate">to {e.to_address} ({e.kind}, {e.status})</span></li>)}
        </ul>
      </Section>

      <Section title="Cost and runs">
        <table className="w-full text-[15px]">
          <thead className="text-left text-[13px] text-slate"><tr><th>Day (UTC)</th><th>Gemini calls</th><th>Tokens</th><th>Cost at list price</th><th>Hosting and database</th></tr></thead>
          <tbody>
            {d.costByDay.map((c) => <tr key={c.day} className="border-t border-mist"><td className="py-1">{c.day}</td><td className="num">{c.calls}</td><td className="num">{c.tokens.toLocaleString("en-US")}</td><td className="num">${c.cost.toFixed(4)}</td><td className="num">$0</td></tr>)}
          </tbody>
        </table>
        <p className="mt-2 text-[13px] text-slate">Calls by purpose: {d.byPurpose.map(([p, n]) => `${p} ${n}`).join(", ") || "none yet"}. The Gemini free tier charges nothing; the figure shows what the same tokens would cost on the paid tier.</p>
        <h3 className="mt-4 text-[17px] font-medium">Last run of each job</h3>
        <table className="w-full text-[15px]">
          <tbody>
            {[...d.lastRun.values()].map((r) => (
              <tr key={r.job} className="border-t border-mist align-top"><td className="py-1 font-medium">{r.job}</td><td className="text-[13px] text-slate">{ist(r.started_at)}</td><td className={r.status === "error" || late(r.job) ? "text-loss" : ""}>{late(r.job) ? "late" : r.status}</td><td className="max-w-[560px]">{r.message}</td></tr>
            ))}
          </tbody>
        </table>
      </Section>
    </main>
  );
}
