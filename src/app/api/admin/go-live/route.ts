import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "@/config";
import { activeRules, configState, updateConfigState } from "@/lib/db";
import { sendToKarthik, textToHtml } from "@/lib/mail/send";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Marks the moment the pilot went live (inbox reading starts here) and sends the go-live email once. */
export async function POST(req: Request) {
  const given = Buffer.from(req.headers.get("x-admin-secret") ?? "");
  const want = Buffer.from(process.env.ADMIN_SECRET ?? "");
  if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }
  if (env.dryRun || !env.tradingEnabled) {
    return NextResponse.json({ error: "Set DRY_RUN=false and TRADING_ENABLED=true and redeploy before going live." }, { status: 409 });
  }
  const cfg = await configState();
  if (cfg.go_live_at) return NextResponse.json({ ok: true, go_live_at: cfg.go_live_at, note: "Already live; no second email sent." });
  const now = new Date().toISOString();
  await updateConfigState({ go_live_at: now });
  const { rules, version } = await activeRules();
  const text = [
    "The Anchorline news pilot is now trading on the Alpaca paper account.",
    "",
    `Rules v${version}: new positions ${rules.target_position_pct}% of the portfolio (never above ${rules.max_position_pct}%), stop ${rules.stop_loss_pct}% below the buy price, target ${rules.take_profit_pct}% above, every position sold within ${rules.max_hold_days} trading days, at least ${rules.cash_reserve_pct}% kept in cash, no margin and no short selling. New buying pauses for the day if the portfolio falls ${rules.daily_pause_pct}% in a day, and everything is sold if it falls ${rules.kill_switch_pct}% below $100,000.`,
    "",
    "Every trade comes from a specific news item, and its reason and link are on the dashboard and in the daily report, which arrives at 7:30 pm IST before each US open.",
    "",
    "To change the pilot's conditions, reply to this address from squad_1@pg27.mesaschool.co. Changes are applied within about 10 minutes and confirmed by reply.",
    "",
    `Dashboard: ${env.publicBaseUrl}`,
  ].join("\n");
  const sent = await sendToKarthik({ kind: "go_live", subject: "Anchorline pilot: trading is live", text, html: textToHtml(text) });
  return NextResponse.json({ ok: true, go_live_at: now, email_id: sent.id });
}
