if (
  process.env.VERCEL_AI_TOOLS_LIVE_DATA !== "1" ||
  (process.argv.length > 2 &&
    (process.argv.length !== 3 || process.argv[2] !== "--testnet"))
) {
  console.error(
    "Set VERCEL_AI_TOOLS_LIVE_DATA=1 to request public market data. Optional flag --testnet.",
  );
  process.exitCode = 2;
} else {
  for (const key of Object.keys(process.env)) {
    if (
      /_(API_KEY|API_SECRET|PRIVATE_KEY|API_PASSPHRASE|ACCOUNT_ID|ACCOUNT_ADDRESS|PORTFOLIO_ID)$/.test(
        key,
      )
    )
      delete process.env[key];
  }
  const { createTradingTools, exchanges } =
    await import("vercel-ai-trading-tools");
  const { targetFor, checkVenue } = await import("./public-check.mjs");
  const { endpoint } = await import("../dist/venue.js");
  const testnets = [
    ["gateio", "spot", "https://api-testnet.gateapi.io/api/v4"],
    ["gateio", "linear", "https://api-testnet.gateapi.io/api/v4"],
    ["hyperliquid", "linear", "https://api.hyperliquid-testnet.xyz"],
    ["binance", "spot", "https://testnet.binance.vision"],
    ["binance", "linear", "https://testnet.binancefuture.com"],
    ["bybit", "spot", "https://api-testnet.bybit.com"],
    ["bybit", "linear", "https://api-testnet.bybit.com"],
  ];
  const cases =
    process.argv[2] === "--testnet"
      ? testnets
      : exchanges.map((e) => [e, targetFor(e).market]);
  const tools = createTradingTools({ live: false, maxOrderNotionalUsd: 500 });
  const results = {};
  for (const [exchange, market, baseUrl] of cases) {
    endpoint.baseUrl = baseUrl;
    const target = { ...targetFor(exchange), market };
    let passed = false;
    try {
      passed = await checkVenue(tools, target);
    } catch {
      console.error(exchange, market, "public check failed");
    }
    results[exchange + "/" + market] = passed ? "pass" : "fail";
    if (!passed) process.exitCode = 1;
  }
  console.log(JSON.stringify(results));
}
