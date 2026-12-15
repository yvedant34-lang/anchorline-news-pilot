// Is this email really from Karthik's address? Pure functions over raw header text.
import { MAIL } from "@/config";

/** Unfolded header lines, in the order they appear (top first). */
export function headerLines(rawHeaders: string): string[] {
  return rawHeaders.replace(/\r\n/g, "\n").split("\n\n")[0].replace(/\n[ \t]+/g, " ").split("\n").filter(Boolean);
}

export function headerValues(rawHeaders: string, name: string): string[] {
  const prefix = name.toLowerCase() + ":";
  return headerLines(rawHeaders).filter((l) => l.toLowerCase().startsWith(prefix)).map((l) => l.slice(prefix.length).trim());
}

/** The bare addresses in a From header. A display name never counts, only the address. */
export function fromAddresses(fromHeader: string): string[] {
  const angle = [...fromHeader.matchAll(/<([^>]+)>/g)].map((m) => m[1]);
  const list = angle.length ? angle : fromHeader.split(",").map((s) => s.trim());
  return list.map((a) => a.trim().toLowerCase()).filter((a) => a.includes("@"));
}

export interface Verification {
  isKarthik: boolean;
  addressMatches: boolean;
  detail: string;
}

/**
 * From must be exactly Karthik's address, and the topmost Authentication-Results header (the one
 * Gmail's own receiving server adds; anything below it could have been written by the sender)
 * must show dkim=pass or spf=pass for his domain.
 */
export function verifyKarthik(rawHeaders: string): Verification {
  const froms = headerValues(rawHeaders, "from");
  const addrs = froms.flatMap(fromAddresses);
  const addressMatches = froms.length === 1 && addrs.length === 1 && addrs[0] === MAIL.karthik;
  if (!addressMatches) {
    return { isKarthik: false, addressMatches, detail: `From address is ${addrs.join(", ") || "missing"}, not ${MAIL.karthik}.` };
  }
  const ar = headerValues(rawHeaders, "authentication-results")[0];
  if (!ar) return { isKarthik: false, addressMatches, detail: "No Authentication-Results header from the receiving server." };
  if (!/^mx\.google\.com\b/i.test(ar)) return { isKarthik: false, addressMatches, detail: "Topmost Authentication-Results was not added by mx.google.com." };

  const domain = MAIL.karthikDomain.replace(/\./g, "\\.");
  const dkim = new RegExp(`dkim=pass[^;]*header\\.(i=[^\\s;]*@|d=)${domain}\\b`, "i").test(ar);
  const spf = new RegExp(`spf=pass[^;]*smtp\\.mailfrom=[^\\s;]*@?${domain}\\b`, "i").test(ar);
  if (dkim || spf) return { isKarthik: true, addressMatches, detail: `${dkim ? "dkim=pass" : ""}${dkim && spf ? ", " : ""}${spf ? "spf=pass" : ""} for ${MAIL.karthikDomain}.` };
  return { isKarthik: false, addressMatches, detail: "Neither DKIM nor SPF passed for the sender's domain (possible spoof)." };
}

const PILOT_WORDS = /\b(pilot|anchorline|trade|trades|trading|position|portfolio|stop|cap|limit|rule|rules|buy|sell|karthik|anand|stock|shares|api key|keys|password)\b/i;

/** For other senders only the subject is read: does it look like it asks for something about the pilot? */
export function subjectLooksPilotRelated(subject: string): boolean {
  return PILOT_WORDS.test(subject);
}

export function isForwarded(subject: string, body: string): boolean {
  return /^\s*(fwd?|fw)\s*:/i.test(subject) || /-{5,}\s*Forwarded message\s*-{5,}|Begin forwarded message:/i.test(body);
}
