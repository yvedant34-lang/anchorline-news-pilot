import Link from "next/link";
import { Brain } from "@/components/Brain";

const VIEWS = [
  ["Investment head", "Karthik", "Every trade with its news link, reason, fills and Alpaca order IDs; guardrails, sources, rules, email and cost.", "/karthik"],
  ["Client families", "14 families", "Each family's share of the portfolio, what it is worth today and why the money moved, in plain words.", "/family"],
  ["Owner", "Mr Anand", "One page: value, return against the S&P 500, trades completed, risk limits and running cost.", "/anand"],
] as const;

export default function Home() {
  return (
    <main className="mx-auto max-w-[1280px] px-6 pb-32">
      <nav className="flex items-center justify-between py-6">
        <span className="flex items-center gap-2 text-[14px] font-semibold tracking-[0.025em]">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 15 14H1z" fill="#8052ff" /></svg>
          ANCHORLINE
        </span>
        <div className="flex gap-6 text-[14px] font-semibold uppercase tracking-[0.025em]">
          {VIEWS.map(([t, , , href]) => <Link key={href} href={href} className="!text-slate hover:!text-ink">{t}</Link>)}
        </div>
      </nav>
      <section className="grid items-center gap-6 pt-12 md:grid-cols-2">
        <div>
          <h1 className="display">Every trade starts with a piece of news.</h1>
          <p className="label mt-10">News pilot · Alpaca paper account</p>
          <p className="mt-4 max-w-[480px] text-[18px] font-extralight leading-[1.5]">
            The system reads company news and SEC filings, buys only when a specific event points up, and sells within three trading days. No margin, no short selling, at most 10% in any one stock, and at least 5% kept in cash.
          </p>
          <Link href="/karthik" className="pill mt-8 !text-white">Open the dashboard</Link>
        </div>
        <Brain />
      </section>
      <section className="mt-32 grid gap-12 md:grid-cols-3">
        {VIEWS.map(([t, who, d, href]) => (
          <div key={href}>
            <p className="label">{who}</p>
            <h3 className="mt-3"><Link href={href} className="!text-ink hover:underline">{t} →</Link></h3>
            <p className="mt-2 text-[15px] font-extralight text-silver">{d}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
