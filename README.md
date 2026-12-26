# vercel-ai-trading-tools

ESM tools for live market data, decimal order calculations and guarded trading with the Vercel AI SDK. Node.js 20+, AI SDK 6.x and Zod 4.x. Orders default to previews.

> **Hyperliquid fee notice**
>
> `@siebly/hyperliquid-api` sets the Siebly referral code and can approve a 0.1% builder fee.

## Install and run

Install from GitHub (Node.js 20+):

```sh
npm install git+https://github.com/LostInSpacexoxo/vercel-ai-trading-tools.git
npx vercel-ai-trading-tools --help
npx vercel-ai-trading-tools tools
npx vercel-ai-trading-tools call get_quote --args '{"exchange":"binance","symbol":"BTC/USDT"}'
npx vercel-ai-trading-tools call preview_order --args '{"exchange":"kraken","symbol":"BTC/USD","side":"buy","type":"limit","price":"50000","quantity":"0.001"}'
node node_modules/vercel-ai-trading-tools/examples/quotes.mjs
node node_modules/vercel-ai-trading-tools/examples/preview.mjs
```

Or clone and build locally:

```sh
git clone https://github.com/LostInSpacexoxo/vercel-ai-trading-tools.git
cd vercel-ai-trading-tools
npm install
node dist/cli.js --help
```

CLI output captured with the Binance client pointed at its spot testnet during verification. The installed CLI uses the SDK's default exchange host. Prices change.

```text
{"ok":true,"dryRun":true,"exchange":"binance","market":"spot","symbol":"BTC/USDT","bid":"48937.57","ask":"48937.58","last":"48937.57"}
```

A keyless account read returns a structured error.

```sh
npx vercel-ai-trading-tools call get_balances --args '{"exchange":"binance","symbol":"BTC/USDT"}'
```

```text
{"ok":false,"dryRun":true,"error":{"code":"CREDENTIALS_REQUIRED","message":"Live mode and environment credentials required."}}
```

`tools` prints descriptions and JSON Schemas. Exit codes are 0 for success, 1 for a tool failure and 2 for usage or schema errors.

## Library

```js
import { createTradingTools } from "vercel-ai-trading-tools";

const tools = createTradingTools({
  live: false,
  allowedExchanges: ["coinbase"],
  allowedSymbols: ["BTC/USD"],
  maxOrderNotionalUsd: "100",
  maxTotalNotionalUsd: "500",
  maxOpenOrders: 5,
});

const target = { exchange: "coinbase", symbol: "BTC/USD" };
console.log(await tools.get_quote.execute(target));
```

Pass the returned object directly to `generateText` or `streamText`. The optional agent example requires your own `OPENAI_API_KEY` in the environment and incurs model charges.

```sh
npm install ai@6 @ai-sdk/openai@3
node node_modules/vercel-ai-trading-tools/examples/agent.mjs
```

```js
import { generateText, stepCountIs, streamText } from "ai";
import { openai } from "@ai-sdk/openai";
import { createTradingTools } from "vercel-ai-trading-tools";

const request = {
  model: openai("gpt-4.1-mini"),
  tools: createTradingTools({ live: false }),
  prompt: "Get Coinbase BTC/USD spot quotes and report the spread.",
  stopWhen: stepCountIs(3),
};
const result = await generateText(request);
// For streaming, use streamText(request).textStream instead.
```

Every tool takes `exchange`, `symbol` and optional `market` (`spot` by default or `linear` for perpetuals). Use decimal strings for prices and base quantities. Symbols accept slash, dash, underscore or joined pairs, case insensitive. XBT maps to BTC. Use USD, USDC or USDT quotes. Results include `ok` and `dryRun`, with `error.code` and `error.message` on failure.

| Tool                                               | Additional inputs and behavior                                                                                                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `get_ticker`, `get_quote`                          | Best bid and ask from depth plus the latest trade price. Snapshots can differ in time.                                                                                                     |
| `get_orderbook`                                    | `depth` 1–100, default 20. Returns bids and asks as price and base size pairs, subject to venue depth.                                                                                     |
| `estimate_slippage`                                | `side` buy or sell, `size`, optional `depth` default 100. VWAP, worst price, filled size, completion and slippage against the best level. Nonterminating ratios use 32 significant digits. |
| `round_order`                                      | `side`, `price`, `quantity`. Floors size and buy price, rounds sell price up, checks published minima.                                                                                     |
| `get_balances`, `get_positions`, `get_open_orders` | Live mode and credentials required. Returns venue data, which may cover the whole account or the first page. Positions require `linear`.                                                   |
| `preview_order`, `place_order`                     | `side`, `type` (`market` or `limit`), `quantity`, plus `price` for limits only. Preview returns the unsigned SDK arguments and a fresh client ID. Each call recomputes the order.          |
| `cancel_order`                                     | `clientOrderId` from an acknowledged placement on the same exchange, market and pair.                                                                                                      |

## Guardrails

