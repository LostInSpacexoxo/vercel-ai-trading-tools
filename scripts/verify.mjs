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
  console.log(
    pack.filename,
    "installed successfully. CLI help and ESM import passed.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
