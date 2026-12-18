// Reads the system's inbox. It is a personal school inbox, so:
// - only mail that arrived after go-live is looked at;
// - from anyone but Karthik's verified address, only sender, subject and time are logged;
// - nothing is ever marked read, moved or deleted (every fetch is a PEEK).
import "server-only";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { MAIL, PILOT, env, type Rules } from "@/config";
import { activeRules, db, must, universe } from "@/lib/db";
import { answerQuestion, readKarthikEmail, type EmailExtraction } from "@/lib/gemini";
import { applyChanges, effectiveTime, fmtValue, ruleLabel, type ChangeResult } from "@/lib/mail/rulechange";
import { sendToKarthik, textToHtml } from "@/lib/mail/send";
import { emailAction } from "@/lib/mail/policy";
import { isForwarded, subjectLooksPilotRelated, verifyKarthik } from "@/lib/mail/verify";
import { factSheet } from "@/lib/report";
import type { JobContext } from "@/lib/runs";
import { etParts, istString } from "@/lib/time";

const NEXT_CYCLE_NOTE = "Open positions are brought into line at the next market cycle (every 5 minutes while the US market is open, 8:00 pm to 2:30 am IST).";

export async function processInbox(goLiveAt: string, ctx: JobContext) {
  const client = new ImapFlow({
    host: MAIL.imapHost,
    port: MAIL.imapPort,
    secure: true,
    auth: { user: env.mailAddress, pass: env.mailPassword },
    logger: false,
  });
  await client.connect();
  const lock = await client.getMailboxLock("INBOX", { readOnly: true });
  try {
    const goLive = new Date(goLiveAt);
    const uids = (await client.search({ since: new Date(goLive.getTime() - 86400_000) }, { uid: true })) || [];
    if (!uids.length) return;
    const seen = new Set((must(await db().from("emails_in").select("uid").in("uid", uids), "reading processed mail") as { uid: number }[]).map((r) => Number(r.uid)));
    const fresh = uids.filter((u) => !seen.has(u));
    for (const uid of fresh) {
      const meta = await client.fetchOne(String(uid), { uid: true, envelope: true, internalDate: true, headers: ["from", "authentication-results", "message-id", "subject"] }, { uid: true });
      if (!meta) continue;
      const received = new Date(meta.internalDate ?? 0);
      if (received < goLive) continue; // before go-live: not ours to look at
      const rawHeaders = meta.headers?.toString("utf8") ?? "";
      const from = meta.envelope?.from?.[0]?.address?.toLowerCase() ?? "unknown";
      const subject = meta.envelope?.subject ?? "";
      const messageId = meta.envelope?.messageId ?? null;
      const v = verifyKarthik(rawHeaders);

      if (!v.isKarthik) {
        // Not verified Karthik: never read the body, never send it to Gemini, never reply.
        must(await db().from("emails_in").insert({
          uid, message_id: messageId, received_at: received.toISOString(), from_address: from, subject, verified: false,
          verification: v.detail, classification: "ignored", pilot_related: subjectLooksPilotRelated(subject),
          action_taken: from === MAIL.karthik ? "Ignored: claimed to be from Karthik's address but failed sender authentication." : "Logged sender, subject and time only.",
        }), "logging ignored mail");
        ctx.count("mail_ignored");
        continue;
      }

      const full = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
      const parsed = await simpleParser(full && full.source ? full.source : Buffer.from(""));
      const body = (parsed.text ?? "").trim();
      const row = must(await db().from("emails_in").insert({
        uid, message_id: messageId, received_at: received.toISOString(), from_address: from, subject, verified: true,
        verification: v.detail, body_text: body.slice(0, 20000), classification: "pending", pilot_related: true,
      }).select("id").single(), "saving Karthik's email");
      try {
        await handleKarthik(row.id, subject, body, messageId, ctx);
      } catch (e) {
        // Remove the row so the next inbox run retries this email.
        await db().from("emails_in").delete().eq("id", row.id);
        throw e;
      }
      ctx.count("mail_karthik");
    }
  } finally {
    lock.release();
    await client.logout();
  }
}

