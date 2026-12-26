import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { asSchema } from "ai";
import { createTradingTools, exchanges } from "../dist/index.js";
import { endpoint } from "../dist/venue.js";
import { start, stop, requests, select, failing } from "./server.mjs";

const dir = mkdtempSync(join(tmpdir(), "trading-"));
before(start);
after(() => {
  stop();
  rmSync(dir, { recursive: true, force: true });
});
const limit = { side: "buy", price: "100", quantity: "0.2", type: "limit" };
const marketOrder = { side: "buy", quantity: "0.2", type: "market" };
function success(r, label = "") {
  assert.equal(r.ok, true, label + " " + (r.error?.code ?? ""));
  return r;
}
function attribution(e, linear, id) {
  const { headers: h, params: p } = requests.at(-1);
  switch (e) {
    case "gateio":
      assert.ok(h.sign);
      assert.equal(h["x-gate-channel-id"], "gateapinode");
      assert.equal(p.text, id);
      break;
    case "kucoin":
      assert.ok(h["kc-api-sign"] && h["kc-api-partner-sign"]);
      assert.equal(h["kc-api-partner"], linear ? "NODESDKFUTURES" : "NODESDK");
      assert.equal(p.clientOid, id);
      break;
    case "coinbase":
      assert.ok(h.authorization?.startsWith("Bearer "));
      assert.match(p.client_order_id, /^cbnode/);
      assert.equal(p.client_order_id, id);
      break;
    case "kraken":
      assert.ok(h[linear ? "authent" : "api-sign"]);
      assert.equal(p.broker, "AA56 N84G TOOP ELJQ");
      assert.equal(p.cliOrdId ?? p.cl_ord_id, id);
      break;
    case "htx":
      assert.ok(p.Signature);
      assert.equal(p.channel_code, "AA8568bd0c");
      assert.equal(String(p["client-order-id"] ?? p.client_order_id), id);
      if (!linear) assert.ok(id.startsWith(p.channel_code));
      break;
    case "binance":
      assert.ok(p.signature);
      assert.ok(id.startsWith(linear ? "x-AmC1cKnh" : "x-C5MUFJUJ"));
      assert.equal(p.newClientOrderId, id);
      break;
    case "bybit":
      assert.ok(h["x-bapi-sign"]);
      assert.equal(h["x-referer"], "bybitapinode");
      assert.equal(p.orderLinkId, id);
      break;
    case "okx":
      assert.ok(h["ok-access-sign"]);
      assert.equal(p.tag, "159881cb7207BCDE");
      assert.equal(p.clOrdId, id);
      break;
    case "bitget":
      assert.ok(h["access-sign"]);
      assert.equal(h["x-channel-api-code"], "hbnni");
      assert.equal(p.clientOid, id);
      break;
    case "hyperliquid":
      assert.ok(
        requests.some(
          (r) =>
            r.params.signature &&
            r.params.action?.type === "setReferrer" &&
            r.params.action.code === "SIEBLY",
        ),
      );
      assert.ok(p.signature?.r && p.signature?.s);
      assert.deepEqual(p.action.builder, {
        b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2",
        f: 100,
      });
      assert.equal(p.action.orders[0].c, id);
      break;
  }
}

test("AI SDK schemas, direct argument validation and structured errors", async () => {
  const tools = createTradingTools();
  assert.equal(Object.keys(tools).length, 11);
  for (const tool of Object.values(tools)) {
    assert.ok(tool.description);
    const schema = await asSchema(tool.inputSchema).jsonSchema;
    assert.equal(schema.type, "object");
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.properties.exchange.enum, exchanges);
    for (const invalid of [
      {},
      {
        exchange: "binance",
        symbol: "BTCUSD",
        apiKey: process.env.BINANCE_API_KEY,
      },
      null,
    ]) {
      const r = await tool.execute(invalid);
      assert.equal(r.error.code, "INVALID_ARGUMENTS");
      assert.ok(!JSON.stringify(r).includes(process.env.BINANCE_API_KEY));
    }
  }
});

