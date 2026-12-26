import { randomBytes } from "node:crypto";
import { check, decimal, type Rules, type Side } from "./math.js";
export const exchanges = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export type Exchange = (typeof exchanges)[number];
export type Market = "spot" | "linear";
export type Target = { exchange: Exchange; market: Market; symbol: string };
export type Order = {
  side: Side;
  price: string;
  size: string;
  ioc: boolean;
  asset?: number;
};
export type Owned = Target & { clientOrderId: string; orderId: string };
export interface Venue {
  last(): Promise<unknown>;
  depth(limit: number): Promise<{ bids: unknown; asks: unknown }>;
  rules(): Promise<Rules>;
  balances(): Promise<unknown>;
  positions?(): Promise<unknown>;
  open(): Promise<unknown>;
  order(o: Order): {
    clientOrderId: string;
    payload: object;
    send: () => Promise<unknown>;
  };
  cancel(o: Owned): Promise<unknown>;
}
export function draft<const P extends object>(
  clientOrderId: string,
  payload: P,
  submit: (p: P) => Promise<unknown>,
) {
  return { clientOrderId, payload, send: () => submit(payload) };
}
export function identifier() {
  return randomBytes(16).toString("hex");
}
export function numeric(s: string) {
  const n = Number(s);
  check(decimal(s).eq(n));
  return n;
}
export function normalize(symbol: string) {
  const m = /^([A-Z0-9]{1,20}?)[\/_-]?(USDT|USDC|USD)$/.exec(
    symbol.toUpperCase(),
  );
  check(m, "SYMBOL", "Use a base asset followed by USD, USDT or USDC.");
  return (m[1] === "XBT" ? "BTC" : m[1]) + "/" + m[2];
}
export const network = { timeout: 8000, maxRedirects: 0 };
// Internal transport configuration for tests. Never exposed as a tool input.
export const endpoint: { baseUrl?: string } = {};
export function required(name: string) {
  const value = process.env[name];
  check(
    value && value.trim(),
    "CREDENTIALS_REQUIRED",
    "Environment credentials required.",
  );
  return value;
}
export function context(t: Target, auth: boolean) {
  const { exchange, market } = t;
  const [base, quote] = t.symbol.split("/");
  const linear = market === "linear";
  const prefix = exchange.toUpperCase();
  const pass = ["kucoin", "okx", "bitget"].includes(exchange);
  const keys: { apiKey?: string; apiSecret?: string; apiPassphrase?: string } =
    auth && exchange !== "hyperliquid"
      ? {
          apiKey: required(prefix + "_API_KEY"),
          apiSecret: required(prefix + "_API_SECRET").replaceAll("\\n", "\n"),
          ...(pass
            ? { apiPassphrase: required(prefix + "_API_PASSPHRASE") }
            : {}),
        }
      : {};
  return { base, quote, linear, auth, options: { ...endpoint, ...keys } };
}
export type Context = ReturnType<typeof context>;
export function supported(condition: boolean) {
  check(
    condition,
    "UNSUPPORTED",
    "Unsupported market or settlement currency for this exchange.",
  );
}
