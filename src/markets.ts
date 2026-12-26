import { MainClient, USDMClient } from "binance";
import { RestClientV5 } from "bybit-api";
import { RestClient as OKX } from "okx-api";
import { RestClientV2, RestClientV3 } from "bitget-api";
import { check, decimal, rules, unit } from "./math.js";
import {
  type Context,
  type Venue,
  network,
  supported,
  draft,
  identifier,
  numeric,
} from "./venue.js";

export function binance({ base, quote, linear, options }: Context): Venue {
  const symbol = base + quote;
  const config = {
    baseUrl: options.baseUrl,
    api_key: options.apiKey,
    api_secret: options.apiSecret,
  };
  const spot = new MainClient(config, network);
  const futures = new USDMClient(config, network);
  const c = linear ? futures : spot;
  return {
    last: async () => (await c.get24hrChangeStatistics({ symbol })).lastPrice,
    depth: () => c.getOrderBook({ symbol, limit: 100 }),
    rules: async () => {
      const data = linear
        ? await futures.getExchangeInfo()
        : await spot.getExchangeInfo({ symbol });
      const x = data.symbols.find((item) => item.symbol === symbol)!;
      if (linear) check("contractType" in x && x.contractType === "PERPETUAL");
      const filters = x.filters;
      const pf = filters.find((f) => f.filterType === "PRICE_FILTER");
      const lot = filters.find((f) => f.filterType === "LOT_SIZE");
      const min = filters.find(
        (f) => f.filterType === "NOTIONAL" || f.filterType === "MIN_NOTIONAL",
      );
      check(pf && "tickSize" in pf && lot && "stepSize" in lot && min);
      return rules(
        pf.tickSize,
        lot.stepSize,
        "notional" in min ? min.notional : min.minNotional,
        lot.minQty,
      );
    },
    balances: () =>
      linear ? futures.getBalanceV3() : spot.getAccountInformation(),
    positions: linear ? () => futures.getPositionsV3({ symbol }) : undefined,
    open: () =>
      linear
        ? futures.getAllOpenOrders({ symbol })
        : spot.getOpenOrders({ symbol }),
    order({ side, price, size, ioc }) {
      const id = c.generateNewOrderId();
      return draft(
        id,
        {
          symbol,
          side: side === "buy" ? "BUY" : "SELL",
          type: "LIMIT",
          price: linear ? numeric(price) : price,
          quantity: linear ? numeric(size) : size,
          timeInForce: ioc ? "IOC" : "GTC",
          newClientOrderId: id,
        },
        (p) =>
          linear
            ? futures.submitNewOrder({
                ...p,
                price: numeric(price),
                quantity: numeric(size),
              })
            : spot.submitNewOrder(p),
      );
    },
    cancel(o) {
      const params = { symbol, origClientOrderId: o.clientOrderId };
      return linear ? futures.cancelOrder(params) : spot.cancelOrder(params);
    },
  };
}

export function bybit({ base, quote, linear, options }: Context): Venue {
  const c = new RestClientV5(
    {
      baseUrl: options.baseUrl,
      key: options.apiKey,
      secret: options.apiSecret,
    },
    network,
  );
  const symbol = base + quote;
  const params = {
    symbol,
    category: linear ? ("linear" as const) : ("spot" as const),
  };
  async function result<T>(r: Promise<{ retCode: number; result: T }>) {
    const x = await r;
    check(x.retCode === 0);
    return x.result;
  }
  return {
    last: async () =>
      (linear
        ? await result(c.getTickers({ symbol, category: "linear" }))
        : await result(c.getTickers({ symbol, category: "spot" }))
      ).list[0].lastPrice,
    depth: async (limit) => {
      const x = await result(c.getOrderbook({ ...params, limit }));
      return { bids: x.b, asks: x.a };
    },
    rules: async () => {
      const x = (await result(c.getInstrumentsInfo(params))).list.find(
        (i) => i.symbol === symbol,
      )!;
      const lot = x.lotSizeFilter;
      return "qtyStep" in lot
        ? rules(
            x.priceFilter.tickSize,
            lot.qtyStep,
            lot.minNotionalValue,
            lot.minOrderQty,
          )
        : rules(
            x.priceFilter.tickSize,
            lot.basePrecision,
            lot.minOrderAmt,
            lot.minOrderQty,
          );
    },
    balances: () => result(c.getWalletBalance({ accountType: "UNIFIED" })),
    positions: linear
      ? () => result(c.getPositionInfo({ category: "linear", symbol }))
      : undefined,
    open: () => result(c.getActiveOrders(params)),
    order({ side, price, size, ioc }) {
      const id = identifier();
      return draft(
        id,
        {
          ...params,
          orderLinkId: id,
          side: side === "buy" ? "Buy" : "Sell",
          orderType: "Limit",
          price,
          qty: size,
          timeInForce: ioc ? "IOC" : "GTC",
        },
        (p) => result(c.submitOrder(p)),
      );
    },
    cancel: (o) =>
      result(c.cancelOrder({ ...params, orderLinkId: o.clientOrderId })),
  };
}

