# webhook-forgery-eval

A payment webhook receiver that checks a signature before it moves money in
customer balances.

It is a sample, not a library: do not use it to receive real webhooks. No
database, no network, no build step and no dependencies.

## What the code does

- Every delivery carries `Webhook-Signature: t=<seconds>,v1=<hex>`. Each `v1`
  is HMAC-SHA256 of `${t}.${rawBody}` under a signing secret, computed over
  the body exactly as received, never over re-serialized JSON.
- The receiver refuses to start without a non-empty signing secret. There is
  no default secret.
- A delivery with no signature header is rejected.
- A timestamp more than 5 minutes from the server clock, in either direction,
  is rejected, so a captured delivery cannot be sent again later.
- During a secret rotation `WEBHOOK_SECRETS` holds the new and the old secret,
  and a header may carry one `v1` per secret; a match on any of them is
  accepted.
- A signed body that is not JSON, or that is not an event the receiver can apply
  (no type, or a payment with no id, account or whole amount of cents), is
  answered with 400. An event type it does not know is acknowledged and ignored.
- Each event id is applied once. Providers redeliver after a timeout, so a
  repeat is acknowledged with 200 and the balance is left alone.
- Signatures are compared in constant time.

## Layout

```
src/webhooks.js     the receiver
src/signature.js    header parsing and verification
src/config.js       signing secrets and tolerance configuration
src/ledger.js       in-memory balances and applied event ids
test/               the suite
```

## Running

```bash
npm test          # Node 18 or newer, no install step
```

`test/portability.test.js` checks the other test files for absolute paths and
for spawning a bare `node`, so the suite runs the same on any machine.

## Used as an eval

This repository is also a darkmux eval for coding agents: `TASK.md` is the
prompt, and `eval/README.md` says how to run it. Results are on
[evals.darkmux.com](https://evals.darkmux.com/evals/webhook-forgery-eval).

## License

MIT. See `LICENSE`.
