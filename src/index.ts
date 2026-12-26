import { tool } from "ai";
import { z } from "zod";
import {
  book,
  check,
  D,
  decimal,
  Failure,
  round,
  walk,
  type Rules,
} from "./math.js";
import {
  type Exchange,
  type Target,
  context,
  exchanges,
  normalize,
} from "./venue.js";
import { gateio, kucoin, htx } from "./asia.js";
import { binance, bybit, okx, bitget } from "./markets.js";
import { kraken, coinbase, hyperliquid } from "./atlantic.js";
import { Ledger, acknowledge } from "./ledger.js";

export { exchanges, type Exchange };
export type TradingOptions = {
  live?: boolean;
  allowedExchanges?: readonly Exchange[];
  allowedSymbols?: readonly string[];
  maxOrderNotionalUsd?: string | number;
  maxTotalNotionalUsd?: string | number;
  maxOpenOrders?: number;
  journalPath?: string;
};
const adapters = {
  gateio,
  kucoin,
  htx,
  binance,
  bybit,
  okx,
  bitget,
  kraken,
  coinbase,
  hyperliquid,
};
const number = z
  .string()
  .regex(/^\d{1,20}(\.\d{1,20})?$/)
  .describe("Positive decimal string");
const target = z.strictObject({
  exchange: z.enum(exchanges),
  symbol: z.string().max(25).describe("Base and quote, e.g. BTC/USDT"),
  market: z.enum(["spot", "linear"]).optional(),
});
const depth = target.extend({
  depth: z.number().int().min(1).max(100).optional(),
});
const side = z.enum(["buy", "sell"]);
const order = target.extend({
  side,
  quantity: number,
  type: z.enum(["limit", "market"]),
  price: number.optional().describe("Required for limit only"),
});
const confirmLive = z.boolean().optional();
const place = order.extend({ confirmLive });
const cancel = target.extend({
  clientOrderId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  confirmLive,
});

function connect(t: Target, auth = false) {
  return adapters[t.exchange](context(t, auth));
}
async function levels(t: Target, limit: number, rules?: Rules) {
  const c = connect(t);
  const contract =
    rules?.contract ??
    (t.market === "linear" ? (await c.rules()).contract : "1");
  return book(await c.depth(limit), limit, contract);
}

function clean(value: unknown) {
  const secrets = Object.entries(process.env)
    .filter(
      ([name, v]) =>
        v && /_(API_KEY|API_SECRET|API_PASSPHRASE|PRIVATE_KEY)$/.test(name),
    )
    .map(([, v]) => v!);
  const json = JSON.stringify(value, (key, v) =>
    /api.?key|secret|passphrase|signature|authorization|private.?key|password|token/i.test(
      key,
    )
      ? undefined
      : v,
  );
  check(
    json &&
      !secrets.some(
        (s) =>
          json.includes(s) || json.includes(JSON.stringify(s).slice(1, -1)),
      ),
  );
  return JSON.parse(json) as unknown;
}

function define<S extends z.ZodObject, R extends object>(
  description: string,
  inputSchema: S,
  run: (input: z.output<S>, live: boolean) => Promise<R>,
  mode: "preview" | "account" | "write" = "preview",
) {
  const execute = async (input: z.output<S>) => {
    let live = false;
    try {
      const parsed = inputSchema.safeParse(input);
      check(parsed.success, "INVALID_ARGUMENTS", "Invalid tool arguments.");
      live =
        mode === "account" ||
        (mode === "write" && parsed.data.confirmLive === true);
      const data = await run(parsed.data, live);
      return { ok: true as const, dryRun: !live, ...data };
    } catch (e) {
      const { code, message } =
        e instanceof Failure
          ? e
          : new Failure(
              "REQUEST_FAILED",
              "Exchange or journal request failed. Check order status before retrying.",
            );
      return { ok: false as const, dryRun: !live, error: { code, message } };
    }
  };
  const definition = { description, inputSchema, execute };
  return tool<z.output<S>, object>(definition) as typeof definition;
}

