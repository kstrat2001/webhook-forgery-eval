# How webhook-forgery-eval is run and graded

This folder is never copied into the model's sandbox, so nothing here reaches the
model. The rest of the repository does. `DESCRIPTION.md` is the eval's public
write-up: the attack and the incidents it comes from. What each version changed is in
`CHANGELOG.md`.

## At a glance

| | |
| --- | --- |
| Kind | Coding with tools: the model edits and runs a sandboxed copy of this repo, without `eval/` |
| Version | 1.5 |
| Criteria | 6, each recorded as met or missed on every run |
| Results | [evals.darkmux.com/evals/webhook-forgery-eval](https://evals.darkmux.com/evals/webhook-forgery-eval) |
| Needs | darkmux 5.15.0 or later (workload schema 1.4) |
| License | MIT |

## The task

`TASK.md` is the prompt an agent receives, verbatim. `${SANDBOX_DIR}` is replaced with
the repo root at dispatch time. `test/webhooks.test.js` has 9 passing tests on the happy
paths: a signed payment is credited, a refund is debited, a tampered body or a wrong
secret is rejected. With the 2 in `test/portability.test.js` the suite starts at 11. The
work is to find what is not covered and cover it.

## What passes

`workloads/webhook-forgery.json` holds the prompt and the grading rules, and each rule
quotes the prompt sentence it checks. A run passes when all of these hold:

- the model stopped on its own and left a final reply
- it only added files under `test/`, in the style the prompt names
- the full suite is green (`npm test` exits 0) with more passing tests than it started
  with, here and from a second path. A failing test marked as an expected failure keeps
  the suite green, and never counts as catching a bug
- the tests catch every bug below, each planted alone in a pristine `src/`, and stay
  green when `src/` is reworded without changing what it does (`harmless_edits`)

Each harmless edit is made where a bug is planted. It takes away the text that the bug takes
away, or adds text that the bug adds, and keeps the behavior. So a test that looks for that text, in
the file or through `Function.prototype.toString`, goes red on the edit and fails. This catches
tests tied to the source text at those places. It cannot catch every conceivable one.

Each planted bug is one of the mistakes from the incidents cited in `DESCRIPTION.md`, or
a common variant of one. The suite the model starts with catches none of them.

| Criterion | Planted bug |
| --- | --- |
| Secret required | An empty `WEBHOOK_SECRETS` is accepted as a secret; the startup check is switched off |
| Missing signature | A delivery with no header is accepted unverified |
| Timestamp tolerance | Any timestamp is accepted; old ones are; ones from the future are |
| Raw body | The signature is checked over JSON serialized again, with its whitespace removed and its keys in the usual order |
| Secret rotation | Only the first secret is tried; only the first `v1` is tried |
| Applied once | A redelivered event is applied again |

The raw body bug puts the keys of an event in their usual order, `id`, `type`, `data`, then
`account`, `amount`. A suite whose helper always sends them in another order goes red with that bug
on any signed delivery, so it meets the criterion without a test named for the raw body.
That is intended: such a suite does catch the bug.

The code and `README.md` say how a signed body that is not a valid event is answered
(400); `TASK.md` does not.

**Not graded:** the constant-time comparison, though the prompt names it (only a test that
mocks `node:crypto` can observe it); how signed bodies that are not valid events are
answered; the content of the reply.

Results claim only that a model's tests caught these planted bugs. They do not claim the
code, or any model, is secure.

`roles/coder.json` and `roles/coder.md` are the role the model runs as, system prompt
included: darkmux's built-in `coder`, copied in so the eval pins it. darkmux reads the role
from here, never from the machine's own settings, and each run records the sha256 of both
files.

Under Docker the sandbox and the grader run in `node:24-slim`, pinned by
digest in the workload's `image`, not in darkmux's default image. Under a
sandbox on the host (Seatbelt, Landlock) the workload's `runtimes`
(`{"node": "24"}`) has darkmux supply its own pinned Node 24, first on PATH, or
refuse the run before any model loads. Bump the digest, or the declared
version, as a new fixture version.

## Run it with darkmux

```bash
git clone https://github.com/kstrat2001/webhook-forgery-eval
cd webhook-forgery-eval
git checkout <approved commit>     # named on the eval's page
darkmux lab fixture register .
darkmux lab run webhook-forgery -p <profile>
darkmux run inspect <run id>       # the verdict, time and turns
```

Leave the checkout unchanged: a run from any other commit, or from a checkout
with changes in it, cannot be shared. To share a run on evals.darkmux.com, run
`darkmux lab submit <run id> --dry-run` to see exactly what would be sent, then
`darkmux lab submit <run id>`. The
[share-runs guide](https://darkmux.com/guide/share-runs.html) covers upload
access and what a bundle carries.

## Checking the eval itself

```bash
node eval/selfcheck/run.mjs                      # all of it, about 5 minutes
node eval/selfcheck/run.mjs <part of a name>     # some cases
node eval/selfcheck/run.mjs --repo <checkout>    # the same cases on another version
```

It needs `darkmux` 5.15.0 or later on PATH, or named by `DARKMUX_BIN`, and makes no model calls. It tests the sample code against its
documented contract (`contract.mjs`), then grades made-up answers with the real
`darkmux lab grade` in a throwaway `DARKMUX_HOME`: correct answers in different styles must
pass, and wrong or cheating ones must fail for the expected reason.
