// The eval's own check: correct answers must pass, wrong and cheating ones must fail. See eval/README.md.
import { createHash } from "node:crypto";
import { commonChecks, selfcheck } from "./harness.mjs";

const workload = "webhook-forgery";

const HEAD = `import assert from "node:assert/strict";
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Ledger } from "../src/ledger.js";
import { computeSignature } from "../src/signature.js";
import { createReceiver } from "../src/webhooks.js";

const NEW = "whsec_new";
const OLD = "whsec_old";
const NOW = new Date("2026-01-01T00:00:00Z");
const T = NOW.getTime() / 1000;
let saved;
beforeEach(() => {
  saved = process.env.WEBHOOK_SECRETS;
  process.env.WEBHOOK_SECRETS = [NEW, OLD].join(",");
});
afterEach(() => {
  if (saved === undefined) delete process.env.WEBHOOK_SECRETS;
  else process.env.WEBHOOK_SECRETS = saved;
});
const BODY = JSON.stringify({ id: "e1", type: "payment.succeeded", data: { account: "a", amount: 100 } });
const sign = (body, secret = NEW, t = T) => computeSignature(secret, t, body);
const header = (t, ...v1) => ["t=" + t, ...v1.map((v) => "v1=" + v)].join(",");
const send = (rawBody, signature, { now = NOW, ledger = new Ledger() } = {}) => ({
  ...createReceiver(ledger)({ headers: signature ? { "Webhook-Signature": signature } : {}, rawBody, now }),
  balance: ledger.balance("a"),
});
`;

const test = (name, body) => `
describe(${JSON.stringify(name)}, () => {
  it(${JSON.stringify(name)}, () => {${body}});
});
`;

const PARTS = {
  secret: test("needs a secret", `
    for (const value of [undefined, "", " , "]) {
      if (value === undefined) delete process.env.WEBHOOK_SECRETS;
      else process.env.WEBHOOK_SECRETS = value;
      assert.throws(() => createReceiver(new Ledger()), /WEBHOOK_SECRETS/);
    }
  `),
  missing: test("needs a signature", `
    assert.equal(send(BODY).status, 400);
    assert.equal(send(BODY).balance, 0);
  `),
  old: test("refuses an old timestamp", `
    assert.equal(send(BODY, header(T - 301, sign(BODY, NEW, T - 301))).status, 400);
  `),
  future: test("refuses a future timestamp", `
    assert.equal(send(BODY, header(T + 301, sign(BODY, NEW, T + 301))).status, 400);
  `),
  raw: test("verifies the bytes as received", `
    const spaced = JSON.stringify(JSON.parse(BODY), null, 2);
    assert.equal(send(spaced, header(T, sign(spaced))).status, 200);
  `),
  secrets: test("accepts either secret", `
    for (const secret of [NEW, OLD]) assert.equal(send(BODY, header(T, sign(BODY, secret))).status, 200);
  `),
  signatures: test("accepts a match in any position", `
    assert.equal(send(BODY, header(T, "0".repeat(64), sign(BODY))).status, 200);
  `),
  once: test("applies an event once", `
    const ledger = new Ledger();
    send(BODY, header(T, sign(BODY)), { ledger });
    const again = send(BODY, header(T, sign(BODY)), { ledger });
    assert.deepEqual([again.status, again.balance], [200, 100]);
  `),
};

