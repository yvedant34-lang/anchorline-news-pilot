// SEC EDGAR current-filings feed (8-K, 6-K). Requests carry a contact User-Agent and stay well
// under the SEC's 10 requests per second.
import { XMLParser } from "fast-xml-parser";
import { SEC_USER_AGENT } from "@/config";
import { universeByCik } from "@/lib/db";
import { stripHtml } from "@/lib/news/prefilter";
import type { RawNews } from "@/lib/news/types";

// 8-K items that can carry a trading event: agreements, acquisitions, results, officer changes,
// Reg FD releases and other events. Others (auditor changes, shell status...) are skipped.
const KEEP_ITEMS = ["1.01", "2.01", "2.02", "5.02", "7.01", "8.01"];

let lastRequest = 0;
async function secFetch(url: string): Promise<string> {
  const wait = lastRequest + 150 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequest = Date.now();
  const res = await fetch(url, { headers: { "User-Agent": SEC_USER_AGENT, Accept: "text/html,application/xml" }, cache: "no-store" });
  if (!res.ok) throw new Error(`SEC ${res.status} for ${url}`);
  return res.text();
}

interface AtomEntry {
  title: string;
  link: { "@_href": string } | { "@_href": string }[];
  summary: string | { "#text": string };
  updated: string;
  id: string;
}

export async function fetchEdgar(sinceIso: string): Promise<RawNews[]> {
  const out: RawNews[] = [];
  const parser = new XMLParser({ ignoreAttributes: false });
  for (const form of ["8-K", "6-K"]) {
    const xml = await secFetch(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=${form}&company=&dateb=&owner=include&start=0&count=100&output=atom`);
    const feed = parser.parse(xml)?.feed;
    const entries: AtomEntry[] = Array.isArray(feed?.entry) ? feed.entry : feed?.entry ? [feed.entry] : [];
    for (const e of entries) {
      const published = new Date(e.updated).toISOString();
      if (published < sinceIso) continue;
      const cikMatch = /\((\d{10})\)/.exec(e.title);
      if (!cikMatch) continue;
      const member = universeByCik.get(Number(cikMatch[1]));
      if (!member) continue;
      const formType = e.title.split(" - ")[0].trim();
      if (!["8-K", "6-K"].includes(formType)) continue; // amendments (8-K/A) restate old news
      const summary = stripHtml(typeof e.summary === "string" ? e.summary : e.summary?.["#text"] ?? "");
      const items = [...summary.matchAll(/Item (\d+\.\d+)/g)].map((m) => m[1]);
      if (formType === "8-K" && !items.some((i) => KEEP_ITEMS.includes(i))) continue;
      const link = Array.isArray(e.link) ? e.link[0]["@_href"] : e.link["@_href"];
      const acc = /AccNo:\s*([\d-]+)/.exec(summary)?.[1] ?? e.id;
      out.push({
        source_id: "sec_edgar",
        external_id: acc,
        symbol: member.symbol,
        headline: `${member.name} filed a ${formType}${items.length ? ` (items ${items.join(", ")})` : ""}`,
        summary: summary.replace(/Filed:.*?Size:\s*\S+\s*\S*/, "").trim(),
        content: null,
        url: link,
        published_at: published,
        form_type: formType,
        items: items.join(","),
      });
    }
  }
  return out;
}

/** Text of the filing's press release (exhibit 99.1) or, failing that, its main document. */
export async function fetchFilingText(indexUrl: string): Promise<string> {
  const index = await secFetch(indexUrl);
  const rows = [...index.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0]);
  const docOf = (re: RegExp) => {
    const row = rows.find((r) => re.test(r) && /href="([^"]+\.htm)"/i.test(r));
    return row ? /href="([^"]+\.htm)"/i.exec(row)?.[1] : undefined;
  };
  const href = docOf(/EX-99\.1|EX-99/i) ?? docOf(/>(8-K|6-K)</);
  if (!href) return "";
  // Inline XBRL viewer links (/ix?doc=) point at the same document under /Archives.
  const path = href.replace(/^\/ix\?doc=/, "");
  const html = await secFetch(path.startsWith("http") ? path : `https://www.sec.gov${path}`);
  return stripHtml(html).slice(0, 20000);
}
