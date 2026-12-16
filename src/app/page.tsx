import Link from "next/link";
import { Sphere } from "@/components/Sphere";
import { ViewNav } from "@/components/ViewNav";
import { loadDashboard } from "@/lib/dashboard";

export const dynamic = "force-dynamic";

const VIEWS = [
  ["Investment head", "Karthik", "Every trade with its news link, reason, fills and order IDs. Guardrails, the limit radar, sources, rules, email and cost.", "/karthik"],
  ["Client families", "Fourteen families", "Each family's share of the pilot, what it is worth today and why it moved, in plain words.", "/family"],
  ["Owner", "Mr Anand", "Value, return against the S&P 500, trades completed, risk in force and running cost on one page.", "/anand"],
] as const;

export default async function Home() {
  const d = await loadDashboard();
  const equity = d.latest ? Number(d.latest.equity) : d.startEquity;
  const cash = d.latest ? Number(d.latest.cash) : d.startEquity;
  const closed = d.trades.filter((t) => t.status === "closed").length;
  const stats: [string, string][] = [
    [`$${equity.toLocaleString("en-US", { maximumFractionDigits: 0 })}`, "Portfolio value"],
    [`${closed} / ${d.needed}`, "Completed trades"],
    [`${((cash / equity) * 100).toFixed(1)}%`, "Held in cash"],
  ];
  return (
    <main>
      <section className="relative h-[100svh] min-h-[680px] overflow-hidden">
        <Sphere className="absolute inset-0 h-full w-full opacity-90" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_30%,#012624_78%)]" aria-hidden="true" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-10"><ViewNav /></div>
        <div className="relative z-10 mx-auto flex h-[calc(100%-80px)] max-w-[640px] flex-col items-center justify-center px-6 text-center">
          <p className="label !text-silver">Anchorline · News pilot</p>
          <h1 className="hero mt-6">Every trade starts with a piece of news.</h1>
          <p className="mt-6 max-w-[520px]">The system reads company news and SEC filings, buys only when a specific event points up, and sells within three trading days. Cash only, never more than 10% in one stock.</p>
          <Link href="/karthik" className="cta mt-10">Open the dashboard</Link>
        </div>
      </section>

      <section className="mx-auto grid max-w-[1440px] gap-12 px-10 py-[120px] md:grid-cols-3">
        {stats.map(([v, k]) => (
          <div key={k}>
            <p className="stat">{v}</p>
            <p className="mt-4 text-[13px] uppercase tracking-[0.055em] text-silver">{k}</p>
          </div>
        ))}
      </section>

      <section className="mx-auto grid max-w-[1440px] gap-16 px-10 pb-[140px] md:grid-cols-[1.1fr_1fr]">
        <div>
          <p className="label">Explore</p>
          <h2 className="mt-5">Three views of one portfolio.</h2>
          <div className="mt-12 space-y-4">
            {VIEWS.map(([t, who, d, href]) => (
              <Link key={href} href={href} className="card block !text-inherit">
                <div className="flex items-start justify-between gap-6">
                  <div>
                    <p className="label">{who}</p>
                    <h3 className="mt-3 !text-[36px] !leading-none">{t}</h3>
                  </div>
                  <span className="arrow" aria-hidden="true">↗</span>
                </div>
                <p className="mt-5 max-w-[480px]">{d}</p>
              </Link>
            ))}
          </div>
        </div>
        <svg viewBox="0 0 400 520" className="hidden w-full self-center md:block" aria-hidden="true">
          {[[200, 80, 200, 200], [200, 200, 90, 300], [200, 200, 310, 300], [90, 300, 140, 440], [310, 300, 260, 440], [140, 440, 260, 440], [90, 300, 310, 300]].map(([a, b, c, e], i) => <line key={i} x1={a} y1={b} x2={c} y2={e} stroke="#bbc7c6" strokeOpacity="0.35" strokeWidth="1" />)}
          {[[200, 80, 22], [200, 200, 40], [90, 300, 16], [310, 300, 28], [140, 440, 12], [260, 440, 20]].map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill={i === 1 ? "#fde9ff" : "none"} stroke="#ffffff" strokeOpacity="0.8" strokeWidth="1" />)}
        </svg>
      </section>

      <footer className="bg-deep">
        <div className="mx-auto grid max-w-[1440px] gap-10 px-10 py-[120px] text-[14px] md:grid-cols-3">
          <div><p className="label">Anchorline Capital</p><p className="mt-3">News pilot · MESA Term 2</p></div>
          <div><p className="label">Account</p><p className="mt-3">Alpaca paper trading. No real money is invested.</p></div>
          <div><p className="label">Rules</p><p className="mt-3">No margin · No short selling · Sold within three trading days</p></div>
        </div>
      </footer>
    </main>
  );
}
