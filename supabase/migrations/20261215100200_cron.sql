-- Schedules every job with pg_cron + pg_net. Each job POSTs to the Vercel route with the cron
-- secret. The base URL and secret live in Supabase Vault (names: app_base_url, cron_secret),
-- created outside this file so no secret is ever in the repository.
-- All times UTC; December is EST (UTC-5) and IST is UTC+5:30.

create or replace function call_job(p_job text) returns bigint
language plpgsql security definer set search_path = public, extensions as $$
declare
  base text := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url');
  secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret');
begin
  return net.http_post(
    url := base || '/api/jobs/' || p_job,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 295000
  );
end $$;
revoke execute on function call_job(text) from public, anon, authenticated;

select cron.schedule('preflight',    '0 13 * * 1-5',      $$ select call_job('preflight') $$);   -- 6:30 pm IST
select cron.schedule('preopen',      '30 13 * * 1-5',     $$ select call_job('preopen') $$);     -- 7:00 pm IST
select cron.schedule('report',       '0 14 * * 1-5',      $$ select call_job('report') $$);      -- 7:30 pm IST
select cron.schedule('cycle',        '*/5 14-20 * * 1-5', $$ select call_job('cycle') $$);       -- every 5 min, 7:30 pm to 2:25 am IST
select cron.schedule('exits',        '40 20 * * 1-5',     $$ select call_job('exits') $$);       -- 3:40 pm ET
select cron.schedule('close_day',    '15 21 * * 1-5',     $$ select call_job('close_day') $$);   -- 4:15 pm ET
select cron.schedule('inbox',        '*/10 * * * *',      $$ select call_job('inbox') $$);       -- every 10 min
select cron.schedule('final_report', '30 3 19 12 *',      $$ select call_job('final_report') $$); -- Sat 19 Dec, 9:00 am IST
select cron.schedule('health',       '0 6 * * *',         $$ select call_job('health') $$);      -- 11:30 am IST

-- Karthik may move the report time by email; the app calls this to reschedule.
create or replace function set_report_schedule(p_cron text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform cron.alter_job((select jobid from cron.job where jobname = 'report'), schedule := p_cron);
end $$;
revoke execute on function set_report_schedule(text) from public, anon, authenticated;

-- Lets the setup script store app_base_url and cron_secret in Vault with the service-role key,
-- so the secret travels from .env.local to Vault without being written into SQL or the repo.
create or replace function upsert_vault_secret(p_name text, p_value text) returns void
language plpgsql security definer set search_path = public, vault as $$
declare v_id uuid;
begin
  select id into v_id from vault.secrets where name = p_name;
  if v_id is null then perform vault.create_secret(p_value, p_name);
  else perform vault.update_secret(v_id, p_value, p_name);
  end if;
end $$;
revoke execute on function upsert_vault_secret(text, text) from public, anon, authenticated;
grant execute on function upsert_vault_secret(text, text) to service_role;
grant execute on function set_report_schedule(text) to service_role;

-- Only the server (service role) may call the lock and trade-id helpers.
revoke execute on function acquire_lock(text, uuid, int) from public;
revoke execute on function release_lock(text, uuid) from public;
revoke execute on function next_trade_id() from public;
grant execute on function acquire_lock(text, uuid, int) to service_role;
grant execute on function release_lock(text, uuid) to service_role;
grant execute on function next_trade_id() to service_role;
