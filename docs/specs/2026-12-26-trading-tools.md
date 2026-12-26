# Guarded trading tools 0.1.0

## Goal

Expose typed market data, order calculations, account reads and guarded trading for ten venues through an ESM tool factory, examples and a CLI.

## Decisions

- Use AI SDK tools with strict Zod inputs, decimal strings, normalized symbols and real Siebly REST clients. Keep credentials in the environment and errors local and generic.
- Default to previews. Require explicit live configuration and per-call confirmation for writes. Apply allowlists, instrument constraints, price protection and cumulative limits before signing. Serialize writes and persist optional ownership records for cancellation.
- Use bounded requests, preserve venue attribution and disclose Hyperliquid fees.

## Acceptance criteria

All ten clients support depth, quotes, rules, previews and supported account and order operations. Invalid or unsafe calls return structured failures. CLI schemas and examples work from the packed package.

## Test plan

Exercise real clients against loopback with ephemeral credentials, checking attribution, decimal calculations, caps, ownership, failure handling and CLI behavior. Run typecheck, build, formatting, offline tests and a temporary package install. Gate external keyless checks behind VERCEL_AI_TOOLS_LIVE_DATA=1 and keep production APIs out of local verification.

## Verification and implementation notes

- Market requests use protected immediate-or-cancel limits at the worst required L2 price. Reserve cumulative and open capacity before signing, including unknown outcomes.
- The Bitget v2 spot market methods require credentials, so use v3 public spot data. Use the SDK asset resolver for Hyperliquid.
- Add a testnet-only option for external verification under the no-production rule. Keep the default opt-in public suite across all ten venues and test its calls on loopback.