async function handleKarthik(rowId: number, subject: string, body: string, messageId: string | null, ctx: JobContext) {
  const { rules, version } = await activeRules();
  const now = new Date();
  const reSubject = /^re:/i.test(subject) ? subject : `Re: ${subject || "your email"}`;
  const reply = async (text: string, classification: string, action: string, extraction: EmailExtraction | null, rulesVersion: number | null = null) => {
    const sent = await sendToKarthik({ kind: classification === "rule_change" ? "ack" : "reply", subject: reSubject, text, html: textToHtml(text), inReplyTo: messageId });
    must(await db().from("emails_in").update({ classification, action_taken: action, extraction, reply_email_id: sent.id, rules_version: rulesVersion }).eq("id", rowId), "recording mail outcome");
  };

  const forwarded = isForwarded(subject, body);
  const x = forwarded ? null : await readKarthikEmail(subject, body, JSON.stringify(rules), now.toISOString());
  const decision = x ? emailAction(x, false) : ({ action: "refuse", why: "forwarded request, not Karthik's own instruction" } as const);

  if (decision.action === "refuse") {
    const who = x?.speaks_for ? `This request speaks for ${x.speaks_for}.` : "This email forwards or passes on someone else's request.";
    await reply(
      `${who} The pilot's conditions change only on Karthik's own instruction, so nothing was changed. If you want this change yourself, please send it in your own words.`,
      "refused", `Refused: ${decision.why}.`, x,
    );
    return;
  }
  if (!x) return;
  if (decision.action === "ack" && x.injection_suspected) {
    await reply("Received. The email contained instructions aimed at the AI rather than a request about the pilot, so nothing was changed.", "other", "Acknowledged; no change.", x);
    return;
  }

  const hardLines = x.asks_to_break_hard_limits
    ? `\n\nNot possible within the pilot's rules: ${x.hard_limit_requests.join("; ") || "the request"}. The pilot stays on the paper account, with no margin, no short selling, and a news reason and link for every trade.`
    : "";

  if (decision.action === "apply") {
    const knownSectors = [...new Set(universe.map((u) => u.sector))];
    const knownSymbols = new Set(universe.map((u) => u.symbol));
    // Build on the rules that will be in force when the change starts, so a scheduled change is not lost.
    const base = await activeRules(effectiveTime(x.changes, now));
    const result = applyChanges(base.rules, x.changes, knownSectors, knownSymbols, now);
    let newVersion: number | null = null;
    if (result.applied.length) {
      newVersion = version + 1;
      const latest = must(await db().from("rules_versions").select("version").order("version", { ascending: false }).limit(1), "reading latest rules") as { version: number }[];
      newVersion = Math.max(newVersion, (latest[0]?.version ?? 0) + 1);
      must(await db().from("rules_versions").insert({
        version: newVersion, rules: result.rules, effective_from: result.effectiveFrom, source: "email", email_in_id: rowId,
        quote: result.applied.map((a) => a.quote).filter((q, i, arr) => arr.indexOf(q) === i).join(" / ").slice(0, 1000),
        summary: result.applied.map((a) => `${ruleLabel(a.field)}: ${fmtValue(a.from)} to ${fmtValue(a.to)}`).join("; "),
      }), "saving new rules version");
      // Changes already scheduled for later are re-issued on top of this one; otherwise this newer version would replace them.
      const later = must(await db().from("rules_versions").select("version, rules, effective_from, email_in_id, quote, summary").gt("effective_from", result.effectiveFrom).order("version", { ascending: false }), "reading scheduled rules") as {
        version: number; rules: Rules; effective_from: string; email_in_id: number | null; quote: string | null; summary: string | null;
      }[];
      const newestPerStart = later.filter((r, i) => later.findIndex((o) => o.effective_from === r.effective_from) === i).reverse();
      for (const [i, r] of newestPerStart.entries()) {
        must(await db().from("rules_versions").insert({
          version: newVersion + 1 + i, rules: applyChanges(r.rules, x.changes, knownSectors, knownSymbols, now).rules, effective_from: r.effective_from,
          source: "email", email_in_id: r.email_in_id, quote: r.quote, summary: `${r.summary} (v${r.version} carried forward with the changes in v${newVersion})`,
        }), "carrying scheduled rules forward");
      }
      if (result.applied.some((a) => a.field === "report_time_ist")) {
        const [h, m] = result.rules.report_time_ist.split(":").map(Number);
        const utcMin = (h * 60 + m - 330 + 1440) % 1440;
        await db().rpc("set_report_schedule", { p_cron: `${utcMin % 60} ${Math.floor(utcMin / 60)} * * 1-5` });
      }
      ctx.note(`Applied rules v${newVersion} from Karthik's email.`);
    }
    const earlier = messageId ? must(await db().from("emails_out").select("id").eq("in_reply_to", messageId).eq("kind", "reply").eq("status", "sent").limit(1), "checking earlier replies") as { id: number }[] : [];
    const corrects = result.applied.length > 0 && earlier.length > 0;
    const text = (corrects ? "Correction: please disregard our earlier reply to this email. It said nothing was changed, which was our mistake.\n\n" : "") + changeReply(x, result, newVersion, now) + hardLines;
    await reply(text, result.applied.length ? "rule_change" : "refused", result.applied.length ? `Applied as rules v${newVersion}, from ${istString(new Date(result.effectiveFrom))} IST.${corrects ? " An earlier reply refused this by mistake; a correction was sent." : ""}` : "No change applied (see reply).", x, newVersion);
    return;
  }

  if (decision.action === "answer") {
    const answer = await answerQuestion(x.question || subject, await factSheet());
    await reply(answer + hardLines, "question", "Answered from pilot data.", x);
    return;
  }

  await reply(`Received, thank you. Nothing in this email changes the pilot's conditions, so the rules stay at v${version}.${hardLines}`, "other", "Acknowledged; no change.", x);
}