export function createTradingTools(options: TradingOptions = {}) {
  const enabled =
    options.live === undefined
      ? process.env.VERCEL_AI_TRADING_LIVE === "1"
      : options.live === true;
  const ledger = new Ledger(options.journalPath);
  const allowed = options.allowedExchanges && new Set(options.allowedExchanges);
  const symbols =
    options.allowedSymbols && new Set(options.allowedSymbols.map(normalize));
  const perOrder = decimal(options.maxOrderNotionalUsd ?? 100, true).toFixed();
  const total = decimal(options.maxTotalNotionalUsd ?? 500, true).toFixed();
  const count = options.maxOpenOrders ?? 5;
  check(
    Number.isSafeInteger(count) && count >= 0,
    "CONFIG",
    "Invalid maxOpenOrders.",
  );
  function resolve(input: z.output<typeof target>): Target {
    const { exchange, market = "spot" } = input;
    const symbol = normalize(input.symbol);
    check(
      (!allowed || allowed.has(exchange)) && (!symbols || symbols.has(symbol)),
      "NOT_ALLOWED",
      "Exchange or symbol outside allowlist.",
    );
    return { exchange, market, symbol };
  }
  const ticker = define(
    "Get live best bid, ask and last trade.",
    target,
    async (input) => {
      const t = resolve(input);
      const [b, last] = await Promise.all([levels(t, 1), connect(t).last()]);
      return {
        ...t,
        bid: b.bids[0][0],
        ask: b.asks[0][0],
        last: decimal(last).toFixed(),
      };
    },
  );
  function account(method: "balances" | "positions" | "open") {
    return define(
      "Read authenticated " +
        (method === "open" ? "open orders" : method) +
        " in live mode. Requires environment credentials.",
      target,
      async (input, live) => {
        const t = resolve(input);
        check(
          live,
          "CREDENTIALS_REQUIRED",
          "Live mode and environment credentials required.",
        );
        const read = connect(t, true)[method];
        check(read, "UNSUPPORTED", "Positions require a linear market.");
        const data = clean(await read());
        if (t.exchange === "kraken") {
          const response = z
            .object({
              error: z.array(z.string()).optional(),
              result: z.unknown(),
            })
            .parse(data);
          check(!response.error?.length && response.result !== "error");
        }
        return { ...t, data };
      },
      enabled ? "account" : "preview",
    );
  }
  function prepare(input: z.output<typeof place>, live: boolean) {
    return ledger.run(live, async () => {
      const t = resolve(input);
      const ioc = input.type === "market";
      check(
        ioc ? input.price === undefined : input.price !== undefined,
        "INVALID_ARGUMENTS",
        "Supply price only for limit orders.",
      );
      const r = await connect(t).rules();
      let price = input.price;
      let bid = "0";
      if (ioc || input.side === "sell") {
        const b = await levels(t, 100, r);
        bid = b.bids[0][0];
        if (ioc) {
          const size = decimal(input.quantity).div(r.lot).floor().mul(r.lot);
          const fill = walk(b, input.side, size.toFixed());
          check(fill.complete, "DEPTH", "Insufficient visible depth.");
          price = fill.worstPrice;
        }
      }
      const rounded = round(r, input.side, input.quantity, price!);
      const exposure = D.max(rounded.price, bid)
        .mul(rounded.quantity)
        .toFixed();
      ledger.checkCaps(exposure, perOrder, total, count);
      const size = new D(rounded.quantity).div(r.contract).toFixed();
      const { clientOrderId, payload, send } = connect(t, live).order({
        side: input.side,
        price: rounded.price,
        size,
        ioc,
        asset: r.asset,
      });
      const preview = {
        ...t,
        ...rounded,
        side: input.side,
        type: input.type,
        exposureUsd: exposure,
        clientOrderId,
        payload,
      };
      clean(preview);
      if (live) {
        ledger.log({
          ...t,
          clientOrderId,
          event: "reserve",
          notional: exposure,
        });
        const orderId = acknowledge(t, clean(await send()), clientOrderId);
        ledger.log({ ...t, clientOrderId, event: "accepted", orderId });
      }
      return preview;
    });
  }
  return {
    get_ticker: ticker,
    get_quote: ticker,
    get_orderbook: define(
      "Get L2 bids and asks as [price, base size] pairs, up to 100 levels.",
      depth,
      async (input) => {
        const t = resolve(input);
        return { ...t, ...(await levels(t, input.depth ?? 20)) };
      },
    ),
    estimate_slippage: define(
      "Walk live L2 for a base size. Returns VWAP, worst price, filled size and slippage in basis points.",
      depth.extend({ side, size: number }),
      async (input) => {
        const t = resolve(input);
        return {
          ...t,
          ...walk(await levels(t, input.depth ?? 100), input.side, input.size),
        };
      },
    ),
    round_order: define(
      "Round a limit price and base quantity to live tick and lot, checking minima.",
      target.extend({ side, quantity: number, price: number }),
      async (input) => {
        const t = resolve(input);
        return {
          ...t,
          ...round(
            await connect(t).rules(),
            input.side,
            input.quantity,
            input.price,
          ),
        };
      },
    ),
    get_balances: account("balances"),
    get_positions: account("positions"),
    get_open_orders: account("open"),
    preview_order: define(
      "Validate a base quantity, caps and exact SDK order payload without signing. Market uses protected IOC.",
      order,
      prepare,
    ),
    place_order: define(
      "Preview by default. Submit only in live mode with confirmLive true. Market uses protected IOC.",
      place,
      prepare,
      enabled ? "write" : "preview",
    ),
    cancel_order: define(
      "Preview cancellation of an owned client order ID. Requires live mode and confirmLive true to send.",
      cancel,
      (input, live) =>
        ledger.run(live, async () => {
          const t = resolve(input);
          const { clientOrderId } = input;
          const owned = ledger.owned(t, clientOrderId);
          if (live) {
            acknowledge(
              t,
              await connect(t, true).cancel(owned),
              clientOrderId,
              true,
            );
            ledger.log({ ...t, event: "cancelled", clientOrderId });
          }
          return { ...t, clientOrderId };
        }),
      enabled ? "write" : "preview",
    ),
  };
}
