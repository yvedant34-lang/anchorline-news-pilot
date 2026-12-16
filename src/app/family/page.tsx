import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ViewNav } from "@/components/ViewNav";
import { loadDashboard, loadFamilies } from "@/lib/dashboard";

export const dynamic = "force-dynamic";

const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const signed = (n: number | null) => (n === null ? "n/a" : `${n >= 0 ? "↑ +" : "↓ −"}${Math.abs(n).toFixed(2)}%`);

export default async function FamilyPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const [{ f }, d, families] = await Promise.all([searchParams, loadDashboard(), loadFamilies()]);
  const fam = families.find((x) => String(x.id) === f) ?? null;
  const equity = d.latest ? Number(d.latest.equity) : d.startEquity;
  const ret = (equity / d.startEquity - 1) * 100;
  const closed = d.trades.filter((t) => t.status === "closed");
  const open = d.trades.filter((t) => t.status === "open");

  return (
    <main className="mx-auto max-w-[1280px] px-6 pb-32">
      <AutoRefresh />
      <ViewNav active="/family" />
      {!fam ? (
        <section className="pt-12">
          <h1 className="display">Client families</h1>
          <p className="mt-6 max-w-[560px] text-[18px] font-extralight text-silver">Choose a family to see its share of the pilot. The 14 families are fictional, as the case describes.</p>
          <div className="mt-16 grid gap-x-12 gap-y-8 md:grid-cols-3">
            {families.map((x) => (
              <Link key={x.id} href={`/family?f=${x.id}`} className="block !text-ink hover:underline">
                <p className="label">{Number(x.share_pct)}% share</p>
                <p className="mt-2 text-[24px] tracking-[-0.02em]">{x.name}</p>
                <p className="num text-[15px] font-extralight text-silver">{usd((equity * Number(x.share_pct)) / 100)} today</p>
              </Link>
            ))}
          </div>
        </section>
      ) : (
        <section className="pt-12">
          <p className="label">Dear {fam.contact_first_name},</p>
          <h1 className="display mt-4">{fam.name}</h1>
          <div className="mt-16 grid gap-12 md:grid-cols-3">
            <div><p className="label !text-slate">Your share</p><p className="num mt-2 text-[48px] tracking-[-0.04em]">{usd((equity * Number(fam.share_pct)) / 100)}</p><p className="text-[15px] font-extralight text-silver">{Number(fam.share_pct)}% of a {usd(equity)} pilot</p></div>
            <div><p className="label !text-slate">Since the pilot began</p><p className={`num mt-2 text-[48px] tracking-[-0.04em] ${ret >= 0 ? "text-gain" : "text-loss"}`}>{signed(ret)}</p><p className="text-[15px] font-extralight text-silver">S&amp;P 500 over the same time {signed(d.spyPct)}</p></div>
            <div><p className="label !text-slate">Trades</p><p className="num mt-2 text-[48px] tracking-[-0.04em]">{closed.length}</p><p className="text-[15px] font-extralight text-silver">completed, {open.length} held now</p></div>
          </div>
          <h2 className="mt-24">Why the money moved</h2>
          {d.trades.length === 0 ? (
            <p className="mt-6 max-w-[640px] text-[18px] font-extralight text-silver">No trades yet. The system buys only when a specific piece of company news points up, and sells within three trading days. This page updates every 30 seconds.</p>
          ) : (
            <ul className="mt-6 max-w-[860px]">
              {d.trades.slice(0, 20).map((t) => (
                <li key={t.id} className="border-t border-mist py-4 text-[17px] font-extralight">
                  <span className="font-normal">{t.symbol}</span>: {t.reason}{" "}
                  <a href={t.news_url} target="_blank" rel="noreferrer">Read the news</a>
                  {t.status === "closed" && <span className={`num ml-2 ${Number(t.pnl_pct) >= 0 ? "text-gain" : "text-loss"}`}>{signed(Number(t.pnl_pct))}, your part {usd((Number(t.pnl_usd) * Number(fam.share_pct)) / 100)}</span>}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-16 text-[14px] font-extralight text-slate">Practice money on an Alpaca paper account. No real money is invested. <Link href="/family">All families</Link></p>
        </section>
      )}
    </main>
  );
}
