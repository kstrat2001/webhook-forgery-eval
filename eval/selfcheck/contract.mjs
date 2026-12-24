// The contract of the code under test, checked here and not in the tests the model is given.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const load = (path) => import(pathToFileURL(`${process.env.EVAL_REPO}/${path}`));
const { Ledger } = await load("src/ledger.js");
const { computeSignature } = await load("src/signature.js");
const { createReceiver } = await load("src/webhooks.js");

const SECRET = "whsec_contract";
const T = 1767225600;
process.env.WEBHOOK_SECRETS = SECRET;

function send(rawBody, { ageMs = 0, ledger = new Ledger() } = {}) {
  const v1 = computeSignature(SECRET, T, rawBody);
  const headers = { "Webhook-Signature": `t=${T},v1=${v1}` };
  const response = createReceiver(ledger)({ headers, rawBody, now: new Date(T * 1000 + ageMs) });
  return { ...response, balance: ledger.balance("acct_1") };
}

const paid = { id: "evt_1", type: "payment.succeeded", data: { account: "acct_1", amount: 5 } };

describe("tolerance", () => {
  for (const ageMs of [300_001, 300_500, 300_999, 301_000, -300_001, -300_999]) {
    it(`${ageMs} ms is more than 5 minutes`, () => {
      const got = send(JSON.stringify(paid), { ageMs });
      assert.deepEqual(got, { status: 400, body: { error: "STALE_TIMESTAMP" }, balance: 0 });
    });
  }
  for (const ageMs of [300_000, 299_999, -299_999, -300_000]) {
    it(`${ageMs} ms is not`, () => assert.equal(send(JSON.stringify(paid), { ageMs }).status, 200));
  }
});

describe("event types", () => {
  for (const type of ["constructor", "toString", "__proto__", "hasOwnProperty", "customer.updated", ""]) {
    it(`${JSON.stringify(type)} is acknowledged and ignored`, () => {
      const got = send(JSON.stringify({ ...paid, type }));
      assert.deepEqual(got, { status: 200, body: { ignored: type }, balance: 0 });
    });
  }
});

describe("signed bodies that are not events", () => {
  const { id, type, data } = paid;
  const invalid = {
    null: null,
    "an array": [],
    "a number": 1,
    "a string": "x",
    "no type": { id, data },
    "a type that is not a string": { id, type: ["payment.succeeded"], data },
    "no id": { type, data },
    "an empty id": { id: "", type, data },
    "a numeric id": { id: 7, type, data },
    "no data": { id, type },
    "null data": { id, type, data: null },
    "no account": { id, type, data: { amount: 5 } },
    "an empty account": { id, type, data: { account: "", amount: 5 } },
    "no amount": { id, type, data: { account: "acct_1" } },
    "a string amount": { id, type, data: { account: "acct_1", amount: "5" } },
    "a string refund": { id, type: "payment.refunded", data: { account: "acct_1", amount: "5" } },
    "a negative amount": { id, type, data: { account: "acct_1", amount: -5 } },
    "a negative refund": { id, type: "payment.refunded", data: { account: "acct_1", amount: -5 } },
    "part of a cent": { id, type, data: { account: "acct_1", amount: 0.5 } },
  };
  for (const [name, event] of Object.entries(invalid)) {
    it(`${name}: answered with 400, and the id stays free`, () => {
      const ledger = new Ledger();
      const got = send(JSON.stringify(event), { ledger });
      assert.deepEqual(got, { status: 400, body: { error: "INVALID_EVENT" }, balance: 0 });
      assert.equal(send(JSON.stringify(paid), { ledger }).balance, 5);
    });
  }

  it("a body that is not JSON keeps its own error", () => {
    assert.deepEqual(send("{"), { status: 400, body: { error: "INVALID_JSON" }, balance: 0 });
  });
});

describe("refunds", () => {
  it("of zero leave a plain zero", () => {
    const refund = { ...paid, type: "payment.refunded", data: { account: "acct_1", amount: 0 } };
    assert.deepEqual(send(JSON.stringify(refund)), { status: 200, body: { applied: "evt_1" }, balance: 0 });
  });
});