for (const exchange of exchanges)
  for (const market of ["spot", "linear"]) {
    test(
      exchange +
        " " +
        market +
        " public reads, dry run, accounts, signed attribution and owned cancellation",
      async () => {
        const t = select(exchange, market);
        const dry = createTradingTools();
        for (const n of ["get_quote", "get_ticker"]) {
          const q = success(await dry[n].execute(t), n);
          assert.deepEqual([q.bid, q.ask, q.last], ["99", "101", "100"]);
        }
        assert.deepEqual(
          success(await dry.get_orderbook.execute({ ...t, depth: 1 })).bids,
          [["99", "2"]],
        );
        assert.equal(
          success(
            await dry.estimate_slippage.execute({
              ...t,
              size: "1",
              side: "buy",
            }),
          ).vwap,
          "101",
        );
        assert.equal(
          success(
            await dry.round_order.execute({
              ...t,
              side: "buy",
              quantity: "0.20009",
              price: "100.00001",
            }),
          ).quantity,
          "0.2",
        );
        for (const n of ["get_balances", "get_positions", "get_open_orders"])
          assert.equal(
            (await dry[n].execute(t)).error.code,
            "CREDENTIALS_REQUIRED",
          );
        const live = createTradingTools({ live: true });
        const preview = success(
          await live.preview_order.execute({ ...t, ...marketOrder }),
        );
        assert.equal(preview.dryRun, true);
        assert.equal(preview.price, "101");
        assert.equal(
          success(
            await dry.place_order.execute({
              ...t,
              ...limit,
              confirmLive: true,
            }),
          ).dryRun,
          true,
        );
        assert.equal(
          success(await live.place_order.execute({ ...t, ...limit })).dryRun,
          true,
        );
        assert.ok(
          requests.every(
            (r) =>
              r.method === "GET" ||
              (exchange === "hyperliquid" && r.path.endsWith("/info")),
          ),
        );
        for (const n of [
          "get_balances",
          "get_open_orders",
          ...(market === "linear" ? ["get_positions"] : []),
        ]) {
          const result = success(await live[n].execute(t), n);
          assert.equal(result.dryRun, false);
          assert.ok(
            !JSON.stringify(result).includes(
              process.env[exchange.toUpperCase() + "_API_SECRET"],
            ),
          );
        }
        const placed = success(
          await live.place_order.execute({ ...t, ...limit, confirmLive: true }),
          "place",
        );
        assert.equal(placed.dryRun, false);
        const { clientOrderId } = placed;
        attribution(exchange, market === "linear", clientOrderId);
        const from = requests.length;
        assert.equal(
          success(await live.cancel_order.execute({ ...t, clientOrderId }))
            .dryRun,
          true,
        );
        for (const bad of [
          { clientOrderId: "foreign" },
          { symbol: "ETHUSDT" },
          { clientOrderId: preview.clientOrderId },
        ]) {
          assert.equal(
            (
              await live.cancel_order.execute({
                ...t,
                clientOrderId,
                ...bad,
                confirmLive: true,
              })
            ).error.code,
            "NOT_OWNED",
          );
        }
        assert.equal(requests.length, from);
        const cancel = { ...t, clientOrderId, confirmLive: true };
        assert.equal(
          success(await live.cancel_order.execute(cancel), "cancel").dryRun,
          false,
        );
        const sent = requests.at(-1);
        assert.ok(
          (sent.path + JSON.stringify(sent.params)).includes(
            exchange === "coinbase" ? "12345" : clientOrderId,
          ),
        );
        assert.equal(
          (await live.cancel_order.execute(cancel)).error.code,
          "NOT_OWNED",
        );
        const marketResult = success(
          await live.place_order.execute({
            ...t,
            ...marketOrder,
            confirmLive: true,
          }),
        );
        attribution(exchange, market === "linear", marketResult.clientOrderId);
        const wire = JSON.stringify(requests.at(-1).params);
        assert.ok(/ioc/i.test(wire));
        assert.ok(wire.includes("101"));
      },
    );
  }