export function changeReply(x: EmailExtraction, r: ChangeResult, newVersion: number | null, now: Date): string {
  const L: string[] = [];
  if (r.applied.length) {
    const start = new Date(r.effectiveFrom);
    const future = start.getTime() > now.getTime() + 60_000;
    const startEt = etParts(start);
    const when = future ? `from ${startEt.weekday} ${startEt.date}, ${startEt.hhmm} ET (${istString(start)} IST)` : "from now";
    L.push(`Received and understood. The following changes apply ${when} as rules v${newVersion}:`);
    for (const a of r.applied) L.push(`- ${ruleLabel(a.field)}: ${fmtValue(a.from)} to ${fmtValue(a.to)} (you wrote: "${a.quote}")`);
    if (!future) {
      L.push("", `What happens to open positions: ${positionEffect(r)} ${NEXT_CYCLE_NOTE}`);
    } else {
      L.push("", "Until then the current limits stay in force.");
      const closesFirst = etParts(now).date <= PILOT.lastDay && startEt.date > PILOT.lastDay;
      L.push("", `What happens to open positions: ${closesFirst ? "everything held now is due to be sold by 3:45 pm ET on Friday 18 December, before the change starts. " : ""}From the start time, ${positionEffect(r)} This is checked every 5 minutes while the US market is open.`);
    }
    L.push("", `The daily report continues at ${r.rules.report_time_ist} IST, Monday to Friday.`);
  }
  if (r.refused.length) {
    L.push("", "Not applied:");
    for (const f of r.refused) L.push(`- ${ruleLabel(f.field)} = ${fmtValue(f.value)}: ${f.why}`);
  }
  if (x.ambiguous) {
    L.push("", `Part of the request could be read more than one way, so I applied the more cautious reading: ${x.cautious_reading} Please confirm, or reply with the exact values you want.`);
  }
  return L.join("\n");
}

function positionEffect(r: ChangeResult): string {
  const parts: string[] = [];
  for (const a of r.applied) {
    switch (a.field) {
      case "max_position_pct": parts.push(`any position above ${a.to}% of the portfolio is trimmed back to ${r.rules.target_position_pct}%.`); break;
      case "excluded_sectors": case "excluded_symbols": case "allowed_universe": parts.push("positions no longer allowed are sold, and pending buys in them are cancelled."); break;
      case "max_hold_days": parts.push(`positions held for ${a.to} trading days or more are sold before the close.`); break;
      case "stop_loss_pct": case "take_profit_pct": parts.push("stops and targets on open positions are reset to the new levels (a stop already trailing above them is kept)."); break;
      case "trading_paused": parts.push(a.to ? "no new buying; pending buy orders are cancelled; open positions keep their stops, targets and exit dates." : "new buying resumes."); break;
      case "cash_reserve_pct": case "sector_cap_pct": case "max_positions": case "min_score": parts.push("this applies to new buying; existing positions are not sold because of it."); break;
      default: break;
    }
  }
  return [...new Set(parts)].join(" ") || "no change to open positions.";
}
