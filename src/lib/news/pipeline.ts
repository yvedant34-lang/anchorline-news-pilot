// News pipeline: ingest -> pre-filter -> cluster -> triage -> decide -> score.
import "server-only";
import { LONG_EVENT_TYPES, MODELS, NEVER_LONG_EVENT_TYPES, type Rules } from "@/config";
import { getNews, type AlpacaCreds } from "@/lib/alpaca";
import { db, must, universeBySymbol } from "@/lib/db";
import { decide, triage } from "@/lib/gemini";
import { fetchEdgar, fetchFilingText } from "@/lib/news/edgar";
import { isMacro, looksLikeInjection, routineReason, stripHtml } from "@/lib/news/prefilter";
import type { RawNews } from "@/lib/news/types";
import type { JobContext } from "@/lib/runs";
import { etString } from "@/lib/time";

const CLUSTER_WINDOW_MS = 6 * 3600 * 1000;

export async function ingest(c: AlpacaCreds, sinceIso: string, ctx: JobContext): Promise<number[]> {
  const raw: RawNews[] = [];
  try {
    raw.push(...(await fetchEdgar(sinceIso)));
  } catch (e) {
    ctx.note(`SEC EDGAR feed failed (${(e as Error).message}); continued with the other sources.`);
  }
  try {
    for (const n of await getNews(c, sinceIso)) {
      const text = stripHtml(n.content || n.summary || "");
      for (const sym of n.symbols) {
        if (!universeBySymbol.has(sym)) continue;
        raw.push({
          source_id: "alpaca_benzinga",
          external_id: String(n.id),
          symbol: sym,
          headline: n.headline,
          summary: n.summary || null,
          content: text,
          url: n.url,
          published_at: new Date(n.created_at).toISOString(),
        });
      }
    }
  } catch (e) {
    ctx.note(`Alpaca news feed failed (${(e as Error).message}); continued with the other sources.`);
  }
  ctx.count("news_fetched", raw.length);
  if (!raw.length) return [];

  const rows = raw.map((r) => {
    let prefilter = "kept";
    const text = `${r.headline}\n${r.summary ?? ""}\n${r.content ?? ""}`;
    if (looksLikeInjection(text)) prefilter = "dropped:injection";
    else if (isMacro(r.headline)) prefilter = "dropped:macro";
    else {
      const why = r.source_id === "sec_edgar" ? null : routineReason(r.headline, r.summary ?? "");
      if (why) prefilter = `dropped:${why}`;
    }
    return { ...r, prefilter };
  });
  const inserted = must(
    await db().from("news_items").upsert(rows, { onConflict: "source_id,external_id,symbol", ignoreDuplicates: true }).select("id, symbol, source_id, published_at, prefilter, headline"),
    "saving news",
  ) as { id: number; symbol: string; source_id: string; published_at: string; prefilter: string; headline: string }[];
  ctx.count("news_new", inserted.length);
  const injections = inserted.filter((r) => r.prefilter === "dropped:injection");
  if (injections.length) ctx.note(`Dropped ${injections.length} news item(s) containing text aimed at an AI.`);

  const trust = await sourceTrust();
  const kept = inserted.filter((r) => r.prefilter === "kept").sort((a, b) => a.published_at.localeCompare(b.published_at));
  ctx.count("news_kept", kept.length);
  const newClusters: number[] = [];

  for (const item of kept) {
    const t = Date.parse(item.published_at);
    const near = must(
      await db().from("news_clusters").select("id, links, source_id, status, primary_news_id")
        .eq("symbol", item.symbol)
        .gte("first_published_at", new Date(t - CLUSTER_WINDOW_MS).toISOString())
        .lte("first_published_at", new Date(t + CLUSTER_WINDOW_MS).toISOString())
        .order("first_published_at", { ascending: true }).limit(1),
      "finding cluster",
    );
    const full = must(await db().from("news_items").select("url, source_id, published_at").eq("id", item.id).single(), "reading news item");
    const link = { url: full.url, source_id: full.source_id, published_at: full.published_at, headline: item.headline };
    if (near.length) {
      const cl = near[0];
      const patch: Record<string, unknown> = { links: [...(cl.links as unknown[]), link] };
      // A not-yet-decided cluster switches to the more trusted source as its primary item.
      if (cl.status === "new" && (trust[item.source_id] ?? 0) > (trust[cl.source_id] ?? 0)) {
        patch.primary_news_id = item.id;
        patch.source_id = item.source_id;
      }
      must(await db().from("news_clusters").update(patch).eq("id", cl.id), "updating cluster");
      must(await db().from("news_items").update({ cluster_id: cl.id }).eq("id", item.id), "linking news");
    } else {
      const cl = must(
        await db().from("news_clusters").insert({ symbol: item.symbol, first_published_at: item.published_at, primary_news_id: item.id, source_id: item.source_id, links: [link] }).select("id").single(),
        "creating cluster",
      );
      must(await db().from("news_items").update({ cluster_id: cl.id }).eq("id", item.id), "linking news");
      newClusters.push(cl.id);
    }
  }
  ctx.count("clusters_new", newClusters.length);
  return newClusters;
}

