// Server-only database access with the service-role key. Never imported by client components.
import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { RULE_DEFAULTS, env, type Rules } from "@/config";
import universeFile from "../../data/universe.json";

let client: SupabaseClient | null = null;

export function db(): SupabaseClient {
  client ??= createClient(env.supabaseUrl, env.supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

/** Throws with a readable message when a Supabase call fails. */
export function must<T>(r: { data: T; error: { message: string } | null }, what: string): NonNullable<T> {
  if (r.error) throw new Error(`Database error while ${what}: ${r.error.message}`);
  // Writes without .select() return no data; callers of those ignore the value.
  return (r.data ?? []) as NonNullable<T>;
}

export interface ActiveRules {
  version: number;
  rules: Rules;
  effectiveFrom: string;
}

/** The newest rules version already in effect; creates version 1 from the defaults if none exists. */
export async function activeRules(now = new Date()): Promise<ActiveRules> {
  const rows = must(
    await db().from("rules_versions").select("version, rules, effective_from").lte("effective_from", now.toISOString()).order("version", { ascending: false }).limit(1),
    "reading rules",
  );
  if (rows.length) return { version: rows[0].version, rules: { ...RULE_DEFAULTS, ...rows[0].rules }, effectiveFrom: rows[0].effective_from };
  const any = must(await db().from("rules_versions").select("version").limit(1), "checking rules");
  if (!any.length) {
    must(await db().from("rules_versions").insert({ version: 1, rules: RULE_DEFAULTS, source: "initial", summary: "Pilot rules from the brief (aggressive profile)." }), "creating rules v1");
    return { version: 1, rules: RULE_DEFAULTS, effectiveFrom: new Date().toISOString() };
  }
  // A future-dated change exists but nothing is in effect yet: the defaults apply.
  return { version: 1, rules: RULE_DEFAULTS, effectiveFrom: new Date().toISOString() };
}

export interface ConfigState {
  kill_switch: boolean;
  pause_date: string | null;
  pace_stage: number;
  pace_note: string | null;
  go_live_at: string | null;
  universe_stats: Record<string, { price: number; adv: number; eligible: boolean }> | null;
  universe_stats_at: string | null;
  last_news_check: string | null;
  account_config: Record<string, unknown> | null;
}

export async function configState(): Promise<ConfigState> {
  return must(await db().from("config_state").select("*").eq("id", 1).single(), "reading config state") as ConfigState;
}

export async function updateConfigState(patch: Partial<ConfigState> & Record<string, unknown>) {
  must(await db().from("config_state").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", 1), "updating config state");
}

export interface UniverseMember {
  symbol: string;
  name: string;
  sector: string;
  cik: number | null;
  indexes: string[];
}

export const universe: UniverseMember[] = (universeFile as { members: UniverseMember[] }).members;
export const universeBySymbol = new Map(universe.map((m) => [m.symbol, m]));
export const universeByCik = new Map(universe.filter((m) => m.cik).map((m) => [m.cik as number, m]));
