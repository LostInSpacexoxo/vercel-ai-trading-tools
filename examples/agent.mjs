// Optional. Requires your own OPENAI_API_KEY and incurs model usage charges.
import { generateText, stepCountIs } from "ai";
import { openai } from "@ai-sdk/openai";
import { createTradingTools } from "vercel-ai-trading-tools";

if (!process.env.OPENAI_API_KEY) {
  console.error("Set OPENAI_API_KEY to run this example.");
  process.exitCode = 2;
} else {
  try {
    const { get_quote, get_orderbook } = createTradingTools({ live: false });
    const { text } = await generateText({
      model: openai("gpt-4.1-mini"),
      tools: { get_quote, get_orderbook },
      stopWhen: stepCountIs(4),
      abortSignal: AbortSignal.timeout(60000),
      prompt:
        "Use Coinbase BTC/USD spot data to report the best bid, ask and spread.",
    });
    console.log(text);
  } catch {
    console.error("Model request failed.");
    process.exitCode = 1;
  }
}
