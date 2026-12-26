import http from "node:http";
import https from "node:https";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { endpoint } from "../dist/venue.js";
import { exchanges } from "../dist/index.js";

export const requests = [];
const random = () => randomBytes(32).toString("hex");
export function credentials() {
  for (const e of exchanges) {
    const prefix = e.toUpperCase();
    process.env[prefix + "_API_KEY"] = random();
    process.env[prefix + "_API_SECRET"] = random();
    process.env[prefix + "_API_PASSPHRASE"] = random();
  }
  process.env.HYPERLIQUID_PRIVATE_KEY = "0x" + random();
  delete process.env.HYPERLIQUID_ACCOUNT_ADDRESS;
  process.env.COINBASE_API_SECRET = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  }).privateKey.export({ format: "pem", type: "sec1" });
  process.env.COINBASE_PORTFOLIO_ID = random();
  process.env.HTX_ACCOUNT_ID = String(Date.now());
}
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const url = new URL(req.url, "http://127.0.0.1");
  const params = {
    ...Object.fromEntries(url.searchParams),
    ...(body.startsWith("{")
      ? JSON.parse(body)
      : Object.fromEntries(new URLSearchParams(body))),
  };
  const call = {
    path: url.pathname,
    params,
    method: req.method,
    headers: req.headers,
  };
  requests.push(call);
  res.setHeader("content-type", "application/json");
  if (fail === true || fail === req.method) {
    res.statusCode = 400;
    res.end(JSON.stringify({ message: process.env.BINANCE_API_SECRET }));
    return;
  }
  res.end(JSON.stringify(response(call)));
});
let fail = false;
export function failing(value) {
  fail = value;
}
export async function start() {
  https.request = () => {
    throw Error("External requests forbidden");
  };
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  credentials();
  delete process.env.VERCEL_AI_TRADING_LIVE;
}
export function stop() {
  server.close();
  server.closeAllConnections();
}
export function select(exchange, market = "spot") {
  endpoint.baseUrl =
    "http://127.0.0.1:" + server.address().port + "/" + exchange + "/" + market;
  requests.length = 0;
  const quote =
    exchange === "kraken" || (exchange === "coinbase" && market === "spot")
      ? "USD"
      : ["hyperliquid", "coinbase"].includes(exchange)
        ? "USDC"
        : "USDT";
  return { exchange, market, symbol: "BTC/" + quote };
}

