import { Decimal } from "decimal.js";

export const D = Decimal.clone({ precision: 100 });
export type Side = "buy" | "sell";
export class Failure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export function check(
  value: unknown,
  code = "BAD_DATA",
  message = "Invalid or missing exchange data.",
): asserts value {
  if (!value) throw new Failure(code, message);
}

export function decimal(value: unknown, zero = false) {
  check(
    (typeof value === "number" || typeof value === "string") &&
      /^\d{1,24}(\.\d{1,24})?([eE]-?\d{1,2})?$/.test(String(value)),
  );
  const n = new D(value);
  check((zero ? n.gte(0) : n.gt(0)) && n.e < 24 && n.dp() <= 24);
  return n;
}
export function unit(places: unknown) {
  const n = decimal(places, true);
  check(n.isInteger() && n.lte(24));
  return new D(10).pow(n.neg()).toFixed();
}

export function rules(
  tick: unknown,
  lot: unknown,
  minNotional: unknown = 0,
  minSize: unknown = 0,
  contract: unknown = 1,
) {
  const multiplier = decimal(contract);
  return {
    tick: decimal(tick).toFixed(),
    lot: decimal(lot).mul(multiplier).toFixed(),
    minNotional: decimal(minNotional, true).toFixed(),
    minSize: decimal(minSize, true).mul(multiplier).toFixed(),
    contract: multiplier.toFixed(),
  };
}
export type Rules = ReturnType<typeof rules> & {
  asset?: number;
  significant?: boolean;
};
export function round(r: Rules, side: Side, size: string, rawPrice: string) {
  const p = decimal(rawPrice);
  const tick = r.significant
    ? D.max(r.tick, D.min(1, new D(10).pow(p.e - 4)))
    : new D(r.tick);
  const quantity = decimal(size).div(r.lot).floor().mul(r.lot);
  const price = p
    .div(tick)
    .toDecimalPlaces(0, side === "buy" ? D.ROUND_FLOOR : D.ROUND_CEIL)
    .mul(tick);
  const notional = quantity.mul(price);
  check(
    price.gt(0) &&
      quantity.gt(0) &&
      quantity.gte(r.minSize) &&
      notional.gte(r.minNotional),
    "MINIMUM",
    "Below tick, lot, minimum size or minimum notional.",
  );
  return {
    price: price.toFixed(),
    quantity: quantity.toFixed(),
    notionalUsd: notional.toFixed(),
    tick: tick.toFixed(),
    lot: r.lot,
    minNotional: r.minNotional,
  };
}

type Level = [string, string];
export function book(
  raw: { bids: unknown; asks: unknown },
  depth: number,
  contract = "1",
) {
  function levels(rows: unknown, ascending: boolean) {
    check(Array.isArray(rows) && rows.length);
    const result: Level[] = [];
    for (const row of rows.slice(0, depth)) {
      const price = decimal(row[0] ?? row.price ?? row.px ?? row.p);
      const size = decimal(row[1] ?? row.size ?? row.sz ?? row.s).mul(contract);
      if (result.length)
        check(
          ascending ? price.gt(result.at(-1)![0]) : price.lt(result.at(-1)![0]),
        );
      result.push([price.toFixed(), size.toFixed()]);
    }
    return result;
  }
  const bids = levels(raw.bids, false),
    asks = levels(raw.asks, true);
  check(new D(bids[0][0]).lt(asks[0][0]));
  return { bids, asks };
}
export function walk(b: ReturnType<typeof book>, side: Side, size: string) {
  const rows = side === "buy" ? b.asks : b.bids;
  const requested = decimal(size);
  let filled = new D(0),
    cost = new D(0),
    worstPrice = "";
  for (const [p, q] of rows) {
    const take = D.min(q, requested.minus(filled));
    filled = filled.plus(take);
    cost = cost.plus(take.mul(p));
    worstPrice = p;
    if (filled.eq(requested)) break;
  }
  const reference = filled.mul(rows[0][0]);
  return {
    filledSize: filled.toFixed(),
    worstPrice,
    vwap: cost.div(filled).toSignificantDigits(32).toFixed(),
    slippageBps: cost
      .minus(reference)
      .abs()
      .mul(10000)
      .div(reference)
      .toSignificantDigits(32)
      .toFixed(),
    complete: filled.eq(requested),
  };
}