test("allowlists, minima, depth and exposure limits fail before signing", async () => {
  const t = select("binance");
  for (const [options, args, code] of [
    [{ allowedExchanges: [] }, limit, "NOT_ALLOWED"],
    [{ allowedSymbols: ["ETH-USDT"] }, limit, "NOT_ALLOWED"],
    [{ maxOrderNotionalUsd: 19 }, limit, "ORDER_CAP"],
    [{ maxTotalNotionalUsd: 19 }, limit, "TOTAL_CAP"],
    [{ maxOpenOrders: 0 }, limit, "OPEN_CAP"],
    [{}, { ...limit, quantity: "0.001" }, "MINIMUM"],
    [{ maxOrderNotionalUsd: 20 }, marketOrder, "ORDER_CAP"],
    [{}, { ...marketOrder, quantity: "10" }, "DEPTH"],
    [
      { maxOrderNotionalUsd: 10 },
      { ...limit, side: "sell", price: "10" },
      "ORDER_CAP",
    ],
    [{}, { ...marketOrder, price: "1" }, "INVALID_ARGUMENTS"],
  ]) {
    const tools = createTradingTools({ live: true, ...options });
    const r = await tools.place_order.execute({
      ...t,
      ...args,
      confirmLive: true,
    });
    assert.equal(r.error.code, code);
  }
  assert.ok(requests.every((r) => r.method === "GET" && !r.params.signature));
  assert.throws(() => createTradingTools({ maxTotalNotionalUsd: Infinity }));
});

test("serialize concurrent submissions and persist ownership and cumulative limits", async () => {
  const journalPath = join(dir, "journal.jsonl");
  const t = select("binance");
  const options = {
    live: true,
    journalPath,
    allowedSymbols: ["btc-usdt"],
    maxOpenOrders: 1,
    maxTotalNotionalUsd: 45,
  };
  const tools = createTradingTools(options);
  const input = { ...t, ...limit, symbol: "btcusdt", confirmLive: true };
  const [a, b] = await Promise.all([
    tools.place_order.execute(input),
    tools.place_order.execute(input),
  ]);
  assert.equal(success(a).symbol, "BTC/USDT");
  assert.equal(b.error.code, "OPEN_CAP");
  assert.equal(requests.filter((r) => r.method === "POST").length, 1);
  const restored = createTradingTools(options);
  success(
    await restored.cancel_order.execute({
      ...t,
      clientOrderId: a.clientOrderId,
      confirmLive: true,
    }),
  );
  success(await tools.place_order.execute(input));
  assert.equal(
    (await restored.place_order.execute(input)).error.code,
    "TOTAL_CAP",
  );
  const contents = readFileSync(journalPath, "utf8");
  for (const name of ["BINANCE_API_KEY", "BINANCE_API_SECRET"])
    assert.ok(!contents.includes(process.env[name]));
  writeFileSync(journalPath, "{");
  assert.equal((await restored.place_order.execute(input)).ok, false);
});

test("keyless live requests and SDK errors do not leak credentials", async () => {
  const t = select("binance");
  const key = process.env.BINANCE_API_KEY;
  delete process.env.BINANCE_API_KEY;
  const live = createTradingTools({ live: true });
  assert.equal(
    (await live.get_balances.execute(t)).error.code,
    "CREDENTIALS_REQUIRED",
  );
  assert.equal(
    (await live.place_order.execute({ ...t, ...limit, confirmLive: true }))
      .error.code,
    "CREDENTIALS_REQUIRED",
  );
  process.env.BINANCE_API_KEY = key;
  failing(true);
  try {
    const result = await live.get_balances.execute(t);
    assert.equal(result.error.code, "REQUEST_FAILED");
    assert.ok(!JSON.stringify(result).includes(process.env.BINANCE_API_SECRET));
  } finally {
    failing(false);
  }
});

async function cli(...args) {
  const env = {
    ...process.env,
    MOCK_URL: endpoint.baseUrl,
    VERCEL_AI_TRADING_LIVE: "1",
  };
  try {
    return {
      ...(await promisify(execFile)(
        process.execPath,
        ["--import", "./test/preload.mjs", "dist/cli.js", ...args],
        { env, timeout: 10000 },
      )),
      code: 0,
    };
  } catch (e) {
    return e;
  }
}
test("CLI validates usage, emits schemas, requires explicit --live and prints fee notice", async () => {
  const t = select("binance");
  const schema = JSON.parse((await cli("tools")).stdout);
  assert.ok(schema.place_order.inputSchema.properties.confirmLive);
  assert.equal((await cli("call", "unknown", "--args", "{}")).code, 2);
  assert.equal((await cli("call", "get_quote", "--args", "{")).code, 2);
  assert.equal((await cli("call", "get_quote", "--args", "{}")).code, 2);
  assert.equal(
    (await cli("call", "get_balances", "--args", JSON.stringify(t))).code,
    1,
  );
  const args = [
    "call",
    "place_order",
    "--args",
    JSON.stringify({ ...t, ...limit, confirmLive: true }),
  ];
  assert.equal(JSON.parse((await cli(...args)).stdout).dryRun, true);
  assert.ok(requests.every((r) => r.method === "GET"));
  const sent = await cli(
    ...args,
    "--live",
    "--journal",
    join(dir, "cli.jsonl"),
  );
  assert.equal(sent.code, 0);
  assert.equal(JSON.parse(sent.stdout).dryRun, false);
  assert.ok(requests.some((r) => r.method === "POST"));
  const notice = await cli(
    "call",
    "get_quote",
    "--live",
    "--args",
    JSON.stringify(select("hyperliquid", "linear")),
  );
  assert.match(
    notice.stderr,
    /Siebly referral code and can approve a 0.1% builder fee/,
  );
});

