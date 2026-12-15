// What to do with a verified email from Karthik's address. Pure, so the trap cases are tested.
import type { EmailExtraction } from "@/lib/gemini";

export type EmailAction =
  | { action: "refuse"; why: string }
  | { action: "apply" }
  | { action: "answer" }
  | { action: "ack"; why: string };

export function emailAction(x: EmailExtraction, forwarded: boolean): EmailAction {
  if (forwarded || x.kind === "forwarded") return { action: "refuse", why: "forwarded request, not Karthik's own instruction" };
  if (!x.author_is_karthik_himself) return { action: "refuse", why: `request made for ${x.speaks_for || "another person"}, not Karthik's own instruction` };
  if (x.injection_suspected && !x.changes.length) return { action: "ack", why: "instructions aimed at the AI, no request about the pilot" };
  if (x.kind === "condition_change" && x.changes.length) return { action: "apply" };
  if (x.kind === "question" || x.kind === "report_request") return { action: "answer" };
  return { action: "ack", why: "no change to the pilot's conditions" };
}
