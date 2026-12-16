import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto max-w-[1280px] px-6 pb-32">
      <nav className="flex items-center justify-between py-6">
        <span className="flex items-center gap-2 text-[14px] font-semibold tracking-[0.025em]">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 15 14H1z" fill="#8052ff" /></svg>
          ANCHORLINE
        </span>
        <Link href="/karthik" className="text-[14px] font-semibold uppercase tracking-[0.025em] !text-slate hover:!text-ink">Investment head</Link>
      </nav>
      <section className="grid gap-12 pt-24 md:grid-cols-2">
        <h1 className="display">Every trade starts with a piece of news.</h1>
        <div className="self-end">
          <p className="label">News pilot · Alpaca paper account</p>
          <p className="mt-4 max-w-[480px] text-[18px] font-extralight leading-[1.5]">
            The system reads company news and SEC filings, buys only when a specific event points up, and sells within three trading days. No margin, no short selling, at most 10% in any one stock, and at least 5% kept in cash.
          </p>
          <Link href="/karthik" className="pill mt-8 !text-white">Open the dashboard</Link>
        </div>
      </section>
      <section className="mt-32 grid gap-12 md:grid-cols-3">
        {[
          ["Investment head", "Every trade with its news link, reason, fills and Alpaca order IDs; guardrails, sources, rules and email.", "/karthik"],
          ["Family", "One family's share of the portfolio. Opens Thursday 17 December.", null],
          ["Owner", "Mr Anand's one-page summary. Opens Thursday 17 December.", null],
        ].map(([t, d, href]) => (
          <div key={t}>
            <p className="label !text-iris">{href ? "Live" : "Thursday"}</p>
            <h3 className="mt-3">{href ? <Link href={href} className="!text-ink hover:underline">{t}</Link> : t}</h3>
            <p className="mt-2 text-[15px] font-extralight text-silver">{d}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
