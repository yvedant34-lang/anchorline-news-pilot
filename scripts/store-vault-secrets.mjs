// Copies PUBLIC_BASE_URL and CRON_SECRET from .env.local into Supabase Vault through a
// service-role-only function, so the secret is never typed into SQL or printed.
// Run: node --env-file=.env.local scripts/store-vault-secrets.mjs
import { createClient } from "@supabase/supabase-js";

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
for (const [name, value] of [["app_base_url", process.env.PUBLIC_BASE_URL], ["cron_secret", process.env.CRON_SECRET]]) {
  if (!value) throw new Error(`missing value for ${name}`);
  const { error } = await db.rpc("upsert_vault_secret", { p_name: name, p_value: value });
  if (error) throw new Error(`${name}: ${error.message}`);
  console.log(`stored ${name}`);
}
