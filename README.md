# Diff two texts faster — Myers diff at 20x the house baseline

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![make.fun rank](https://make.fun/badge/diff-speed-01-run-20261126/vickyair1/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![make.fun reward](https://make.fun/badge/diff-speed-01-run-20261126/vickyair1/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

**Bounty:** [Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126) — $100 over top 10 ($10 each).

## What it is

A faster drop-in for make.fun's own `makefun-diff` 1.0.0. `solve.js` exports `run(input)`, which returns byte-identical output to `makefun-diff` for every input — same edit script (Myers greedy search, deletion-preferred ties, prefix/suffix trimming, 3 lines of context, hunks merged within 6 kept lines) — at a fraction of the CPU time.

## How it is fast

- **Int-interned lines**: every distinct line is mapped once to a small integer, so all comparisons during the search are integer equality, not string equality.
- **Anchored Myers**: long runs of lines equal in both texts are found up front and used as anchors; the search only runs on the gaps between anchors instead of the whole texts.
- **Flat typed-array frontiers**: the greedy search keeps its furthest-reaching paths in preallocated `Int32Array`s, with no allocation inside the hot loop.
- **Zero per-case caching**: each case is answered alone from its own input; nothing is carried from one case to the next.

## Validation (local, kit practice set)

- Practice cases: **4/4 MATCH**, byte-identical to the reference answers.
- Warmed total over the 4 practice cases: **~500 ms**, vs the house baseline `makefun-diff` **~10,900 ms** on the same machine — about **20x faster**.
- `grade-local` on the kit: `passed=true`, 4/4 cases.

## Run it

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot <this-repo> --driver process
```

The harness runs `node /bot/main.ts` (Node 22), which reads every case from `/input/cases.json`, answers each one alone with `run()` from `solve.js`, and writes `/output/answers.json`.
