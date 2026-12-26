import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const cwd = mkdtempSync(join(tmpdir(), "trading-install-"));
function run(cmd, args, dir = cwd) {
  return execFileSync(cmd, args, {
    cwd: dir,
    timeout: 120000,
    encoding: "utf8",
  });
}
try {
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "package-smoke-test", private: true }),
  );
  const [pack] = JSON.parse(
    run(
      "npm",
      ["pack", "--json", "--ignore-scripts", "--pack-destination", cwd],
      process.cwd(),
    ),
  );
  run("npm", [
    "install",
    "--ignore-scripts",
    "--no-fund",
    "--no-audit",
    join(cwd, pack.filename),
  ]);
  const help = run(
    join(cwd, "node_modules", ".bin", "vercel-ai-trading-tools"),
    ["--help"],
  );
  assert.match(help, /call <tool>/);
  run(process.execPath, [
    "--input-type=module",
    "-e",
    `
 import {createTradingTools} from 'vercel-ai-trading-tools'
 const tools=createTradingTools({live:false})
 if (typeof tools.preview_order.execute !== 'function') process.exitCode=1
 `,
  ]);
  writeFileSync(
    join(cwd, "consumer.mts"),
    `
    import {createTradingTools} from "vercel-ai-trading-tools"
    import {generateText,streamText,type LanguageModel} from "ai"
    declare const model: LanguageModel
    const tools=createTradingTools({live:false})
    generateText({model,tools,prompt:"Quote"})
    streamText({model,tools,prompt:"Quote"})
    const quote=await tools.get_quote.execute({exchange:"binance",symbol:"BTC/USDT"})
    if(quote.ok) quote.ask satisfies string
    else quote.error.code satisfies string
    // @ts-expect-error Unsupported exchange IDs must fail type checking.
    tools.get_quote.execute({exchange:"unknown",symbol:"BTC/USDT"})
  `,
  );
  run(join(process.cwd(), "node_modules", ".bin", "tsc"), [
    "--strict",
    "--skipLibCheck",
    "--module",
    "NodeNext",
    "--target",
    "ES2022",
    "--noEmit",
    "consumer.mts",
  ]);
  console.log(
    pack.filename,
    "installed successfully. CLI help, ESM import and typed tool usage passed.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
