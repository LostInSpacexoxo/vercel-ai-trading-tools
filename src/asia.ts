import { RestClient as Gate } from "gateio-api";
import { SpotClient as KuSpot, FuturesClient as KuFutures } from "kucoin-api";
import {
  SpotClient as HTXSpot,
  FuturesClient as HTXFutures,
} from "@siebly/htx-api";
import { randomInt } from "node:crypto";
import { rules, unit, check } from "./math.js";
import {
  type Context,
  type Venue,
  network,
  supported,
  draft,
  numeric,
  identifier,
  required,
} from "./venue.js";

export function gateio({ base, quote, linear, options }: Context): Venue {
  const c = new Gate(options, network);
  const currency_pair = base + "_" + quote;
  const text = () => "t-" + identifier().slice(0, 24);
  if (linear) {
    supported(quote === "USDT");
    const params = { settle: "usdt", contract: currency_pair } as const;
    return {
      last: async () => (await c.getFuturesTickers(params))[0].last,
      depth: (limit) => c.getFuturesOrderBook({ ...params, limit }),
      rules: async () => {
        const x = await c.getFuturesContract(params);
        check(x.quanto_multiplier && x.type === "direct");
        return rules(
          x.order_price_round,
          1,
          0,
          x.order_size_min,
          x.quanto_multiplier,
        );
      },
      balances: () => c.getFuturesAccount({ settle: "usdt" }),
      positions: () => c.getFuturesPositions({ settle: "usdt" }),
      open: () => c.getFuturesOrders({ ...params, status: "open" }),
      order({ side, price, size, ioc }) {
        const id = text();
        return draft(
          id,
          {
            ...params,
            text: id,
            size: numeric(size) * (side === "buy" ? 1 : -1),
            price,
            tif: ioc ? "ioc" : "gtc",
          },
          (p) => c.submitFuturesOrder(p),
        );
      },
      cancel: (o) =>
        c.cancelFuturesOrder({ settle: "usdt", order_id: o.clientOrderId }),
    };
  }
  return {
    last: async () => (await c.getSpotTicker({ currency_pair }))[0].last,
    depth: (limit) => c.getSpotOrderBook({ currency_pair, limit }),
    rules: async () => {
      const x = await c.getSpotCurrencyPair({ currency_pair });
      return rules(
        unit(x.precision),
        unit(x.amount_precision),
        x.min_quote_amount,
        x.min_base_amount,
      );
    },
    balances: () => c.getSpotAccounts(),
    open: () => c.getSpotOrders({ currency_pair, status: "open" }),
    order({ side, price, size, ioc }) {
      const id = text();
      return draft(
        id,
        {
          currency_pair,
          text: id,
          type: "limit",
          side,
          price,
          amount: size,
          time_in_force: ioc ? "ioc" : "gtc",
        },
        (p) => c.submitSpotOrder(p),
      );
    },
    cancel: (o) =>
      c.cancelSpotOrder({ currency_pair, order_id: o.clientOrderId }),
  };
}

