import Link from "next/link";
import { Brain } from "@/components/Brain";

const VIEWS = [
  ["Investment head", "Karthik", "Every trade with its news link, reason, fills and Alpaca order IDs; guardrails, sources, rules, email and cost.", "/karthik"],
  ["Client families", "14 families", "Each family's share of the portfolio, what it is worth today and why the money moved, in plain words.", "/family"],
  ["Owner", "Mr Anand", "One page: value, return against the S&P 500, trades completed, risk limits and running cost.", "/anand"],
] as const;

export default function Home() {
  return (
    <main>
      <section className="relative h-[100svh] min-h-[620px] overflow-hidden text-white">
        <div className="iridescent" aria-hidden="true" />
        <Brain />
        <nav className="absolute inset-x-0 top-0 z-10 mx-auto flex h-[66px] max-w-[1078px] items-center justify-between px-6 text-[12px]">
          <span className="text-[16px]">anchorline news pilot</span>
          <div className="flex gap-6 uppercase">
            {VIEWS.map(([t, , , href]) => <Link key={href} href={href}>{t}</Link>)}
          </div>
        </nav>
        <div className="relative z-10 flex h-full items-center justify-center px-6">
          <h1 className="display text-center">News,<br />traded.</h1>
        </div>
        <svg className="spin absolute bottom-8 left-8 z-10 h-[96px] w-[96px]" viewBox="0 0 100 100" aria-hidden="true">
          <defs><path id="c" d="M50,50 m-38,0 a38,38 0 1,1 76,0 a38,38 0 1,1 -76,0" /></defs>
          <text fill="#fff" fontSize="10.5" letterSpacing="2"><textPath href="#c">SCROLL DOWN · SCROLL DOWN · SCROLL DOWN ·</textPath></text>
        </svg>
      </section>

      <section className="mx-auto max-w-[1078px] px-6 py-[152px]">
        <p className="label">News pilot · Alpaca paper account</p>
        <h2 className="mt-7 max-w-[900px]">Every trade starts with a piece of news.</h2>
        <p className="mt-10 max-w-[560px] text-[18px] leading-[1.58] text-silver">
          The system reads company news and SEC filings, buys only when a specific event points up, and sells within three trading days. No margin, no short selling, at most 10% in any one stock, and at least 5% kept in cash.
        </p>
        <Link href="/karthik" className="pill mt-10">Open the dashboard</Link>
      </section>

      <section className="bg-black text-white">
        <div className="mx-auto max-w-[1078px] px-6 py-[152px]">
          {VIEWS.map(([t, who, d, href]) => (
            <Link key={href} href={href} className="grid gap-3 border-t border-white/30 py-12 md:grid-cols-[1fr_2fr]">
              <span className="text-[12px] uppercase text-white/60">{who}</span>
              <span>
                <span className="block text-[45px] font-light leading-[1.15]">{t}</span>
                <span className="mt-3 block max-w-[560px] text-[16px] text-white/70">{d}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <footer className="mx-auto grid max-w-[1078px] gap-8 px-6 py-16 text-[11px] leading-[1.36] text-slate md:grid-cols-3">
        <p>Anchorline Capital<br />News pilot, MESA Term 2</p>
        <p>Practice money on an Alpaca paper account.<br />No real money is invested.</p>
        <p>Paper trading only · No margin · No short selling</p>
      </footer>
    </main>
  );
}