export async function sourceTrust(): Promise<Record<string, number>> {
  const rows = must(await db().from("sources").select("id, trust"), "reading sources");
  return Object.fromEntries(rows.map((r) => [r.id, Number(r.trust)]));
}

export async function eventPriors(): Promise<Record<string, number>> {
  const rows = must(await db().from("event_priors").select("event_type, prior"), "reading event priors");
  return Object.fromEntries(rows.map((r) => [r.event_type, Number(r.prior)]));
}

interface ClusterRow {
  id: number;
  symbol: string;
  source_id: string;
  links: { url: string }[];
  news_items: { id: number; headline: string; summary: string | null; content: string | null; url: string; published_at: string; source_id: string; form_type: string | null };
}

const SOURCE_LABEL: Record<string, string> = {
  sec_edgar: "SEC EDGAR filing",
  alpaca_benzinga: "Benzinga via Alpaca News",
  globenewswire: "GlobeNewswire press release",
  prnewswire: "PR Newswire press release",
  businesswire: "Business Wire press release",
};
export const sourceLabel = (id: string) => SOURCE_LABEL[id] ?? id;

/**
 * Triage and decide on clusters with status 'new'. Long candidates get a score and are stored as
 * 'planned' (or 'rejected' with the reason). Bad news on a held stock is returned for exit review.
 */