- Library writes require `live: true` or `VERCEL_AI_TRADING_LIVE=1` at construction, **and** `confirmLive: true` on the individual place or cancel call. Explicit `live: false` wins. The CLI always requires `--live` for private operations, even when the variable is set. `preview_order` never signs. A model can supply confirmation itself. Keep live tools behind application-level approval.
- The example caps above are the defaults. Allowlists default to unrestricted. Caps cover submitted notional in quote units, treating USD, USDC and USDT at parity. They exclude fees and currency moves. For sells the guard uses the higher of the rounded price and best bid. Better execution can increase proceeds. Market requests use immediate-or-cancel limits at the worst required visible price. Insufficient depth fails before signing. Execution can be partial.
- Limits and ownership are scoped to one factory or its trusted `journalPath` JSONL file. The live CLI defaults to `.trading-orders.jsonl`. Use `--journal <file>` to share state across calls, including dry cancellation checks. Keep a separate private file per account. Never accept a path or journal contents from the model.
- Capacity is reserved before submission. Acknowledged cancels release open slots. Fills and unknown outcomes conservatively keep their slots. Cumulative usage never decreases. Reconcile with the venue before retrying, rotating a journal or removing a stale lock after a crash. Other clients' orders are outside these limits.
- Only environment credentials are supported. Set `<EXCHANGE>_API_KEY` and `<EXCHANGE>_API_SECRET` with the uppercase exchange ID. KuCoin, OKX and Bitget also need `<EXCHANGE>_API_PASSPHRASE`. Coinbase accepts its signing key in the secret variable and needs `COINBASE_PORTFOLIO_ID` for perpetual account reads. HTX spot needs `HTX_ACCOUNT_ID` (placeholder in keyless previews). Hyperliquid uses `HYPERLIQUID_PRIVATE_KEY` and optional `HYPERLIQUID_ACCOUNT_ADDRESS`. Leave SDK request tracing disabled.

## Exchange support

The Siebly SDKs make signing, types and reconnects easy to use. Their REST clients handle request signing, typed method parameters and broker attribution. Their WebSocket clients support reconnects for streaming integrations. These tools use bounded REST snapshots and open no WebSockets.

| Exchange ID   | SDK                                                                                                                  | Market notes                                                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `gateio`      | [npm](https://www.npmjs.com/package/gateio-api) · [GitHub](https://github.com/sieblyio/gateio-api)                   | USDT direct perpetuals, contract multiplier                                                                                                                              |
| `kucoin`      | [npm](https://www.npmjs.com/package/kucoin-api) · [GitHub](https://github.com/sieblyio/kucoin-api)                   | HF spot, USDT perpetuals with 1× leverage                                                                                                                                |
| `coinbase`    | [npm](https://www.npmjs.com/package/coinbase-api) · [GitHub](https://github.com/sieblyio/coinbase-api)               | Advanced Trade, USDC perpetuals via INTX where eligible                                                                                                                  |
| `hyperliquid` | [npm](https://www.npmjs.com/package/@siebly/hyperliquid-api) · [GitHub](https://github.com/sieblyio/hyperliquid-api) | USDC, exact listed spot token names, native perpetuals, [significant-figure ticks](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size) |
| `kraken`      | [npm](https://www.npmjs.com/package/@siebly/kraken-api) · [GitHub](https://github.com/sieblyio/kraken-api)           | Spot and PF USD perpetuals                                                                                                                                               |
| `htx`         | [npm](https://www.npmjs.com/package/@siebly/htx-api) · [GitHub](https://github.com/sieblyio/htx-api)                 | USDT cross swaps, open offset at 1×                                                                                                                                      |
| `binance`     | [npm](https://www.npmjs.com/package/binance) · [GitHub](https://github.com/sieblyio/binance)                         | Spot and USD-M perpetuals                                                                                                                                                |
| `bybit`       | [npm](https://www.npmjs.com/package/bybit-api) · [GitHub](https://github.com/sieblyio/bybit-api)                     | V5 unified account                                                                                                                                                       |
| `okx`         | [npm](https://www.npmjs.com/package/okx-api) · [GitHub](https://github.com/sieblyio/okx-api)                         | Cash spot, cross linear swaps with base-denominated contracts                                                                                                            |
| `bitget`      | [npm](https://www.npmjs.com/package/bitget-api) · [GitHub](https://github.com/sieblyio/bitget-api)                   | V2 spot market helpers require credentials, so keyless spot uses V3. V2 trading and crossed USDT/USDC perpetuals.                                                        |

## Verify from source

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
VERCEL_AI_TOOLS_LIVE_DATA=1 npm run test:live -- --testnet
VERCEL_AI_TOOLS_LIVE_DATA=1 npm run test:live
```

Offline tests use loopback and ephemeral keys for both markets on all ten SDKs. The live script exits 2 without opt-in. It prints results and never calls private or order submission tools. The testnet subset covers Gate.io, Binance and Bybit spot and linear markets plus Hyperliquid linear. Coinbase sandbox quotes and depth failed during testing. Its [sandbox](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/sandbox) only serves account and order fixtures. The last command contacts all ten venues' standard public APIs and exits 1 if any check fails.