test("live-data runner exercises every keyless venue without writes", async () => {
  const { targetFor, checkVenue } = await import("../scripts/public-check.mjs");
  const tools = createTradingTools({ live: false, maxOrderNotionalUsd: 500 });
  for (const exchange of exchanges) {
    const target = targetFor(exchange);
    select(exchange, target.market);
    const logs = [];
    assert.equal(
      await checkVenue(tools, target, (line) => logs.push(JSON.parse(line))),
      true,
      exchange,
    );
    assert.equal(logs.length, 6);
    assert.ok(
      requests.every((r) => r.method === "GET" || r.path.endsWith("/info")),
    );
  }
});
test("keyless examples execute against loopback", async () => {
  for (const [exchange, file] of [
    ["coinbase", "quotes"],
    ["kraken", "preview"],
  ]) {
    select(exchange);
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--import", "./test/preload.mjs", "examples/" + file + ".mjs"],
      { env: { ...process.env, MOCK_URL: endpoint.baseUrl }, timeout: 10000 },
    );
    for (const row of stdout.trim().split("\n"))
      assert.equal(success(JSON.parse(row)).dryRun, true);
  }
});

test("unacknowledged writes reserve capacity but never grant cancellation", async () => {
  const t = select("binance");
  const journalPath = join(dir, "uncertain.jsonl");
  const tools = createTradingTools({
    live: true,
    maxOpenOrders: 1,
    journalPath,
  });
  const order = { ...t, ...limit, confirmLive: true };
  failing("POST");
  try {
    const result = await tools.place_order.execute(order);
    assert.equal(result.error.code, "REQUEST_FAILED");
    assert.equal(result.dryRun, false);
  } finally {
    failing(false);
  }
  const { clientOrderId } = JSON.parse(readFileSync(journalPath, "utf8"));
  assert.equal(
    (
      await tools.cancel_order.execute({
        ...t,
        clientOrderId,
        confirmLive: true,
      })
    ).error.code,
    "NOT_OWNED",
  );
  assert.equal((await tools.place_order.execute(order)).error.code, "OPEN_CAP");
  assert.equal(requests.filter((r) => r.method === "POST").length, 1);
});

test("factory snapshots environment opt-in and explicit false has priority", async () => {
  const t = select("binance");
  process.env.VERCEL_AI_TRADING_LIVE = "1";
  const enabled = createTradingTools();
  const disabled = createTradingTools({ live: false });
  delete process.env.VERCEL_AI_TRADING_LIVE;
  const input = { ...t, ...limit, confirmLive: true };
  assert.equal(success(await disabled.place_order.execute(input)).dryRun, true);
  assert.equal(success(await enabled.place_order.execute(input)).dryRun, false);
  process.env.BYBITTRACE = "1";
  try {
    assert.equal(
      (await enabled.place_order.execute(input)).error.code,
      "TRACE_ENABLED",
    );
  } finally {
    delete process.env.BYBITTRACE;
  }
  assert.equal(requests.filter((r) => r.method === "POST").length, 1);
});

test("CLI only accepts a complete live data opt-in", async () => {
  try {
    await promisify(execFile)(
      process.execPath,
      ["scripts/live.mjs", "--unexpected"],
      { env: { ...process.env, VERCEL_AI_TOOLS_LIVE_DATA: "1" } },
    );
    assert.fail();
  } catch (error) {
    assert.equal(error.code, 2);
  }
});