export async function evaluate(rules: Rules, rulesVersion: number, minScore: number, heldSymbols: Set<string>, ctx: JobContext) {
  const pending = must(
    await db().from("news_clusters").select("id, symbol, source_id, links, news_items!news_clusters_primary_news_id_fkey(id, headline, summary, content, url, published_at, source_id, form_type)")
      .eq("status", "new").order("first_published_at", { ascending: false }).limit(60),
    "reading new clusters",
  ) as unknown as ClusterRow[];
  if (!pending.length) return { exitReviews: [] as { symbol: string; decision: Awaited<ReturnType<typeof decide>>; url: string; headline: string }[] };

  const trust = await sourceTrust();
  const priors = await eventPriors();

  // 1. triage in batches
  const triaged = new Map<number, Awaited<ReturnType<typeof triage>>[number]>();
  for (let i = 0; i < pending.length; i += MODELS.triageBatchSize) {
    if (ctx.timeLeftMs() < 150_000) break; // untriaged clusters stay 'new' for the next cycle
    const batch = pending.slice(i, i + MODELS.triageBatchSize);
    try {
      const res = await triage(batch.map((c) => ({ id: c.id, symbol: c.symbol, source: sourceLabel(c.source_id), headline: c.news_items.headline, text: c.news_items.content || c.news_items.summary || "" })));
      for (const r of res) triaged.set(r.id, r);
      ctx.count("triaged", res.length);
    } catch (e) {
      ctx.note((e as Error).message);
      break;
    }
  }

  const toDecide: { c: ClusterRow; t: Awaited<ReturnType<typeof triage>>[number] }[] = [];
  const exitCandidates: { c: ClusterRow; t: Awaited<ReturnType<typeof triage>>[number] }[] = [];
  for (const c of pending) {
    const t = triaged.get(c.id);
    if (!t) continue; // stays 'new' for the next cycle
    must(await db().from("news_clusters").update({ triage: t, event_type: t.event_type, status: "triaged" }).eq("id", c.id), "saving triage");
    const held = heldSymbols.has(c.symbol);
    const negative = t.direction === "down" || (NEVER_LONG_EVENT_TYPES as readonly string[]).includes(t.event_type);
    if (t.injection_suspected) {
      await rejectCandidate(c, t.event_type, "Dropped: the text contained instructions aimed at an AI.", rulesVersion);
      continue;
    }
    if (held && negative) {
      exitCandidates.push({ c, t });
      continue;
    }
    const isLong = (LONG_EVENT_TYPES as readonly string[]).includes(t.event_type);
    if (!isLong || t.direction !== "up" || !t.is_new_information || !t.is_company_specific) {
      const why = !t.is_new_information ? "Not new information." : !t.is_company_specific ? "Not specific to this company." : !isLong ? `Event type ${t.event_type.replace(/_/g, " ")} is never a long entry.` : "Direction of the price effect is not up.";
      await rejectCandidate(c, t.event_type, why, rulesVersion, t.direction);
      continue;
    }
    toDecide.push({ c, t });
  }

  // 2. decide the most trusted first, within the per-cycle budget
  toDecide.sort((a, b) => (trust[b.c.source_id] ?? 0) - (trust[a.c.source_id] ?? 0));
  let budget = MODELS.maxDecisionsPerCycle;
  let stop = false;
  for (const { c, t } of toDecide) {
    // Defer (back to 'new') when the budget is spent, time is short, or the model just failed.
    if (stop || budget-- <= 0 || ctx.timeLeftMs() < 100_000) {
      must(await db().from("news_clusters").update({ status: "new" }).eq("id", c.id), "deferring cluster");
      continue;
    }
    const text = await primaryText(c, ctx);
    let d;
    try {
      d = await decide({ symbol: c.symbol, company: universeBySymbol.get(c.symbol)?.name ?? c.symbol, source: sourceLabel(c.source_id), headline: c.news_items.headline, publishedEt: `${new Date(c.news_items.published_at).toISOString().slice(0, 10)} ${etString(new Date(c.news_items.published_at))}`, text });
    } catch (e) {
      ctx.note((e as Error).message);
      must(await db().from("news_clusters").update({ status: "new" }).eq("id", c.id), "deferring cluster");
      stop = true;
      continue;
    }
    ctx.count("decided");
    const st = trust[c.source_id] ?? 0.5;
    const prior = (LONG_EVENT_TYPES as readonly string[]).includes(d.event_type) ? (priors[d.event_type] ?? 1) : 0;
    const score = Math.round(d.confidence * st * prior * 10) / 10;
    let decision = "planned";
    let rejection: string | null = null;
    if (d.injection_suspected) { decision = "rejected"; rejection = "Dropped: the text contained instructions aimed at an AI."; }
    else if (d.confidence === 0) { decision = "rejected"; rejection = "Model found the news not new, not material or not company-specific."; }
    else if (!(LONG_EVENT_TYPES as readonly string[]).includes(d.event_type)) { decision = "rejected"; rejection = `Decision step classed it as ${d.event_type.replace(/_/g, " ")}, which is never a long entry.`; }
    else if (score < minScore) { decision = "rejected"; rejection = `Score ${score.toFixed(0)} is below the bar of ${minScore}.`; }
    must(
      await db().from("candidates").insert({
        cluster_id: c.id, symbol: c.symbol, event_type: d.event_type, direction: t.direction, confidence: d.confidence,
        expected_move_pct: d.expected_move_pct, horizon_days: d.horizon_days, reason: d.reason, evidence_quote: d.evidence_quote,
        risks: d.risks, source_id: c.source_id, source_trust: st, event_prior: prior, score, decision, rejection_reason: rejection,
        rules_version: rulesVersion, news_url: c.news_items.url, headline: c.news_items.headline, published_at: c.news_items.published_at,
      }),
      "saving candidate",
    );
    must(await db().from("news_clusters").update({ status: "decided" }).eq("id", c.id), "closing cluster");
  }

  // 3. exit reviews for held stocks with bad news
  const exitReviews = [];
  for (const { c, t } of exitCandidates) {
    if (ctx.timeLeftMs() < 60_000) {
      must(await db().from("news_clusters").update({ status: "new" }).eq("id", c.id), "deferring exit review");
      continue;
    }
    try {
      const text = await primaryText(c, ctx);
      const d = await decide({ symbol: c.symbol, company: universeBySymbol.get(c.symbol)?.name ?? c.symbol, source: sourceLabel(c.source_id), headline: c.news_items.headline, publishedEt: etString(new Date(c.news_items.published_at)), text, purpose: "exit_review" });
      must(await db().from("candidates").insert({
        cluster_id: c.id, symbol: c.symbol, event_type: d.event_type, direction: t.direction, confidence: d.confidence, reason: d.reason,
        evidence_quote: d.evidence_quote, risks: d.risks, source_id: c.source_id, decision: "exit_review", rules_version: rulesVersion,
        news_url: c.news_items.url, headline: c.news_items.headline, published_at: c.news_items.published_at,
      }), "saving exit review");
      must(await db().from("news_clusters").update({ status: "decided" }).eq("id", c.id), "closing cluster");
      exitReviews.push({ symbol: c.symbol, decision: d, url: c.news_items.url, headline: c.news_items.headline });
    } catch (e) {
      ctx.note((e as Error).message);
      must(await db().from("news_clusters").update({ status: "new" }).eq("id", c.id), "deferring exit review");
    }
  }
  return { exitReviews };
}

async function primaryText(c: ClusterRow, ctx: JobContext): Promise<string> {
  const n = c.news_items;
  if (n.content && n.content.length > 200) return n.content;
  if (n.source_id === "sec_edgar") {
    try {
      const text = await fetchFilingText(n.url);
      if (text) {
        await db().from("news_items").update({ content: text }).eq("id", n.id);
        return text;
      }
    } catch (e) {
      ctx.note(`Could not read filing text for ${c.symbol} (${(e as Error).message}); used the feed summary.`);
    }
  }
  return `${n.summary ?? ""}\n${n.content ?? ""}`.trim();
}

async function rejectCandidate(c: ClusterRow, eventType: string, reason: string, rulesVersion: number, direction?: string) {
  must(
    await db().from("candidates").insert({
      cluster_id: c.id, symbol: c.symbol, event_type: eventType, direction, source_id: c.source_id, decision: "rejected",
      rejection_reason: reason, rules_version: rulesVersion, news_url: c.news_items.url, headline: c.news_items.headline,
      published_at: c.news_items.published_at,
    }),
    "saving rejected candidate",
  );
  must(await db().from("news_clusters").update({ status: "skipped" }).eq("id", c.id), "closing cluster");
}
