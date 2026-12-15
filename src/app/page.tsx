import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto max-w-[960px] px-6 py-16">
      <h1 className="text-[28px] font-semibold">Anchorline news pilot</h1>
      <p className="mt-2 max-w-[640px] text-[17px] text-slate">A paper-trading pilot on Alpaca. Every position is opened because of a specific news item and sold within three trading days.</p>
      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        <Link href="/karthik" className="rounded-lg border border-mist bg-white p-5 hover:border-teal">
          <div className="text-[17px] font-medium">Investment head</div>
          <div className="mt-1 text-[15px] text-slate">Every trade, its reason and news, guardrails, sources, rules, email and running cost.</div>
        </Link>
        <div className="rounded-lg border border-mist bg-white p-5">
          <div className="text-[17px] font-medium">Family</div>
          <div className="mt-1 text-[15px] text-slate">One family&rsquo;s share of the portfolio. Opens Thursday 17 December.</div>
        </div>
        <div className="rounded-lg border border-mist bg-white p-5">
          <div className="text-[17px] font-medium">Owner</div>
          <div className="mt-1 text-[15px] text-slate">Mr Anand&rsquo;s summary. Opens Thursday 17 December.</div>
        </div>
      </div>
    </main>
  );
}
