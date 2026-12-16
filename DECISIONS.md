# Design decisions and trade-offs

- **Sources and trust.** EDGAR filings are primary documents (trust 0.85); press releases come from the company (0.75); Benzinga is fast but often secondary (0.60). Trust is a Beta posterior updated after every closed trade with weight 4, so one lucky trade cannot swing it.
- **Event types.** A fixed list (earnings beat and raise, guidance raise, acquisition target, contract win, approval…). Routine news, lawsuits and executive departures are never long entries. Analyst rating changes are capped below the bar because they rarely carry new information.
- **Score bar.** 55 by default; from Thursday a pace manager may lower it to 45 if the pilot is behind its 20-trade target. Every lowering is logged.
- **Sizing.** 9.5% target, just under the 10% cap so price moves do not breach it immediately; scaled down for low-trust sources; never below the 5% cash floor.
- **Exits.** Bracket order on entry, stop and target re-set from the actual fill, trailing stop after +5%, news-based exit review, and a hard time exit by 3:45 pm ET on day 3.
- **Scheduling.** Supabase pg_cron + pg_net call the Vercel jobs instead of Vercel Cron (Hobby allows only daily crons). A lease lock (`acquire_lock`/`release_lock`) stops overlapping runs; each job has a 270 s budget and saves progress.
- **Gemini reliability.** Each call is cut at 25 s; a model that times out or returns 503 rests for 10 minutes and the call falls back to Flash-Lite.
- **Email verification.** Only `squad_1@pg27.mesaschool.co` with DKIM or SPF pass is acted on; bodies from other senders are never stored, read by the model, replied to or marked read. Gmail SMTP/IMAP with an app password, as the brief requires.
- **Limit radar.** Lets the investment head set limits visually, but writes an email rather than changing anything itself, so the verified-email rule stays the only way to change the pilot.
- **Charts.** Recharts: declarative, small, and good enough for one line chart with trade marks.
- **Design.** The team supplied an Auros-style design file (deep teal, white headings, pink statistics). It replaces the brief's light liquid-glass system; gains and losses use aqua and lavender from that palette, always with an arrow and a sign.
- **Sectors.** Stocks without a GICS sector in the universe file count as "Unclassified" for the 40% sector cap.
