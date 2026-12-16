// Order round-trip test on the SECOND paper account only (TEST_ALPACA_* keys). Never the graded account.
// Run: node --env-file=.env.local node_modules/.bin/tsx --conditions=react-server scripts/test-orders.ts closed|open
import * as A from "@/lib/alpaca";

const phase = process.argv[2];
const c: A.AlpacaCreds = {
  keyId: process.env.TEST_ALPACA_KEY_ID ?? "",
  secret: process.env.TEST_ALPACA_SECRET_KEY ?? "",
  baseUrl: "https://paper-api.alpaca.markets",
};
if (!c.keyId || c.keyId === process.env.ALPACA_KEY_ID) throw new Error("Refusing: test keys missing or equal to the graded keys.");

const SYMBOL = "F";
const tag = `TEST-${Date.now().toString(36)}`;
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const acct = await A.getAccount(c);
log("account", acct.account_number, "equity", acct.equity);
const snap = (await A.getSnapshots(c, [SYMBOL]))[SYMBOL];
const ref = snap.latestQuote?.ap || snap.latestTrade?.p || snap.dailyBar?.c;
log(SYMBOL, "reference price", ref);

if (phase === "closed") {
  // Unfillable limit (half the price): checks the bracket shape, lookup by client id, and cancel.
  const limit = Math.round(ref * 0.5 * 100) / 100;
  const o = await A.submitBracketEntry(c, { symbol: SYMBOL, qty: 1, limitPrice: limit, takeProfit: limit * 1.1, stopLoss: limit * 0.95, clientOrderId: `${tag}-entry` } as A.BracketEntry);
  log("submitted", o.status, o.order_class, "legs", o.legs?.map((l) => `${l.type}:${l.status}`).join(","));
  const byId = await A.getOrderByClientId(c, `${tag}-entry`);
  log("lookup by client id", byId.id === o.id ? "ok" : "MISMATCH");
  const ok = await A.cancelAndConfirm(c, [o.id]);
  log("cancel confirmed", ok, (await A.getOrder(c, o.id)).status);
} else if (phase === "open") {
  const limit = Math.round(ref * 1.003 * 100) / 100;
  const o = await A.submitBracketEntry(c, { symbol: SYMBOL, qty: 1, limitPrice: limit, takeProfit: limit * 1.1, stopLoss: limit * 0.95, clientOrderId: `${tag}-entry` } as A.BracketEntry);
  log("entry", o.status);
  let filled: A.Order | null = null;
  for (let i = 0; i < 40 && !filled; i++) {
    const cur = await A.getOrder(c, o.id);
    if (cur.status === "filled") filled = cur;
    else await sleep(1500);
  }
  if (!filled) { await A.cancelAndConfirm(c, [o.id]); throw new Error("entry did not fill in 60 s; cancelled"); }
  const fill = Number(filled.filled_avg_price);
  log("filled at", fill, "legs", filled.legs?.map((l) => `${l.type}:${l.status}`).join(","));
  for (const leg of filled.legs ?? []) {
    const patch = leg.type === "limit" ? { limit_price: fill * 1.1 } : { stop_price: fill * 0.95 };
    const r = await A.replaceOrder(c, leg.id, patch);
    log("re-set leg", leg.type, "new id", r.id !== leg.id ? "new" : "same", r.status);
  }
  const fresh = await A.getOrder(c, o.id);
  const open = (await A.listOrders(c, "open")).flatMap((x) => [x, ...(x.legs ?? [])]).filter((x) => x.symbol === SYMBOL && A.isOpenStatus(x.status)).map((x) => x.id);
  log("open protective orders", open.length, "parent", fresh.status);
  const cancelled = await A.cancelAndConfirm(c, open);
  log("legs cancelled", cancelled);
  const sell = await A.submitMarketSell(c, SYMBOL, 1, `${tag}-exit`);
  for (let i = 0; i < 40; i++) {
    const s = await A.getOrder(c, sell.id);
    if (s.status === "filled") { log("sold at", s.filled_avg_price); break; }
    await sleep(1500);
  }
  const pos = (await A.listPositions(c)).filter((p) => p.symbol === SYMBOL);
  log("position left", pos.length ? pos[0].qty : 0);
} else {
  throw new Error("phase must be closed or open");
}
