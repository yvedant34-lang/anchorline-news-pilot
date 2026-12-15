// Outbound mail. The only recipient this system will ever send to is Karthik's address.
import "server-only";
import nodemailer from "nodemailer";
import { MAIL, env } from "@/config";
import { db } from "@/lib/db";

export interface OutMail {
  kind: "report" | "go_live" | "ack" | "reply" | "kill" | "final" | "test";
  subject: string;
  text: string;
  html?: string;
  inReplyTo?: string | null;
  references?: string | null;
}

export async function sendToKarthik(m: OutMail): Promise<{ id: number; messageId: string | null; status: string }> {
  const to = MAIL.karthik;
  if (to !== "squad_1@pg27.mesaschool.co") throw new Error("Refusing to send: recipient is not Karthik's address.");
  let messageId: string | null = null;
  let status = "sent";
  let error: string | null = null;
  try {
    const t = nodemailer.createTransport({
      host: MAIL.smtpHost,
      port: MAIL.smtpPort,
      secure: true,
      auth: { user: env.mailAddress, pass: env.mailPassword },
    });
    const info = await t.sendMail({
      from: `Anchorline pilot <${env.mailAddress}>`,
      to,
      subject: m.subject,
      text: m.text,
      html: m.html,
      inReplyTo: m.inReplyTo ?? undefined,
      references: m.references ?? m.inReplyTo ?? undefined,
    });
    messageId = info.messageId ?? null;
  } catch (e) {
    status = "failed";
    error = e instanceof Error ? e.message : String(e);
  }
  const row = await db()
    .from("emails_out")
    .insert({ kind: m.kind, to_address: to, subject: m.subject, body_text: m.text, body_html: m.html ?? null, message_id: messageId, in_reply_to: m.inReplyTo ?? null, status, error })
    .select("id")
    .single();
  if (status === "failed") throw new Error(`Email "${m.subject}" was not sent: ${error}`);
  return { id: row.data?.id ?? 0, messageId, status };
}

export async function verifySmtp(): Promise<void> {
  const t = nodemailer.createTransport({ host: MAIL.smtpHost, port: MAIL.smtpPort, secure: true, auth: { user: env.mailAddress, pass: env.mailPassword } });
  await t.verify();
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Plain HTML version of a plain-text email: paragraphs, and links made clickable. */
export function textToHtml(text: string): string {
  const body = text
    .split(/\n{2,}/)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>").replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`)
    .join("\n");
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#0E1A26;max-width:680px">${body}</div>`;
}