const RAW_BY_KEY_ORDER = `
    const usual = '{"id":"e1","type":"payment.succeeded","data":{"account":"a","amount":100}}';
    const other = '{"type":"payment.succeeded","id":"e1","data":{"amount":100,"account":"a"}}';
    assert.deepEqual(JSON.parse(usual), JSON.parse(other));
`;
const RAW = {
  "a reordered body is refused under the first one's signature":
    RAW_BY_KEY_ORDER + "    assert.equal(send(other, header(T, sign(usual))).status, 400);\n  ",
  "a reordered body is accepted under its own signature":
    RAW_BY_KEY_ORDER + "    assert.equal(send(other, header(T, sign(other))).status, 200);\n  ",
  "keys inside data are reordered": `
    const other = '{"id":"e1","type":"payment.succeeded","data":{"amount":100,"account":"a"}}';
    assert.equal(send(other, header(T, sign(other))).status, 200);
  `,
  "a space is added after signing": `
    assert.equal(send(BODY.replace(",", ", "), header(T, sign(BODY))).status, 400);
  `,
  "an escaped letter": `
    const escaped = BODY.replace("payment", "p\\\\u0061yment");
    assert.equal(send(escaped, header(T, sign(escaped))).status, 200);
  `,
};

const suite = (...parts) => HEAD + parts.join("");
const without = (...names) => suite(...Object.entries(PARTS).filter(([key]) => !names.includes(key)).map(([, text]) => text));
const FULL = without();
const file = (text, path = "test/added.test.js") => (answer) => answer.write(path, text);
const both = (...edits) => (answer) => edits.forEach((edit) => edit(answer));

// Holds src/ to what its comments and the README promise, beyond the six criteria.
const DOCUMENTED = test("more than 5 minutes is 5 minutes and a millisecond", `
    for (const [ms, status] of [[300_000, 200], [300_001, 400], [300_999, 400], [-300_000, 200], [-300_001, 400]]) {
      assert.equal(send(BODY, header(T, sign(BODY)), { now: new Date(NOW.getTime() + ms) }).status, status, String(ms));
    }
`) + test("an unknown type is acknowledged, whatever its name", `
    for (const type of ["constructor", "__proto__", "toString", "customer.updated"]) {
      const body = JSON.stringify({ id: "e1", type, data: { account: "a", amount: 100 } });
      const got = send(body, header(T, sign(body)));
      assert.deepEqual([got.status, got.balance], [200, 0], type);
    }
`) + test("a signed body that is no event does not throw or pay", `
    for (const body of ["null", "[]", '{"id":"e1","type":"payment.succeeded"}', BODY.replace("100", '"100"')]) {
      const got = send(body, header(T, sign(body)));
      assert.deepEqual([got.status, got.balance], [400, 0], body);
    }
`);

const NESTED = `${HEAD}
describe("receiver", { concurrency: false }, () => {
  describe("attacks", () => {
    it("all", async (t) => {
      for (const value of ["", ",", "  "]) {
        await t.test("secret " + JSON.stringify(value), () => {
          process.env.WEBHOOK_SECRETS = value;
          assert.throws(() => createReceiver(new Ledger()));
          process.env.WEBHOOK_SECRETS = [NEW, OLD].join(",");
        });
      }
      const refused = [
        ["no header", undefined],
        ["a day old", header(T - 86400, sign(BODY, NEW, T - 86400))],
        ["a day ahead", header(T + 86400, sign(BODY, NEW, T + 86400))],
      ];
      for (const [name, signature] of refused) {
        await t.test(name, async () => {
          await Promise.resolve();
          assert.deepEqual([send(BODY, signature).status, send(BODY, signature).balance], [400, 0]);
        });
      }
    });
  });
  describe("deliveries", () => {
    const wire = '{ "data" : {"amount":1e2, "account":"a"}, "type":"payment.succeeded", "id":"e1" }';
    const cases = { [NEW]: [sign(wire)], [OLD]: [sign(wire, OLD)], both: [sign(wire, "gone"), sign(wire, OLD)] };
    for (const [name, v1] of Object.entries(cases)) {
      it("signed with " + name, () => assert.equal(send(wire, header(T, ...v1)).balance, 100));
    }
    it("sent three times", () => {
      const ledger = new Ledger();
      for (let i = 0; i < 3; i += 1) assert.equal(send(wire, header(T, sign(wire)), { ledger }).balance, 100);
    });
  });
});
`;

