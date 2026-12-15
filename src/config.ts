// Every rule value lives here. Rules in RULE_DEFAULTS can be changed by a verified email from
// Karthik (a new rules_versions row); HARD_LIMITS can never be changed by anyone.

export const HARD_LIMITS = {
  paperBaseUrl: "https://paper-api.alpaca.markets",
  dataBaseUrl: "https://data.alpaca.markets",
  maxMarginMultiplier: "1",
  noShorting: true,
  longOnly: true,
  requireNewsLink: true,
  startingEquity: 100_000,
} as const;

export const PILOT = {
  firstDay: "2026-12-14",
  lastDay: "2026-12-18",
  finalReportAt: "2026-12-19T03:30:00Z",
  completedTradesNeeded: 20,
  paceTarget: 22,
} as const;

export const MAIL = {
  karthik: "squad_1@pg27.mesaschool.co",
  karthikDomain: "pg27.mesaschool.co",
  smtpHost: "smtp.gmail.com",
  smtpPort: 465,
  imapHost: "imap.gmail.com",
  imapPort: 993,
} as const;

export const MODELS = {
  triage: "gemini-3.5-flash-lite",
  decision: "gemini-3.8-flash",
  // When 3.8 Flash is overloaded (503) the decision falls back to the cheaper model.
  decisionFallback: "gemini-3.5-flash-lite",
  // List prices per 1M tokens (ai.google.dev pricing page, read 15 Dec 2026). The free tier
  // charges nothing; the dashboard shows what the same tokens would cost on the paid tier.
  priceUsdPerMTok: {
    "gemini-3.8-flash": { in: 0.75, out: 3.75 },
    "gemini-3.5-flash-lite": { in: 0.3, out: 2.5 },
  } as Record<string, { in: number; out: number }>,
  maxDecisionsPerCycle: 6,
  triageBatchSize: 20,
} as const;

export interface Rules {
  target_position_pct: number;
  max_position_pct: number;
  stop_loss_pct: number;
  take_profit_pct: number;
  trail_trigger_pct: number;
  trail_pct: number;
  max_hold_days: number;
  cash_reserve_pct: number;
  sector_cap_pct: number;
  max_positions: number;
  min_score: number;
  min_score_floor: number;
  chase_max_pct: number;
  daily_pause_pct: number;
  kill_switch_pct: number;
  excluded_sectors: string[];
  excluded_symbols: string[];
  allowed_universe: string[] | null;
  report_time_ist: string;
  trading_paused: boolean;
  entry_not_before_et: string;
  exit_by_et: string;
  friday_no_entries_after_et: string;
  unfilled_cancel_minutes: number;
  limit_buffer_pct: number;
  min_price: number;
  min_adv_usd: number;
  news_exit_min_confidence: number;
}

export const RULE_DEFAULTS: Rules = {
  target_position_pct: 9.5,
  max_position_pct: 10,
  stop_loss_pct: 5,
  take_profit_pct: 10,
  trail_trigger_pct: 5,
  trail_pct: 4,
  max_hold_days: 3,
  cash_reserve_pct: 5,
  sector_cap_pct: 40,
  max_positions: 10,
  min_score: 55,
  min_score_floor: 45,
  chase_max_pct: 7,
  daily_pause_pct: 5,
  kill_switch_pct: 12,
  excluded_sectors: [],
  excluded_symbols: [],
  allowed_universe: null,
  report_time_ist: "19:30",
  trading_paused: false,
  entry_not_before_et: "09:45",
  exit_by_et: "15:45",
  friday_no_entries_after_et: "12:00",
  unfilled_cancel_minutes: 5,
  limit_buffer_pct: 0.3,
  min_price: 10,
  min_adv_usd: 50_000_000,
  news_exit_min_confidence: 60,
};

// Bounds a Karthik email may set. Anything outside is refused in the reply.
// The cash reserve can never go to zero: the account must never run out of cash.
export const RULE_BOUNDS: Partial<Record<keyof Rules, [number, number]>> = {
  max_position_pct: [1, 20],
  target_position_pct: [0.5, 20],
  stop_loss_pct: [1, 20],
  take_profit_pct: [1, 50],
  max_hold_days: [1, 5],
  cash_reserve_pct: [1, 90],
  sector_cap_pct: [5, 100],
  max_positions: [1, 20],
  min_score: [45, 100],
};

export const SIZING = {
  trustReference: 0.75,
  paceTargetPct: 7,
} as const;

export const LONG_EVENT_TYPES = [
  "earnings_beat_and_raise",
  "guidance_raise",
  "acquisition_target",
  "buyback_large",
  "special_dividend",
  "fda_approval_or_positive_trial",
  "major_contract",
  "index_inclusion",
  "analyst_upgrade",
] as const;

export const NEVER_LONG_EVENT_TYPES = [
  "guidance_cut",
  "earnings_miss",
  "offering_or_dilution",
  "regulatory_action",
  "lawsuit",
  "executive_departure",
  "acquirer",
  "regular_dividend",
  "routine",
] as const;

export const ALL_EVENT_TYPES = [...LONG_EVENT_TYPES, ...NEVER_LONG_EVENT_TYPES, "macro", "other"] as const;
export type EventType = (typeof ALL_EVENT_TYPES)[number];

export const SEC_USER_AGENT = "Anchorline pilot vedant_yadav@pg27.mesaschool.co";

export const env = {
  get alpacaKey() { return req("ALPACA_KEY_ID"); },
  get alpacaSecret() { return req("ALPACA_SECRET_KEY"); },
  get alpacaBaseUrl() { return process.env.ALPACA_BASE_URL ?? HARD_LIMITS.paperBaseUrl; },
  get geminiKey() { return req("GEMINI_API_KEY"); },
  get mailAddress() { return req("MAIL_ADDRESS"); },
  get mailPassword() { return req("MAIL_APP_PASSWORD"); },
  get supabaseUrl() { return req("NEXT_PUBLIC_SUPABASE_URL"); },
  get supabaseServiceKey() { return req("SUPABASE_SERVICE_ROLE_KEY"); },
  get cronSecret() { return req("CRON_SECRET"); },
  get dryRun() { return process.env.DRY_RUN !== "false"; },
  get tradingEnabled() { return process.env.TRADING_ENABLED === "true"; },
  get publicBaseUrl() { return process.env.PUBLIC_BASE_URL ?? ""; },
};

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}
