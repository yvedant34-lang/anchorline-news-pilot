import { AutoRefresh } from "@/components/AutoRefresh";
import { ViewNav } from "@/components/ViewNav";
import { chartData, loadDashboard } from "@/lib/dashboard";
import { PerfChart } from "@/components/PerfChart";

export const dynamic = "force-dynamic";

const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const signed = (n: number | null) => (n === null ? "n/a" : `${n >= 0 ? "↑ +" : "↓ −"}${Math.abs(n).toFixed(2)}%`);

export default async function AnandPage() {
  const d = await loadDashboard();
  const equity = d.latest ? Number(d.latest.equity) : d.startEquity;
  const cash = d.latest ? Number(d.latest.cash) : d.startEquity;
  const ret = (equity / d.startEquity - 1) * 100;
  const closed = d.trades.filter((t) => t.status === "closed");
  const wins = closed.filter((t) => Number(t.pnl_usd) > 0).length;
  const best = [...closed].sort((a, b) => Number(b.pnl_pct) - Number(a.pnl_pct))[0];
  const worst = [...closed].sort((a, b) => Number(a.pnl_pct) - Number(b.pnl_pct))[0];
  const cost = d.costByDay.reduce((a, c) => a + c.cost, 0);
  const r = d.rules.rules;
  const beat = d.spyPct === null ? null : ret - d.spyPct;

  const tiles: [string, string, string, string?][] = [
    ["Portfolio", usd(equity), `started at ${usd(d.startEquity)}`],
    ["Return", signed(ret), `S&P 500 ${signed(d.spyPct)}`, ret >= 0 ? "text-gain" : "text-loss"],
    ["Against the S&P 500", beat === null ? "n/a" : signed(beat), beat === null ? "needs market data" : beat >= 0 ? "ahead of the index" : "behind the index", beat === null ? "" : beat >= 0 ? "text-gain" : "text-loss"],
    ["Completed trades", `${closed.length} of ${d.needed}`, `${wins} won, ${closed.length - wins} lost`],
    ["Cash", `${((cash / equity) * 100).toFixed(1)}%`, `never below ${r.cash_reserve_pct}%`],
    ["Running cost", `$${cost.toFixed(2)}`, "Gemini at list price; hosting $0"],
  ];

  return (
    <main className="mx-auto max-w-[1440px] px-10 pb-32">
      <AutoRefresh />
      <ViewNav active="/anand" />
      <section className="pt-12">
        <p className="label">For Mr Anand</p>
        <h1 className="whisper mt-4">The pilot on one page.</h1>
        <div className="mt-16 grid gap-x-12 gap-y-14 md:grid-cols-3">
          {tiles.map(([k, v, s, cls]) => (
            <div key={k}><p className="label">{k}</p><p className={`stat mt-2 ${cls ?? ""}`}>{v}</p><p className="text-[15px] text-silver">{s}</p></div>
          ))}
        </div>
        <div className="card mt-[120px]"><PerfChart {...chartData(d)} /></div>
        <h2 className="mt-24">Risk limits in force</h2>
        <p className="mt-6 max-w-[760px] text-[18px] text-silver">
          Paper account only, no margin, no short selling. At most {r.max_position_pct}% in one stock, {r.sector_cap_pct}% in one sector, at least {r.cash_reserve_pct}% cash. Each trade has a {r.stop_loss_pct}% stop and a {r.take_profit_pct}% target and is sold within {r.max_hold_days} trading days. New buying pauses after a {r.daily_pause_pct}% loss in a day; everything is sold if the portfolio falls {r.kill_switch_pct}% below $100,000.{d.cfg.kill_switch ? " The kill switch has fired." : ""}
        </p>
        {(best || worst) && (
          <>
            <h2 className="mt-24">Best and worst</h2>
            <div className="mt-6 grid gap-12 md:grid-cols-2">
              {[["Best", best], ["Worst", worst]].map(([k, t]) => t && (
                <div key={k as string}><p className="label">{k as string}</p><p className="mt-2 text-[24px]">{(t as Record<string, any>).symbol} <span className={Number((t as Record<string, any>).pnl_pct) >= 0 ? "text-gain" : "text-loss"}>{signed(Number((t as Record<string, any>).pnl_pct))}</span></p><p className="text-[15px] text-silver">{(t as Record<string, any>).reason}</p></div>
              ))}
            </div>
          </>
        )}
        <p className="mt-16 text-[14px] text-slate">Practice money on an Alpaca paper account. Updates every 30 seconds.</p>
      </section>
    </main>
  );
}
