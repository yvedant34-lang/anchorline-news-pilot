# Anchorline news pilot

A system that trades US stocks on company news, by itself, in an Alpaca **paper** account ($100,000 of practice money, no real money), and a dashboard that explains every trade. Built for the Anchorline Capital case (MESA, Term 2 end-term).

- Live dashboard: https://anchorline-news-pilot-lovat.vercel.app (investment head view: /karthik)
- Every trade: Karthik view, section "Trades". Each row opens the news link, the reason, the quote from the source, the fills and the Alpaca order IDs.
- Alpaca order IDs: each order's `client_order_id` is `ANC-<trade id>-entry`, `-exit`, `-trim`, or `-oco` (re-placed stop and target), so every order in the paper account points back to a trade here.

The full guide for graders (rules, sources, models, email handling, costs, limitations) is completed on Thursday 17 December. The 14 client families are fictional.
