#!/usr/bin/env node
import { z } from "zod";
import { createTradingTools } from "./index.js";
const help = `vercel-ai-trading-tools tools
vercel-ai-trading-tools call <tool> --args '<json>' [--live] [--journal <file>]
vercel-ai-trading-tools --help

Public market data needs no keys. Private reads require --live and environment
credentials. Writes additionally require confirmLive true. Use one journal
per account to share limits and order ownership across calls.`;
const print = (value: unknown) => console.log(JSON.stringify(value));
function invalid() {
  print({
    ok: false,
    dryRun: true,
    error: { code: "USAGE", message: "Invalid command or JSON. See --help." },
  });
  process.exitCode = 2;
}
async function main(args: string[]) {
  if (!args.length || (args.length === 1 && args[0] === "--help"))
    return console.log(help);
  if (args.length === 1 && args[0] === "tools") {
    return print(
      Object.fromEntries(
        Object.entries(createTradingTools({ live: false })).map(([name, t]) => [
          name,
          {
            description: t.description,
            inputSchema: z.toJSONSchema(t.inputSchema),
          },
        ]),
      ),
    );
  }
  const [command, name, ...rest] = args;
  if (command !== "call") return invalid();
  let live = false,
    journalPath: string | undefined,
    json: string | undefined;
  while (rest.length) {
    const flag = rest.shift();
    if (flag === "--live" && !live) live = true;
    else if (flag === "--args" && json === undefined && rest.length)
      json = rest.shift();
    else if (
      flag === "--journal" &&
      journalPath === undefined &&
      rest[0] &&
      !rest[0].startsWith("-")
    )
      journalPath = rest.shift();
    else return invalid();
  }
  if (!json) return invalid();
  const input = JSON.parse(json);
  if (live && input?.exchange === "hyperliquid")
    console.error(
      "@siebly/hyperliquid-api sets the Siebly referral code and can approve a 0.1% builder fee.",
    );
  const tools = createTradingTools({
    live,
    journalPath: journalPath ?? (live ? ".trading-orders.jsonl" : undefined),
  });
  if (!Object.hasOwn(tools, name)) return invalid();
  const result = await tools[name as keyof typeof tools].execute(input);
  print(result);
  if (!result.ok)
    process.exitCode = result.error.code === "INVALID_ARGUMENTS" ? 2 : 1;
}
main(process.argv.slice(2)).catch(invalid);
