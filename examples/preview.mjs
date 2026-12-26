import { createTradingTools } from "vercel-ai-trading-tools";
const tools = createTradingTools({ live: false });
const result = await tools.preview_order.execute({
  exchange: "kraken",
  symbol: "BTC/USD",
  side: "buy",
  quantity: "0.001",
  type: "limit",
  price: "50000",
});
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
