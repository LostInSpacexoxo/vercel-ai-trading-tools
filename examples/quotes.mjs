import { createTradingTools } from "vercel-ai-trading-tools";
const tools = createTradingTools({ live: false });
const target = { exchange: "coinbase", symbol: "BTC/USD" };
for (const result of [
  await tools.get_quote.execute(target),
  await tools.get_orderbook.execute({ ...target, depth: 5 }),
  await tools.estimate_slippage.execute({
    ...target,
    side: "buy",
    size: "0.001",
  }),
]) {
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