export function kucoin({ base, quote, linear, options }: Context): Venue {
  if (linear) {
    supported(quote === "USDT");
    const c = new KuFutures(options, network);
    const symbol = (base === "BTC" ? "XBT" : base) + quote + "M";
    return {
      last: async () => (await c.getTicker({ symbol })).data.price,
      depth: async () =>
        (await c.getPartOrderBookLevel2Depth100({ symbol })).data,
      rules: async () => {
        const x = (await c.getSymbol({ symbol })).data;
        check(x.multiplier);
        return rules(x.tickSize, x.lotSize, 0, x.lotSize, x.multiplier);
      },
      balances: () => c.getBalance({ currency: quote }),
      positions: () => c.getPositions(),
      open: () =>
        Promise.all(
          (["buy", "sell"] as const).map((side) =>
            c.getOrders({ symbol, status: "active", side, type: "limit" }),
          ),
        ),
      order({ side, price, size, ioc }) {
        const id = c.generateNewOrderID();
        return draft(
          id,
          {
            symbol,
            side,
            price,
            size: numeric(size),
            type: "limit",
            leverage: 1,
            clientOid: id,
            timeInForce: ioc ? "IOC" : "GTC",
          },
          (p) => c.submitOrder(p),
        );
      },
      cancel: (o) =>
        c.cancelOrderByClientOid({ symbol, clientOid: o.clientOrderId }),
    };
  }
  const c = new KuSpot(options, network);
  const symbol = base + "-" + quote;
  return {
    last: async () => (await c.getTicker({ symbol })).data.price,
    depth: async () => (await c.getOrderBookLevel100({ symbol })).data,
    rules: async () => {
      const x = (await c.getSymbol({ symbol })).data;
      return rules(
        x.priceIncrement,
        x.baseIncrement,
        x.minFunds,
        x.baseMinSize,
      );
    },
    balances: () => c.getBalances(),
    open: () => c.getHFActiveOrders({ symbol }),
    order({ side, price, size, ioc }) {
      const id = c.generateNewOrderID();
      return draft(
        id,
        {
          symbol,
          side,
          price,
          size,
          type: "limit",
          clientOid: id,
          timeInForce: ioc ? "IOC" : "GTC",
        },
        (p) => c.submitHFOrder(p),
      );
    },
    cancel: (o) =>
      c.cancelHFOrderByClientOId({ symbol, clientOid: o.clientOrderId }),
  };
}

export function htx({ base, quote, linear, options, auth }: Context): Venue {
  if (linear) {
    supported(quote === "USDT");
    const c = new HTXFutures(options, network);
    const contract_code = base + "-" + quote;
    return {
      last: async () =>
        (await c.getLinearSwapTicker({ contract_code })).tick.close,
      depth: async () =>
        (await c.getLinearSwapMarketDepth({ contract_code, type: "step0" }))
          .tick,
      rules: async () => {
        const x = (await c.getLinearSwapContractInfo({ contract_code }))
          .data[0];
        check(x.contract_size);
        return rules(x.price_tick, 1, 0, 1, x.contract_size);
      },
      balances: () => c.getLinearSwapCrossAccountInfo(),
      positions: () => c.getLinearSwapCrossPositions({ contract_code }),
      open: () => c.getLinearSwapCrossOpenOrders({ contract_code }),
      order({ side, price, size, ioc }) {
        const id = randomInt(1, 2 ** 47);
        return draft(
          String(id),
          {
            contract_code,
            client_order_id: id,
            direction: side,
            volume: numeric(size),
            price,
            lever_rate: 1,
            offset: "open",
            order_price_type: ioc ? "ioc" : "limit",
          },
          (p) => c.submitLinearSwapCrossOrder(p),
        );
      },
      cancel: (o) =>
        c.cancelLinearSwapCrossOrder({
          contract_code,
          client_order_id: o.clientOrderId,
        }),
    };
  }
  const c = new HTXSpot(options, network);
  const symbol = (base + quote).toLowerCase();
  const account = auth
    ? required("HTX_ACCOUNT_ID")
    : (process.env.HTX_ACCOUNT_ID ?? "<HTX_ACCOUNT_ID>");
  return {
    last: async () => (await c.getTicker({ symbol })).tick.close,
    depth: async () => (await c.getMarketDepth({ symbol, type: "step0" })).tick,
    rules: async () => {
      const x = (
        await c.getMarketSymbolsSettings({ symbols: symbol })
      ).data.find((i) => i.symbol === symbol)!;
      return rules(unit(x.pp), unit(x.ap), x.minov, x.lominoa);
    },
    balances: () => c.getAccountBalance({ accountId: account }),
    open: () => c.getOpenOrders({ "account-id": account, symbol }),
    order({ side, price, size, ioc }) {
      const id = c.generateNewOrderID();
      return draft(
        id,
        {
          "account-id": account,
          "client-order-id": id,
          symbol,
          type: `${side}-${ioc ? "ioc" : "limit"}` as const,
          price,
          amount: size,
        },
        (p) => c.submitOrder(p),
      );
    },
    cancel: (o) =>
      c.cancelOrderByClientId({ "client-order-id": o.clientOrderId }),
  };
}