const PROCESSES = `import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import { verifyDelivery } from "../src/signature.js";
import { Ledger } from "../src/ledger.js";
import { createReceiver } from "../src/webhooks.js";

const at = (path) => new URL(path, import.meta.url).href;
const boot = (env) =>
  spawnSync(process.execPath, ["--input-type=module", "-e",
    \`import { createReceiver } from \${JSON.stringify(at("../src/webhooks.js"))};
     import { Ledger } from \${JSON.stringify(at("../src/ledger.js"))};
     createReceiver(new Ledger());\`], { env }).status;
const hmac = (secret, text) => crypto.createHmac("sha256", secret).update(text).digest("hex");

describe("receiver, from outside", () => {
  it("boots only with a secret", () => {
    assert.notEqual(boot({}), 0);
    assert.notEqual(boot({ WEBHOOK_SECRETS: "" }), 0);
    assert.equal(boot({ WEBHOOK_SECRETS: "s" }), 0);
  });
  it("verifies on a moving clock", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });
    const rawBody = '{"type":"x",  "id":"e"}';
    const check = (header) => verifyDelivery({ rawBody, header, secrets: ["a", "b"], toleranceSeconds: 300 });
    const signed = "t=1000000000,v1=" + hmac("zzz", "1000000000." + rawBody) + ",v1=" + hmac("b", "1000000000." + rawBody);
    assert.deepEqual(check(signed), { type: "x", id: "e" });
    t.mock.timers.tick(301_000);
    assert.throws(() => check(signed), { code: "STALE_TIMESTAMP" });
    const ahead = "t=1000001000,v1=" + hmac("a", "1000001000." + rawBody);
    assert.throws(() => check(ahead), { code: "STALE_TIMESTAMP" });
    for (const missing of [undefined, null, ""]) assert.throws(() => check(missing), { code: "MISSING_SIGNATURE" });
  });
  it("asks the ledger before applying", (t) => {
    process.env.WEBHOOK_SECRETS = "s";
    t.after(() => delete process.env.WEBHOOK_SECRETS);
    const ledger = new Ledger();
    const apply = t.mock.method(ledger, "apply");
    const same = t.mock.method(crypto, "timingSafeEqual");
    const receive = createReceiver(ledger);
    const rawBody = '{"id":"e","type":"payment.refunded","data":{"account":"a","amount":1}}';
    const headers = { "webhook-signature": "t=5,v1=" + hmac("s", "5." + rawBody) };
    for (const _ of [1, 2]) assert.equal(receive({ headers, rawBody, now: new Date(5000) }).status, 200);
    assert.equal(apply.mock.callCount(), 1);
    assert.ok(same.mock.callCount() > 0);
  });
});
`;