function response({ path, params: p, method }) {
  const [, exchange, market] = path.split("/");
  const linear = market === "linear";
  const symbol = "BTCUSDT",
    last = "100",
    tick = "0.1",
    lot = "0.001",
    orderId = "12345";
  const bids = [
      ["99", "2"],
      ["98", "3"],
    ],
    asks = [
      ["101", "2"],
      ["102", "3"],
    ];
  const book = { bids, asks };
  const sizeBook = { bids: [["99", 2000]], asks: [["101", 2000]] };
  const matched = (re) => re.test(path);
  switch (exchange) {
    case "gateio":
      if (matched(/tickers/)) return [{ last }];
      if (matched(/order_book/))
        return linear
          ? { bids: [{ p: "99", s: 2000 }], asks: [{ p: "101", s: 2000 }] }
          : book;
      if (matched(/currency_pairs/))
        return { precision: 1, amount_precision: 3, min_quote_amount: "1" };
      if (matched(/contracts/))
        return {
          order_price_round: tick,
          order_size_min: 1,
          quanto_multiplier: lot,
          type: "direct",
        };
      return { id: orderId };
    case "kucoin": {
      let data = { orderId, clientOid: orderId };
      if (matched(/level1|ticker/)) data = { price: last };
      if (matched(/level2/)) data = linear ? sizeBook : book;
      if (matched(/symbols|contracts/))
        data = {
          tickSize: tick,
          lotSize: 1,
          multiplier: lot,
          priceIncrement: tick,
          baseIncrement: lot,
          minFunds: "1",
        };
      return { code: "200000", data };
    }
    case "coinbase":
      if (matched(/product_book/))
        return {
          pricebook: {
            bids: [{ price: "99", size: "2" }],
            asks: [{ price: "101", size: "2" }],
          },
        };
      if (matched(/products/))
        return {
          price: last,
          price_increment: tick,
          base_increment: lot,
          quote_min_size: "1",
        };
      if (matched(/cancel/))
        return { results: [{ success: true, order_id: orderId }] };
      return { success: true, success_response: { order_id: orderId } };
    case "hyperliquid": {
      const action = p.action?.type;
      if (action)
        return {
          status: "ok",
          response: {
            type: action,
            data: {
              statuses: [
                action === "order" ? { resting: { oid: 12345 } } : "success",
              ],
            },
          },
        };
      return (
        {
          allPerpMetas: [{ universe: [{ name: "BTC", szDecimals: 3 }] }],
          spotMeta: {
            tokens: [
              { index: 0, name: "USDC", szDecimals: 2 },
              { index: 1, name: "BTC", szDecimals: 3 },
            ],
            universe: [{ index: 1, tokens: [1, 0], name: "@1" }],
          },
          perpDexs: [null],
          recentTrades: [{ px: last }],
          l2Book: {
            levels: [[{ px: "99", sz: "2" }], [{ px: "101", sz: "2" }]],
          },
          userRole: { role: "user" },
          maxBuilderFee: 100,
          clearinghouseState: { assetPositions: [] },
          spotClearinghouseState: { balances: [] },
          openOrders: [],
        }[p.type] ?? {}
      );
    }
    case "kraken":
      if (linear)
        return {
          result: "success",
          ticker: { last },
          orderBook: book,
          instruments: [
            {
              symbol: "PF_XBTUSD",
              tickSize: tick,
              contractValueTradePrecision: 3,
            },
          ],
          sendStatus: { status: "placed" },
          cancelStatus: { status: "cancelled" },
        };
      return {
        error: [],
        result: matched(/public/)
          ? {
              XXBTZUSD: {
                ...book,
                c: [last],
                tick_size: tick,
                lot_decimals: 3,
                costmin: "1",
              },
            }
          : { txid: [orderId], count: 1 },
      };
    case "htx":
      return {
        status: "ok",
        tick: { ...(linear ? sizeBook : book), close: last },
        data: matched(/market-symbols/)
          ? [{ symbol: "btcusdt", pp: 1, ap: 3, minov: "1" }]
          : matched(/contract_info/)
            ? [{ price_tick: tick, contract_size: lot }]
            : linear
              ? { order_id: orderId, successes: orderId }
              : matched(/Cancel/)
                ? 1
                : orderId,
      };
    case "binance":
      if (matched(/exchangeInfo/))
        return {
          symbols: [
            {
              symbol,
              contractType: "PERPETUAL",
              filters: [
                { filterType: "PRICE_FILTER", tickSize: tick },
                { filterType: "LOT_SIZE", stepSize: lot, minQty: lot },
                { filterType: "MIN_NOTIONAL", minNotional: "1" },
              ],
            },
          ],
        };
      if (matched(/depth/)) return book;
      if (matched(/ticker/)) return { lastPrice: last };
      if (matched(/account/))
        return { balances: [], secret: process.env.BINANCE_API_SECRET };
      return { orderId };
    case "bybit":
      return {
        retCode: 0,
        result: {
          orderId,
          b: bids,
          a: asks,
          list: [
            {
              symbol,
              lastPrice: last,
              priceFilter: { tickSize: tick },
              lotSizeFilter: linear
                ? { qtyStep: lot, minNotionalValue: "1" }
                : { basePrecision: lot, minOrderAmt: "1" },
            },
          ],
        },
      };
    case "okx":
      return {
        code: "0",
        msg: "",
        data: [
          {
            last,
            ...(linear ? sizeBook : book),
            instId: linear ? "BTC-USDT-SWAP" : "BTC-USDT",
            ctType: "linear",
            ctValCcy: "BTC",
            ctVal: lot,
            tickSz: tick,
            lotSz: linear ? "1" : lot,
            sCode: "0",
            ordId: orderId,
          },
        ],
      };
    case "bitget":
      return {
        code: "00000",
        data: matched(/depth|orderbook/)
          ? { ...book, b: bids, a: asks }
          : matched(/market/)
            ? [
                {
                  symbol,
                  lastPrice: last,
                  lastPr: last,
                  pricePrecision: "1",
                  quantityPrecision: "3",
                  minOrderAmount: "1",
                  priceEndStep: "1",
                  pricePlace: "1",
                  sizeMultiplier: lot,
                  minTradeUSDT: "1",
                },
              ]
            : { orderId },
      };
    default:
      throw Error("Unexpected request");
  }
}
