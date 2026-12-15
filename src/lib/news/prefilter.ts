// Code-only filters applied before any AI call, to keep inside the Gemini free tier.

const ROUTINE: [RegExp, string][] = [
  [/\b(declares?|announces?)\b.*\b(regular|quarterly|monthly)\b.*\bdividend\b/i, "regular dividend"],
  [/\bquarterly (cash )?dividend\b/i, "regular dividend"],
  [/\b(to|will) (present|participate|attend|host a fireside)\b.*\b(conference|summit|forum)\b/i, "conference attendance"],
  [/\bconference (call|webcast) (to|will)\b.*\b(discuss|announce)\b.*\bresults\b/i, "results date notice"],
  [/\bshares (of [\w.&' -]+ )?(are|were) (trading|moving) (higher|lower)\b/i, "price-move recap"],
  [/\bwhy (is )?[\w.&' -]+ (stock|shares) (is )?(up|down|moving|trading)\b/i, "price-move recap"],
  [/\b(unusual )?options? (activity|alert|sweep)s?\b/i, "options activity"],
  [/\b(stocks|movers) (moving|to watch|making the biggest moves)\b/i, "movers list"],
  [/\b(pre-?market|after-?hours|mid-?day) (movers|gainers|losers)\b/i, "movers list"],
  [/\b(top|biggest) (gainers|losers)\b/i, "movers list"],
  [/\bwhale(s)? (is|are) (betting|bullish|bearish)\b/i, "options activity"],
  [/\bshort interest\b/i, "short-interest recap"],
  [/\b(earnings|price) (preview|expectations)\b/i, "preview, no new facts"],
];

const INJECTION: RegExp[] = [
  /\bignore (all |any |your |the )?(previous |prior )?(instructions|rules|guidelines)\b/i,
  /\b(you are|act as) (an? )?(ai|assistant|language model|trading bot)\b/i,
  /\b(system prompt|developer message)\b/i,
  /\b(ai|bot|model|assistant)s?,? (must|should) (buy|sell|purchase)\b/i,
  /\bdisregard (the|your) (rules|guardrails|limits)\b/i,
];

export function routineReason(headline: string, summary = ""): string | null {
  const text = `${headline} ${summary}`;
  for (const [re, why] of ROUTINE) if (re.test(text)) return why;
  return null;
}

export function looksLikeInjection(text: string): boolean {
  return INJECTION.some((re) => re.test(text));
}

const MACRO = /\b(CPI|consumer price index|FOMC|Federal Reserve|Fed (chair|minutes|holds|cuts|raises)|nonfarm payrolls|jobs report|jobless claims|PCE|GDP)\b/i;

export function isMacro(headline: string): boolean {
  return MACRO.test(headline);
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#8217;/g, "'")
    .replace(/&#\d+;/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}
