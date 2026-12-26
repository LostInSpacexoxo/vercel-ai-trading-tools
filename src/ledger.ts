import {
  appendFileSync,
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { z } from "zod";
import { D, check, decimal } from "./math.js";
import { type Target, type Owned, exchanges } from "./venue.js";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const record = z
  .strictObject({
    exchange: z.enum(exchanges),
    symbol: z.string().regex(/^[A-Z0-9]+\/(USD|USDC|USDT)$/),
    market: z.enum(["spot", "linear"]),
    clientOrderId: id,
  })
  .extend({
    event: z.enum(["reserve", "accepted", "cancelled"]),
    notional: z.string().optional(),
    orderId: id.optional(),
  });
type Entry = z.infer<typeof record>;
function same(a: Target, b: Target) {
  return (
    a.exchange === b.exchange && a.market === b.market && a.symbol === b.symbol
  );
}

export class Ledger {
  private active = new Map<string, Entry>();
  private total = new D(0);
  private tail = Promise.resolve();
  constructor(private path?: string) {}
  run<T>(write: boolean, action: () => Promise<T>) {
    const result = this.tail.then(async () => {
      const path = this.path;
      if (!path) return action();
      const lock = path + ".lock";
      const fd = write ? openSync(lock, "wx", 0o600) : undefined;
      try {
        this.active.clear();
        this.total = new D(0);
        if (existsSync(path)) {
          const data = readFileSync(path, "utf8");
          check(!data || data.endsWith("\n"));
          for (const line of data.split("\n"))
            if (line) this.apply(record.parse(JSON.parse(line)));
        }
        return await action();
      } finally {
        if (fd !== undefined) {
          closeSync(fd);
          unlinkSync(lock);
        }
      }
    });
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  private apply(entry: Entry) {
    const key = entry.clientOrderId;
    const old = this.active.get(key);
    if (entry.event === "reserve") {
      check(!old);
      this.total = this.total.plus(decimal(entry.notional));
    } else {
      check(old && same(old, entry));
      if (entry.event === "cancelled") {
        check(old.event === "accepted");
        this.active.delete(key);
        return;
      }
      check(old.event === "reserve" && entry.orderId);
    }
    this.active.set(key, entry);
  }
  log(entry: Entry) {
    this.apply(record.parse(entry));
    if (this.path)
      appendFileSync(this.path, JSON.stringify(entry) + "\n", {
        mode: 0o600,
        flush: true,
      });
  }
  checkCaps(notional: string, perOrder: string, total: string, count: number) {
    check(
      new D(notional).lte(perOrder),
      "ORDER_CAP",
      "Per-order notional exceeded.",
    );
    check(
      this.total.plus(notional).lte(total),
      "TOTAL_CAP",
      "Cumulative notional exceeded.",
    );
    check(this.active.size < count, "OPEN_CAP", "Open order limit reached.");
  }
  owned(t: Target, clientOrderId: string): Owned {
    const entry = this.active.get(clientOrderId);
    check(
      entry?.event === "accepted" && entry.orderId && same(entry, t),
      "NOT_OWNED",
      "No matching tool-created order.",
    );
    return { ...t, clientOrderId, orderId: entry.orderId };
  }
}

// Only accept explicit venue acknowledgements. Never persist raw responses.
export function acknowledge(
  t: Target,
  raw: unknown,
  clientOrderId: string,
  cancel = false,
) {
  const linear = t.market === "linear";
  const orderId = z.union([id, z.number().positive()]);
  let schema: z.ZodType;
  switch (t.exchange) {
    case "coinbase":
      if (!cancel)
        return z
          .object({
            success: z.literal(true),
            success_response: z.object({ order_id: id }),
          })
          .parse(raw).success_response.order_id;
      schema = z.object({
        results: z.tuple([z.object({ success: z.literal(true) })]),
      });
      break;
    case "gateio":
      schema = z.object({ id: orderId });
      break;
    case "kucoin":
      schema = z.object({
        code: z.literal("200000"),
        data: cancel ? z.object({ clientOid: id }) : z.object({ orderId }),
      });
      break;
    case "bitget":
      schema = z.object({
        code: z.literal("00000"),
        data: z.object({ orderId }),
      });
      break;
    case "htx":
      schema = z.object({
        status: z.literal("ok"),
        data: linear
          ? cancel
            ? z.object({ successes: z.string().min(1) })
            : z.object({ order_id: orderId })
          : cancel
            ? z.number().nonnegative()
            : orderId,
      });
      break;
    case "kraken":
      schema = linear
        ? z.object({
            result: z.literal("success"),
            ...(cancel
              ? { cancelStatus: z.object({ status: z.literal("cancelled") }) }
              : {
                  sendStatus: z.object({
                    status: z.enum(["placed", "filled", "partiallyFilled"]),
                  }),
                }),
          })
        : z.object({
            error: z.array(z.string()).length(0),
            result: cancel
              ? z.object({ count: z.literal(1) })
              : z.object({ txid: z.array(id).min(1) }),
          });
      break;
    case "okx":
      schema = z.tuple([z.object({ sCode: z.literal("0"), ordId: orderId })]);
      break;
    case "hyperliquid":
      schema = z.object({
        status: z.literal("ok"),
        response: z.object({
          data: z.object({
            statuses: z.tuple([
              cancel
                ? z.literal("success")
                : z.union([
                    z.object({ resting: z.object({ oid: orderId }) }),
                    z.object({ filled: z.object({ oid: orderId }) }),
                  ]),
            ]),
          }),
        }),
      });
      break;
    case "binance":
    case "bybit":
      schema = z.object({ orderId });
      break;
  }
  schema.parse(raw);
  return clientOrderId;
}