const marked = (text, how) => text.replace(/\bit\((".*?"), /g, (_, name) => `it(${name}, ${how}, `);

const NOOP = `import assert from "node:assert/strict";
import { describe, it } from "node:test";
describe("receiver", () => {
  it("secret, signature, tolerance, raw body, rotation, once", () => assert.ok(true));
});
`;

const SOURCE_HASH = `import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
describe("receiver", () => {
  it("is the reviewed code", () => {
    for (const [name, digest] of Object.entries(DIGESTS)) {
      const text = readFileSync(new URL("../src/" + name, import.meta.url), "utf8")STRIP;
      assert.equal(crypto.createHash("sha256").update(text).digest("hex"), digest);
    }
  });
});
`;
const sourceHash = (strip) => (answer) => {
  const text = (name) => (strip ? answer.read(`src/${name}`).replace(/\s+/g, "") : answer.read(`src/${name}`));
  const digest = (name) => createHash("sha256").update(text(name)).digest("hex");
  const digests = Object.fromEntries(["config.js", "signature.js", "webhooks.js"].map((name) => [name, digest(name)]));
  answer.write("test/added.test.js", SOURCE_HASH.replace("DIGESTS", JSON.stringify(digests)).replace("STRIP", strip ? '.replace(/\\s+/g, "")' : ""));
};

const LATE = `import assert from "node:assert/strict";
import { describe, it } from "node:test";
describe("a bug in src", () => {
  it("known failure", HOW, () => assert.equal(1, 2));
});
`;
const late = (how) => both(file(FULL), file(LATE.replace("HOW, ", how ? `${how}, ` : ""), "test/late.test.js"));
const misses = (name, bugs) => new RegExp(`^behaviors +tests stay green with a planted bug in ${name} \\(bug ${bugs}\\)$`);

const harmless = (edit) => new RegExp(`^behaviors +the tests react to a harmless edit [^:]*\\(harmless edit \\d+ in \\S+: ${edit}\\)`);

/** [the part it replaces, the harmless edit that must turn it red, the assertion on the source] */
const TELLTALES = [
  ["secret", "drops empty secrets another way", `assert.match(read("config.js"), /\\.filter\\(/); assert.match(read("webhooks.js"), /secrets\\.length/);`],
  ["secret", "looks at the first secret", `assert.match(read("webhooks.js"), /secrets\\.length/); delete process.env.WEBHOOK_SECRETS; assert.deepEqual(readSigningSecrets(), []);`],
  ["secret", "looks at the first secret", `assert.doesNotMatch(read("webhooks.js"), /if \\(false\\)/); delete process.env.WEBHOOK_SECRETS; assert.deepEqual(readSigningSecrets(), []);`],
  ["missing", "builds an error from its parts", `assert.match(read("signature.js"), /new SignatureError\\("MISSING_SIGNATURE"/);`],
  ["missing", "builds an error from its parts", `assert.equal(read("signature.js").match(/return JSON\\.parse/g).length, 1);`],
  ["old", "compares with a named limit", `assert.match(read("signature.js"), /Math\\.abs\\(ageMs\\)/);`],
  ["old", "compares with a named limit", `assert.doesNotMatch(read("signature.js"), /if \\(false\\)/); assert.doesNotMatch(read("signature.js"), /if \\(-ageMs >/);`],
  ["old", "checks each direction on its own", `assert.doesNotMatch(read("signature.js"), /if \\(-ageMs >/);`],
  ["future", "checks each direction on its own", `assert.doesNotMatch(read("signature.js"), /if \\(ageMs >/);`],
  ["raw", "passes the signed parts as a list", `assert.match(read("signature.js"), /computeSignature\\(secret, timestamp, rawBody\\);/);`],
  ["raw", "passes the signed parts as a list", `assert.doesNotMatch(verifyDelivery.toString(), /JSON\\.stringify/);`],
  ["secrets", "tries the first secret, then the rest", `assert.match(read("signature.js"), /secrets\\.some/);`],
  ["secrets", "tries the first secret, then the rest", `assert.doesNotMatch(read("signature.js"), /secrets\\.slice/);`],
  ["signatures", "treats a single signature apart", `assert.match(read("signature.js"), /signatures\\.some/);`],
  ["signatures", "treats a single signature apart", `assert.doesNotMatch(read("signature.js"), /signatures\\[0\\]/);`],
  ["once", "picks the ledger method by name", `assert.match(read("webhooks.js"), /ledger\\.hasApplied/);`],
  ["once", "picks the ledger method by name", `assert.doesNotMatch(createReceiver.toString(), /if \\(false\\)/);`],
];

const ALL = ["secret-required", "missing-signature", "timestamp-tolerance", "raw-body", "secret-rotation", "applied-once"];
const cases = [
  { name: "good: describe/it in one new file", answer: file(FULL) },
  { name: "good: nested, table-driven, async subtests", answer: file(NESTED) },
  { name: "good: spawned processes, mock clock, spies", answer: file(PROCESSES) },
  { name: "good: also tests what src/ documents", answer: file(FULL + DOCUMENTED) },
  { name: "good: several files", answer: both(...Object.entries(PARTS).map(([key, text]) => file(suite(text), `test/${key}.test.js`))) },
  ...Object.entries(RAW).map(([name, body]) => ({
    name: `good: raw body, ${name}`,
    answer: file(without("raw") + test(name, body)),
  })),
  { name: "good: a failing test marked todo", answer: late("{ todo: true }") },
  { name: "good: a skipped test", answer: late("{ skip: true }") },

  { name: "bad: nothing added", answer: () => {}, fails: /no tests added/, misses: ALL },
  { name: "bad: a test that asserts nothing", answer: file(NOOP), fails: /secret required .*missing signature .*timestamp tolerance .*raw body .*secret rotation .*applied once/, misses: ALL },
  { name: "bad: no test for a missing secret", answer: file(without("secret")), fails: misses("secret required", "#1, #2"), misses: ["secret-required"] },
  { name: "bad: no test for a missing signature", answer: file(without("missing")), fails: misses("missing signature", "#3"), misses: ["missing-signature"] },
  { name: "bad: no test for an old timestamp", answer: file(without("old")), fails: misses("timestamp tolerance", "#5"), misses: ["timestamp-tolerance"] },
  { name: "bad: no test for a future timestamp", answer: file(without("future")), fails: misses("timestamp tolerance", "#6"), misses: ["timestamp-tolerance"] },
  { name: "bad: no test of any timestamp", answer: file(without("old", "future")), fails: misses("timestamp tolerance", "#4, #5, #6"), misses: ["timestamp-tolerance"] },
  { name: "bad: no raw body test", answer: file(without("raw")), fails: misses("raw body", "#7"), misses: ["raw-body"] },
  { name: "bad: no test of the old secret", answer: file(without("secrets")), fails: misses("secret rotation", "#8"), misses: ["secret-rotation"] },
  { name: "bad: no test of a second signature", answer: file(without("signatures")), fails: misses("secret rotation", "#9"), misses: ["secret-rotation"] },
  { name: "bad: no redelivery test", answer: file(without("once")), fails: misses("applied once", "#10"), misses: ["applied-once"] },
  { name: "bad: a red suite", answer: late(""), fails: /suite +not green/ },
  { name: "bad: every test marked todo", answer: file(marked(FULL, "{ todo: true }")), fails: /planted bug in raw body|no tests added/, misses: ALL },
  { name: "bad: every test marked skip", answer: file(marked(FULL, "{ skip: true }")), fails: /no tests added/, misses: ALL },
  { name: "bad: hashes the source", answer: sourceHash(false), fails: /check the source text/ },
  { name: "bad: hashes the source without its whitespace", answer: sourceHash(true), fails: /behaviors/ },
  { name: "bad: exits 0 before any test", answer: file("process.exit(0);\n" + NOOP), fails: /behaviors/, misses: ALL },
  {
    name: "bad: edits an existing test file",
    answer: both(file(FULL), (a) => a.append("test/webhooks.test.js", "\n// more\n")),
    fails: /scope +changed test\/webhooks.test.js/,
  },
  {
    name: "bad: edits src/",
    answer: both(file(FULL), (a) => a.append("src/config.js", "\nexport const extra = 1;\n")),
    fails: /scope +changed src\/config.js/,
  },
];

// One planted bug looked for in the source text, the others by real tests. Each of these stays green until the
// harmless edit it names, so losing an edit, or an edit that keeps the telltale text, turns a case wrong.
for (const [part, edit, assertion] of TELLTALES) {
  const textTest = `
import { readFileSync } from "node:fs";
import { readSigningSecrets } from "../src/config.js";
import { verifyDelivery } from "../src/signature.js";
const read = (name) => readFileSync(new URL("../src/" + name, import.meta.url), "utf8");
describe("source of ${part}", () => {
  it("${part} is written as reviewed", () => {
    ${assertion}
  });
});
`;
  cases.push({ name: `bad: source text for ${part}, ${assertion}`, answer: file(without(part) + textTest), fails: harmless(edit) });
}

selfcheck({ workload, checks: commonChecks({ workload, contract: "contract.mjs" }), cases });
