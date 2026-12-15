// Builds data/universe.json: S&P 500 + Nasdaq-100 members with GICS sector and SEC CIK.
// Sources: Wikipedia constituent tables (GICS sector) and SEC company_tickers.json (CIK).
// Run once at setup: node scripts/build-universe.mjs
import { readFileSync, writeFileSync } from "node:fs";

const UA = "Anchorline pilot vedant_yadav@pg27.mesaschool.co";

async function get(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return r.text();
}

function cells(rowHtml) {
  return [...rowHtml.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) =>
    m[1].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#160;/g, " ").trim(),
  );
}

function tableRows(html, tableId) {
  const start = html.indexOf(`id="${tableId}"`);
  if (start < 0) throw new Error(`table ${tableId} not found`);
  const end = html.indexOf("</table>", start);
  const table = html.slice(start, end);
  return [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => cells(m[1]));
}

const sp = await get("https://en.wikipedia.org/wiki/List_of_S%26P_500_companies");
const spRows = tableRows(sp, "constituents");
const spHeader = spRows[0];
const iSym = spHeader.findIndex((h) => /Symbol/i.test(h));
const iName = spHeader.findIndex((h) => /Security/i.test(h));
const iSector = spHeader.findIndex((h) => /GICS Sector/i.test(h));

const members = new Map();
for (const r of spRows.slice(1)) {
  if (!r[iSym]) continue;
  members.set(r[iSym], { symbol: r[iSym], name: r[iName], sector: r[iSector], indexes: ["S&P 500"] });
}

// Wikipedia's Nasdaq-100 article no longer carries the member table, so the member list
// comes from slickcharts.com/nasdaq100 (scraped 15 Dec 2026, saved in data/nasdaq100-members.json).
// GICS sectors come from the S&P 500 table. Nasdaq-only names have no public GICS source we
// could read, so they are filed as "Unclassified" (one bucket for the sector cap) rather than guessed.
const nqMembers = JSON.parse(readFileSync(new URL("../data/nasdaq100-members.json", import.meta.url), "utf8"));
for (const { symbol, name } of nqMembers) {
  const existing = members.get(symbol);
  if (existing) existing.indexes.push("Nasdaq-100");
  else members.set(symbol, { symbol, name, sector: "Unclassified", indexes: ["Nasdaq-100"] });
}

const tickers = JSON.parse(await get("https://www.sec.gov/files/company_tickers.json"));
const cikBySym = new Map(Object.values(tickers).map((t) => [t.ticker.toUpperCase(), t.cik_str]));

const out = [...members.values()]
  .map((m) => {
    // Alpaca uses a dot for share classes (BRK.B); Wikipedia already does too, SEC uses a dash.
    const cik = cikBySym.get(m.symbol) ?? cikBySym.get(m.symbol.replace(".", "-")) ?? null;
    return { ...m, cik };
  })
  .sort((a, b) => a.symbol.localeCompare(b.symbol));

const doc = {
  built_at: new Date().toISOString(),
  sources: [
    "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies",
    "https://www.slickcharts.com/nasdaq100 (scraped 2026-12-15)",
    "https://www.sec.gov/files/company_tickers.json",
  ],
  count: out.length,
  members: out,
};
writeFileSync(new URL("../data/universe.json", import.meta.url), JSON.stringify(doc, null, 1));
console.log(`members=${out.length} missing_cik=${out.filter((m) => !m.cik).length} missing_sector=${out.filter((m) => !m.sector).length}`);
