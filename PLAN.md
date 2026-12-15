# PLAN: Anchorline news-driven trading pilot

Written Tue 15 Dec 2026, 3:15 pm IST. Go-live target: 8:00 pm IST (9:30 am ET). Entries start 9:45 am ET.

## Where we stand

- **We are behind.** Phase 1 was due 2:00 am and phase 2 was due 2:00 pm today. Nothing is built. About 4 h 45 min remain before the open.
- What works now: GitHub CLI logged in (`yvedant34-lang`, repo scope). Vercel CLI logged in (`yvedant34-5114`, Hobby, no team). Supabase is reachable through the connected Supabase tools (the CLI is not logged in). Node 22.
- **Gemini key:** it lists models. Both models in the brief exist: `gemini-3.8-flash` and `gemini-3.5-flash-lite`. One test call returned 200. Others returned 404 with an empty body, and one returned 503 ("high demand"). I'll test again from the deployed app. The code falls back from `gemini-3.8-flash` to `gemini-3.5-flash` on a 503 or 404.
- **Not yet verified:** free-tier rate limits and list prices for these two models. I'll read them from the Gemini docs during phase 1 and put them in `config.ts`.

## Proposed cut to make 8:00 pm (please confirm)

| Must work at 8:00 pm IST | Moved to Wed/Thu |
|---|---|
| SEC EDGAR 8-K/6-K feed and Alpaca News (Benzinga) | Press-release RSS (GlobeNewswire, PR Newswire, Business Wire), added Wed |
| Triage, decision, score, chase check, one order gate | "Anand's way" shadow calculation (Wed, worked out from stored candidates) |
| Bracket entries, leg re-set, 5-min unfilled cancel, day-3 time exit, trailing stop, drift trim, kill switch, daily pause | Pace manager tuning (the logic ships tonight; it only acts from Wed close) |
| pg_cron schedule, advisory locks, `runs` log | Family and Anand views, liquid glass, motion (Thu) |
| Inbox reader with Karthik verification and rule changes (needed before graders email) | Final report template (Fri) |
| Daily report email, go-live email | |
| Plain Karthik page: trades, reasons, links, candidates, runs (graders need a link that opens) | |

**Fallback if 8:00 pm slips:** go live at the first cycle after the checklist passes, for example 10:00 pm IST. We still trade on Tuesday. Day 3 for a Tuesday entry is Thursday, so Friday's forced close is not affected.

## Architecture

```
Supabase pg_cron + pg_net ──POST + CRON_SECRET──▶ Vercel route /api/jobs/[job] (Node, iad1, ≤300 s)
                                                     │  advisory lock, then a runs row
  Alpaca paper REST (orders, positions, clock, calendar, bars, news) ◀┤
  SEC EDGAR Atom + submissions JSON ◀──────────────────────────────────┤
  Gemini (triage: 3.5-flash-lite, decision: 3.8-flash) ◀── public news text only
  Gmail SMTP 465 / IMAP 993 (app password) ◀───────────────────────────┘
Supabase Postgres (state, mirror of Alpaca) ──Realtime──▶ Next.js dashboard (reads via server routes)
```

- **Region:** Vercel functions in `iad1`, Supabase project in `us-east-1`. Both are near Alpaca (US East).
- **Charts:** Recharts. It's quicker to build in the time we have, supports line plus scatter dots for trade markers, and animates between datasets. visx gives finer control but would take days we don't have.
- **Source of truth:** Alpaca. Each cycle syncs orders, fills and positions into `orders` and `trades`.
- **Rule changes mid-pilot (your ask):** each rule change creates a new `rules_versions` row. Every cycle runs a compliance pass against the newest version, in this order:
  1. Cancel pending entries that no longer comply.
  2. Trim or exit positions that break a new cap, an exclusion or a hold limit.
  3. Re-set stop and target legs if their percentages changed.

  Each action is recorded with the rule version and the email quote that caused it.

## Folder layout

