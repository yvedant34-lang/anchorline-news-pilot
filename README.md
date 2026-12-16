# Anchorline news pilot

A system that trades US stocks on company news, by itself, in an Alpaca **paper** account ($100,000 of practice money; no real money), with a dashboard that explains every trade. Built for the Anchorline Capital case (MESA, Term 2 end-term). The 14 client families are fictional.

**Live:** https://anchorline-news-pilot-lovat.vercel.app · Investment head `/karthik` · Families `/family` · Owner `/anand`

## What it does, in six lines
1. Every 5 minutes in US market hours it reads SEC EDGAR filings (8-K, 6-K) and Alpaca/Benzinga news for about 150 large US stocks.
2. Gemini 3.5 Flash-Lite drops routine items; Gemini 3.8 Flash classifies the event and gives a confidence, a direction and a quoted reason from the text.
3. Score = confidence × source trust × event prior. Only scores of 55 or more become buy candidates.
4. A coded order gate (paper URL, cash only, 10% per stock, 40% per sector, 5% cash floor, price not already up 7%) approves or refuses every order.
5. Each buy is a bracket order: stop 5% below and target 10% above the fill; every position is sold within 3 trading days, by 3:45 pm ET on day 3.
6. After each closed trade, the source's trust and the event type's prior are updated (Beta, weight 4).

## Where to look
- **Each trade's reason and news link:** `/karthik` → Trades. Rejected candidates and why: Decisions not taken.
- **Alpaca order IDs:** each order's `client_order_id` is `ANC-<trade id>-entry`, `-exit`, `-trim` or `-oco`, so every order in the paper account maps to a trade here.
- **Guardrails:** `/karthik` → Guardrails (each limit drawn as a bar) and the limit radar.

## Rules (aggressive profile, `src/config.ts`)
New positions 9.5% of the portfolio, cap 10%; stop 5%, target 10%, trail after +5%; hold up to 3 trading days; cash at least 5%; sector cap 40%; up to 10 positions; minimum score 55 (pace manager may lower to 45 from Thursday); daily pause at −5%; kill switch at −12% from $100,000. No margin, no short selling, paper URL only. The profile is aggressive because the pilot needs at least 20 completed trades in five days; the caps stop one bad call from doing serious damage.

## Email
Sends from and reads the pilot's school address over Gmail SMTP (465) and IMAP (993), polled every 10 minutes. Only mail from `squad_1@pg27.mesaschool.co` that passes DKIM or SPF is read in full, sent to Gemini and acted on; changes are bounded (`RULE_BOUNDS`), versioned (Rules v2, v3…), applied to open trades, and confirmed by reply. Mail from anyone else is logged with sender, subject and time only, never replied to, never marked read. The system emails only `squad_1@pg27.mesaschool.co`: the connection test, go-live, the daily report at 7:30 pm IST, replies, and the final report. The limit radar writes such an email; the web page itself cannot change a limit.

## Schedule (Supabase pg_cron → Vercel, UTC)
preflight 13:00 · preopen 13:30 · report 14:00 · cycle every 5 min 14:00–20:55 · exits 20:40 · close_day 21:15 · inbox every 10 min · health daily · final report 19 Dec 03:30. Each job is a POST with a shared secret and finishes inside Vercel's 300 s limit.

## Sources and models
SEC EDGAR (trust 0.85), press releases via GlobeNewswire / PR Newswire / Business Wire links in the news feed (0.75), Alpaca News API from Benzinga (0.60). Models: `gemini-3.5-flash-lite` (triage, and fallback when Flash is overloaded) and `gemini-3.8-flash` (decisions), free tier; only public news text is sent.

## Costs
Vercel Hobby $0, Supabase free $0, Alpaca paper $0, Gemini free tier $0. The dashboard shows what the same tokens would cost at list price (about $0.17 for a full day).

## Security
No secret is in this repository or its history; all keys live in `.env.local` (git-ignored) and Vercel environment variables. Job endpoints refuse calls without the secret. The service-role key never reaches the browser.

## Known limitations
- Press-release RSS feeds are not polled directly; press releases arrive through the Alpaca/Benzinga feed and are labelled by their source link.
- "Anand's way" (the all-in shadow line) is not yet computed.
- The visual design follows the design file the team supplied (deep teal, Auros style) instead of the brief's light "liquid glass" system.
- Few news items clear the score bar of 55 with the brief's trust and prior values, so reaching 20 trades depends on the news flow and the Thursday pace manager.

## Run locally
`npm install`, copy `.env.example` to `.env.local` and fill it, `npm run dev`. Tests: `npx vitest run`.

## Demo
- Video walkthrough with the final live test: [`docs/anchorline-demo.webm`](docs/anchorline-demo.webm)
- Raw output of the final live test: [`docs/final-live-test.txt`](docs/final-live-test.txt)
