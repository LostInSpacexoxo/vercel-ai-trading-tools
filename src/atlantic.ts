import { CBAdvancedTradeClient } from "coinbase-api";
import { SpotClient, DerivativesClient } from "@siebly/kraken-api";
import { RestClient } from "@siebly/hyperliquid-api";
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

export function coinbase({ base, quote, linear, options }: Context): Venue {
  const c = new CBAdvancedTradeClient(options, network);
  supported(!linear || quote === "USDC");
  const product_id = linear ? base + "-PERP-INTX" : base + "-" + quote;
  const product = () => c.getPublicProduct({ product_id });
  const portfolio = () => ({
    portfolio_uuid: required("COINBASE_PORTFOLIO_ID"),
  });
  return {
    last: async () => (await product()).price,
    depth: async (limit) =>
      (await c.getPublicProductBook({ product_id, limit })).pricebook,
    rules: async () => {
      const x = await product();
      return rules(
        x.price_increment || x.quote_increment,
        x.base_increment,
        x.quote_min_size,
        x.base_min_size,
      );
    },
    balances: () =>
      linear ? c.getPerpetualsPortfolioSummary(portfolio()) : c.getAccounts(),
    positions: linear ? () => c.getPerpetualsPositions(portfolio()) : undefined,
    open: () =>
      c.getOrders({ product_ids: [product_id], order_status: ["OPEN"] }),
    order({ side, price, size, ioc }) {
      const id = c.generateNewOrderId();
      const limit = { base_size: size, limit_price: price };
      return draft(
        id,
        {
          product_id,
          client_order_id: id,
          side: side === "buy" ? "BUY" : "SELL",
          order_configuration: ioc
            ? { sor_limit_ioc: limit }
            : { limit_limit_gtc: limit },
        },
        (p) => c.submitOrder(p),
      );
    },
    cancel: (o) => c.cancelOrders({ order_ids: [o.orderId] }),
  };
}

export function kraken({ base, quote, linear, options }: Context): Venue {
  const pair = (base === "BTC" ? "XBT" : base) + quote;
  if (linear) {
    supported(quote === "USD");
    const c = new DerivativesClient(options, network);
    const symbol = "PF_" + pair;
    return {
      last: async () => (await c.getTicker({ symbol })).ticker.last,
      depth: async () => (await c.getOrderbook({ symbol })).orderBook,
      rules: async () => {
        const x = (await c.getInstruments()).instruments.find(
          (i) => i.symbol === symbol,
        )!;
        return rules(x.tickSize, unit(x.contractValueTradePrecision));
      },
      balances: () => c.getAccounts(),
      positions: () => c.getOpenPositions(),
      open: () => c.getOpenOrders(),
      order({ side, price, size, ioc }) {
        const id = identifier();
        return draft(
          id,
          {
            symbol,
            side,
            size: numeric(size),
            limitPrice: numeric(price),
            orderType: ioc ? "ioc" : "lmt",
            cliOrdId: id,
          },
          (p) => c.submitOrder(p),
        );
      },
      cancel: (o) => c.cancelOrder({ cliOrdId: o.clientOrderId }),
    };
  }
  const c = new SpotClient(options, network);
  return {
    last: async () =>
      Object.values((await c.getTicker({ pair })).result)[0].c[0],
    depth: async (count) =>
      Object.values((await c.getOrderBook({ pair, count })).result)[0],
    rules: async () => {
      const x = Object.values((await c.getAssetPairs({ pair })).result)[0];
      return rules(
        x.tick_size ?? unit(x.pair_decimals),
        unit(x.lot_decimals),
        x.costmin,
        x.ordermin,
      );
    },
    balances: () => c.getAccountBalance(),
    open: () => c.getOpenOrders(),
    order({ side, price, size, ioc }) {
      const id = c.generateNewOrderID();
      return draft(
        id,
        {
          pair,
          type: side,
          ordertype: "limit",
          volume: size,
          price,
          cl_ord_id: id,
          timeinforce: ioc ? "IOC" : "GTC",
        },
        (p) => c.submitOrder(p),
      );
    },
    cancel: (o) => c.cancelOrder({ cl_ord_id: o.clientOrderId }),
  };
}

export function hyperliquid({
  base,
  quote,
  linear,
  options,
  auth,
}: Context): Venue {
  supported(quote === "USDC");
  const c = new RestClient(
    {
      ...options,
      ...(auth
        ? {
            privateKey: required("HYPERLIQUID_PRIVATE_KEY"),
            accountAddress: process.env.HYPERLIQUID_ACCOUNT_ADDRESS,
          }
        : {}),
    },
    network,
  );
  const asset = async () => {
    const x = await c.resolveAsset(linear ? base : base + "/" + quote);
    check(x.kind === (linear ? "perp" : "spot") && x.szDecimals !== undefined);
    return x;
  };
  return {
    last: async () =>
      (await c.getRecentTrades({ coin: (await asset()).canonicalName }))[0].px,
    depth: async () => {
      const { levels } = await c.getOrderBook({
        coin: (await asset()).canonicalName,
      });
      return { bids: levels[0], asks: levels[1] };
    },
    rules: async () => {
      const x = await asset();
      return {
        ...rules(
          unit((linear ? 6 : 8) - x.szDecimals!),
          unit(x.szDecimals),
          10,
        ),
        significant: true,
        asset: x.assetId,
      };
    },
    balances: () => (linear ? c.getPerpAccountSummary() : c.getSpotBalances()),
    positions: linear
      ? async () => (await c.getPerpAccountSummary()).assetPositions
      : undefined,
    open: () => c.getOpenOrders(),
    order({ side, price, size, ioc, asset }) {
      const id = "0x" + identifier();
      const orders = [
        {
          a: asset!,
          b: side === "buy",
          c: id,
          p: price,
          r: false,
          s: size,
          t: { limit: { tif: ioc ? ("Ioc" as const) : ("Gtc" as const) } },
        },
      ];
      return draft(id, { orders, grouping: "na" }, (p) => c.submitOrder(p));
    },
    cancel: async (o) =>
      c.cancelOrdersByClientOrderId({
        cancels: [{ asset: (await asset()).assetId, cloid: o.clientOrderId }],
      }),
  };
}