```
anchorline-news-pilot/
  PLAN.md  README.md  DECISIONS.md  .env.example
  supabase/migrations/   0001_schema.sql  0002_seed.sql  0003_cron.sql
  data/universe.json     S&P 500 + Nasdaq-100 with GICS sector (source and date recorded)
  src/config.ts          every rule value; hard limits are separate and cannot be changed
  src/lib/alpaca.ts      typed fetch wrappers (refuse to run unless the URL is paper-api)
  src/lib/gemini.ts      triage and decision, zod-validated, token/cost logging to ai_calls
  src/lib/news/          edgar.ts  alpaca-news.ts  prefilter.ts  cluster.ts
  src/lib/gate.ts        submitThroughGate: pure checks, no network
  src/lib/sizing.ts  exits.ts  trust.ts  pace.ts  calendar.ts
  src/lib/mail/          send.ts  inbox.ts  verify.ts  rulechange.ts  templates.ts
  src/lib/db.ts  lock.ts  runs.ts
  src/jobs/              preflight preopen report cycle exits close_day inbox final_report health
  src/app/api/jobs/[job]/route.ts   one route; checks CRON_SECRET, then dispatches
  src/app/api/data/...              read routes for the dashboard (service key stays on the server)
  src/app/(views)/karthik  family  anand  page.tsx
  tests/                 gate sizing exits mail trust pace (Vitest)
```

## Phases (revised times, IST, today unless stated)

1. **Setup**, 3:30 to 4:30 pm.
   - Create the public GitHub repo and push.
   - Create the Supabase project in us-east-1 and run migrations. Enable pg_cron and pg_net. Put the base URL and CRON_SECRET in Vault.
   - Link Vercel and set its environment variables.
   - Set the Alpaca account to cash-only and no shorting, read the setting back, and check the account is clean.
   - Run the SMTP test email from the deployed app.
2. **Engine**, 4:30 to 6:45 pm: news, decision, gate, orders, exits, sync, close_day, trust. Gate, sizing and exit tests.
3. **Emails**, in parallel with phase 2: report, inbox, verification, rule-change apply and reply. Mail tests.
4. **Dry run**, 6:45 to 7:45 pm.
   - Run `preopen` and cycles with `DRY_RUN=true` on the graded account.
   - Do an order round-trip on the test account. The market is closed then, so this part can only be checked after 8:00 pm.
   - Send a test report. Then fill in the go-live checklist and give it to you.
5. **Go-live**, 8:00 pm, after your yes.
6. **Wed:** dashboard data layer, full Karthik view, press-release feeds, Anand's way.
7. **Thu:** family and Anand views, design system, liquid glass, motion, slop audit, docs.

## Open questions and what I need from you

1. **Email address.** The brief says `piyush_agrawal@`. You said `vedant_yadav@pg27.mesaschool.co`, so I'll use yours everywhere: sending, reading, the SEC User-Agent and the README. Please confirm.
2. **Gmail app password** for `vedant_yadav@pg27.mesaschool.co`.
   - Create it at https://myaccount.google.com/apppasswords (2-Step Verification must be on).
   - If the school blocks app passwords or IMAP, tell me and I'll stop on email rather than work around it.
3. **Alpaca secret key.** You sent only the key ID (`PK6G…`; "PK" means paper). I also need its secret.
   - Please also send a **second** paper account's key pair for testing. The graded account must hold only pilot trades.
4. **Is the graded account clean?** The window opened Mon 14 Dec. If it has positions or orders, I'll stop and tell you.
5. **Supabase free-tier slot.** Your org already has 2 active projects (`basil-brass-headcount`, `athanni-crm`). The free plan normally allows 2 active.
   - Pause one so I can create `anchorline-news-pilot` for free (my recommendation), or
   - accept a cost for a third project. I'll show the exact cost before creating it.
6. **Cut list above.** Is it OK, or is there anything you want kept for tonight?
7. **Where to send keys.** Paste them in your next message and I'll write them only to `.env.local` (gitignored) and to Vercel/Supabase secrets. They will never be committed, logged or put in a URL.
   - The Gemini key is already in this chat history. Please rotate it after the pilot. If you rotate it sooner, send me the new one.
8. **Daily report today (Tue, 7:30 pm IST).** The brief skips Monday's report. Tonight's report would go out before go-live. I suggest sending it anyway, saying the system goes live tonight and has no trades yet. Please confirm.

## Optional connectors that would help

- **Gmail connector signed in as the school address.** This would let me confirm the test and report emails arrived, and read the reply threads during the dry run. The system itself still uses SMTP/IMAP. Only connect it if you're comfortable with me reading that inbox; the same privacy rules apply.
- Nothing else is required. Supabase, Vercel and GitHub are already connected.
