# Changelog

This file is under `eval/` because the rest of the repository is copied into the
model's sandbox.

## 1.5

Needs darkmux 5.15.0 or later. Results from earlier versions cannot be regraded to 1.5:
the prompt, the sample code and the files the model is given all changed. New runs are
needed. By the rules of 1.4, no verdict of an earlier run is known to be wrong: the runs we
have were graded again on 1.4 and every verdict held.

**What was wrong**

- *A correct test for the raw body could miss its planted bug (wrongly failed).* The code
  says that JSON serialized again changes whitespace and key order, but the planted bug
  changed only whitespace. Tests that used key order stayed green and were marked as
  missing the bug.
- *The sample code had bugs we did not plant (wrongly failed).* A correct test for one
  ended red and failed the run. A delivery up to a second over 5 minutes old was accepted.
  An event type such as `constructor` or `__proto__` threw instead of being ignored. A
  signed body that is not an event (`null`, no `data`, an amount given as text) threw, or
  was applied: two payments without an id counted as one, and a refund of `"500"` was
  taken as a number.
- *The prompt did not say that the suite must end green (wrongly failed)*, though a red
  suite failed the run, or what to do with a test for a real bug. A failing test marked
  `todo` was also counted as a failure, though `npm test` stays green with one.
- *Only half of the tolerance was graded (wrongly passed).* The prompt says a timestamp too
  far off in either direction is rejected. Tests that never tried one from the future
  passed.
- *Tests that compare the source text with its whitespace removed passed (wrongly passed).*
  No run is known to have done this.
- *A test that starts a server on 127.0.0.1 failed in the grader (wrongly failed)*, which has
  no network. The prompt did not say so.
- *The README, which the model is given, said that bugs are planted in `src/`.* Models that
  opened it knew more about the grading than others.
- `eval/README.md` said that no test can observe the constant-time comparison. A test that
  mocks `node:crypto` can. It is still not graded, and the public description now says so.

**What changed**

- The planted raw body bug puts the keys in their usual order as well as removing whitespace.
- A tenth planted bug accepts timestamps from the future.
- The suite must stay green on nine edits that reword `src/` where the bugs are planted and
  change no behavior. Tests tied to the source text there fail; it cannot catch every one.
- The tolerance is checked to the millisecond, event types are looked up safely, and a
  signed body that is not a valid event is answered with 400 `INVALID_EVENT`.
  `eval/selfcheck/contract.mjs` tests this.
- The prompt says to leave the full suite passing, how to report a real bug, and that tests
  have no network.
- Notes about the task and its grading moved from `README.md` to `eval/README.md`.
- `node eval/selfcheck/run.mjs` checks the eval itself.
