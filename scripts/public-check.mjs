import { Decimal } from "decimal.js";

export function targetFor(exchange) {
  const market = exchange === "hyperliquid" ? "linear" : "spot";
  const symbol =
    exchange === "hyperliquid"
      ? "BTC/USDC"
      : ["coinbase", "kraken"].includes(exchange)
        ? "BTC/USD"
        : "BTC/USDT";
  return { exchange, market, symbol };
}

export async function checkVenue(tools, target, print = console.log) {
  let passed = true;
  async function call(name, args = {}) {
    const result = await tools[name].execute({ ...target, ...args });
    print(JSON.stringify({ ...target, name, result }));
    if (!result.ok || !result.dryRun) passed = false;
    return result;
  }
  const quote = await call("get_ticker");
  await call("get_quote");
  await call("get_orderbook", { depth: 5 });
  if (!quote.ok) return false;
  const quantity = new Decimal(target.market === "linear" ? 250 : 50)
    .div(quote.ask)
    .toFixed(10);
  await call("estimate_slippage", { side: "buy", size: quantity });
  const order = { side: "buy", quantity, price: quote.bid };
  await call("round_order", order);
  await call("preview_order", { ...order, type: "limit" });
  return passed;
}
