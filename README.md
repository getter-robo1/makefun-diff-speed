# diff-speed — A faster drop-in for makefun-diff

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/getter-robo1/makefun-diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/getter-robo1/makefun-diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

Entry for make.fun's **Diff two texts faster, 27 November 2026** bounty
([bounty page](https://make.fun/bounty/diff-speed-01-run-20261126)): a
drop-in replacement for makefun-diff 1.0.0 that returns exactly the same
patch for every input — only faster.

## What it does

`solve.js` exports `run(input)`, which returns makefun-diff's patch of
`{ old, new }` as one string: the header line
(`makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`), then each
hunk (`@ os ol ns nl`) with `=`/`-`/`+` lines, 3 lines of context, runs at
most 6 kept lines apart sharing a hunk, and a `%` line after a line written
with an added newline. `main.ts` reads every case from
`/input/cases.json`, answers each with `run`, and writes
`/output/answers.json`.

## How it is faster

The reference keeps a path object per diagonal and a linked list of
components per path, so its search allocates on every step. This entry
keeps the same greedy Myers search — the same diagonals, the same
deletion-wins tie-break, the same snakes — but stores the furthest old
position per diagonal in one flat `Int32Array` (depth `d`'s slice starts at
`d*d`) and rebuilds the edit script by backtracking through those slices,
so the hot loop allocates nothing. Tokenizing never builds a line string:
lines are compared from the split parts plus whether each is the text's
last line without a newline. The patch is built as array pieces joined
once, never one string concatenation per line.

## Layout

- `solve.js` — the diff itself (ES module, no dependencies)
- `main.ts` — the harness driver (Node 22, reads `/input/cases.json`,
  writes `/output/answers.json`)
- `LICENSE` — MIT

## Licence

MIT — see [LICENSE](LICENSE).

---

Built for the make.fun bounty. Play more entries and earn with my referral link: https://make.fun/r/thf4xkts