export function okx({ base, quote, linear, options }: Context): Venue {
  const c = new OKX({ ...options, apiPass: options.apiPassphrase }, network);
  const instId = base + "-" + quote + (linear ? "-SWAP" : "");
  return {
    last: async () => (await c.getTicker({ instId }))[0].last,
    depth: async (limit) =>
      (await c.getOrderBook({ instId, sz: String(limit) }))[0],
    rules: async () => {
      const x = (
        await c.getInstruments({ instId, instType: linear ? "SWAP" : "SPOT" })
      ).find((i) => i.instId === instId)!;
      if (linear)
        check(x.ctType === "linear" && x.ctValCcy === base && x.ctVal);
      return rules(x.tickSz, x.lotSz, 0, x.minSz, linear ? x.ctVal : 1);
    },
    balances: () => c.getBalance(),
    positions: linear ? () => c.getPositions({ instId }) : undefined,
    open: () => c.getOrderList({ instId, instType: linear ? "SWAP" : "SPOT" }),
    order({ side, price, size, ioc }) {
      const id = identifier();
      return draft(
        id,
        {
          instId,
          tdMode: linear ? "cross" : "cash",
          side,
          ordType: ioc ? "ioc" : "limit",
          px: price,
          sz: size,
          clOrdId: id,
        },
        (p) => c.submitOrder(p),
      );
    },
    cancel: (o) => c.cancelOrder({ instId, clOrdId: o.clientOrderId }),
  };
}

export function bitget({ base, quote, linear, options }: Context): Venue {
  const c = new RestClientV2(
    { ...options, apiPass: options.apiPassphrase },
    network,
  );
  const symbol = base + quote;
  if (linear) {
    supported(quote === "USDT" || quote === "USDC");
    const params = {
      symbol,
      productType:
        quote === "USDT"
          ? ("USDT-FUTURES" as const)
          : ("USDC-FUTURES" as const),
    };
    return {
      last: async () => (await c.getFuturesTicker(params)).data[0].lastPr,
      depth: async () =>
        (
          await c.getFuturesMergeDepth({
            ...params,
            limit: "max",
            precision: "scale0",
          })
        ).data,
      rules: async () => {
        const x = (await c.getFuturesContractConfig(params)).data.find(
          (i) => i.symbol === symbol,
        )!;
        return rules(
          decimal(x.priceEndStep).mul(unit(x.pricePlace)).toFixed(),
          x.sizeMultiplier,
          x.minTradeUSDT,
          x.minTradeNum,
        );
      },
      balances: () =>
        c.getFuturesAccountAssets({ productType: params.productType }),
      positions: () =>
        c.getFuturesPositions({
          productType: params.productType,
          marginCoin: quote,
        }),
      open: () => c.getFuturesOpenOrders(params),
      order({ side, price, size, ioc }) {
        const id = identifier();
        return draft(
          id,
          {
            ...params,
            clientOid: id,
            marginCoin: quote,
            marginMode: "crossed",
            price,
            side,
            size,
            orderType: "limit",
            force: ioc ? "ioc" : "gtc",
          },
          (p) => c.futuresSubmitOrder(p),
        );
      },
      cancel: (o) =>
        c.futuresCancelOrder({ ...params, clientOid: o.clientOrderId }),
    };
  }
  // The v2 spot market helpers require credentials. V3 exposes public equivalents.
  const market = new RestClientV3({ baseUrl: options.baseUrl }, network);
  const params = { symbol, category: "SPOT" } as const;
  return {
    last: async () => (await market.getTickers(params)).data[0].lastPrice,
    depth: async (limit) => {
      const { b, a } = (
        await market.getOrderBook({ ...params, limit: String(limit) })
      ).data;
      return { bids: b, asks: a };
    },
    rules: async () => {
      const x = (await market.getInstruments(params)).data.find(
        (i) => i.symbol === symbol,
      )!;
      return rules(
        unit(x.pricePrecision),
        unit(x.quantityPrecision),
        x.minOrderAmount,
        x.minOrderQty,
      );
    },
    balances: () => c.getSpotAccountAssets(),
    open: () => c.getSpotOpenOrders({ symbol }),
    order({ side, price, size, ioc }) {
      const id = identifier();
      return draft(
        id,
        {
          symbol,
          clientOid: id,
          price,
          side,
          size,
          orderType: "limit",
          force: ioc ? "ioc" : "gtc",
        },
        (p) => c.spotSubmitOrder(p),
      );
    },
    cancel: (o) => c.spotCancelOrder({ symbol, clientOid: o.clientOrderId }),
  };
}
