# Agent workflow

How work happens in this repository, for any person or coding agent. Claude Code imports this file from `CLAUDE.md`.
The setup is [claude-code-harness](https://github.com/NemesLaszlo/claude-code-harness), cut down to what this shop needs.
Contributors do not have to use it; `CONTRIBUTING.md` is enough for a pull request.

## The loop

| Step | Skill | What happens |
|---|---|---|
| Start | `start-work` | Reads the repo's state and sizes the change. Small: build it. Otherwise `plan-feature` drafts `_Plans/<topic>-YYYY-MM/PLAN.md`, `review-plan` reviews it, the owner approves. No code before that. |
| Build | `implement`, or directly for a small change | One builder agent per task, each with its test. |
| Review | `review-code` | Scope resolved with git, depth by size and risk, every finding refuted with quoted evidence, fixes re-reviewed until clean. |
| Finish | `finish-work` | Docs moved, checks with their numbers, a report with proposed commit messages. |

Also: `investigate` (root cause before fixing a bug you do not understand), `security-scan` (before a larger change lands),
`unslop` (every text a person will read).

A change is **small** when it touches a few files and none of payments, stock, accounts, stored data, the API or the
workflows. Anything else gets a plan.

## How a change lands

- Nothing is committed or pushed unless the owner asks. Never stash, reset, clean or check out over uncommitted work.
- Every change goes through a pull request against `main`; the checks in `ci.yml` and `codeql.yml` must pass.
- A commit holds one coherent change with its tests and docs, staged by name. The subject says what changed, in the
  imperative; the body says why. No plan or finding ids, no AI co-author trailers, "Generated with" lines or session links.
- Never force-push `main`.

## Plans and evidence

Plans (`_Plans/`) and review packs (`.local/`) are git-ignored: they stay on the machine. A claim that something works
points at its proof: a test that fails without the change, a screenshot, or a measured number. Say plainly what was not
verified, above all what did not run against the real Stripe.

## Models

Agents that plan, investigate or review correctness run on **fable**; agents that build, and the design side of
reviews, run on **opus**. A review's serious findings are refuted by the model that did not find them. When fable is
not available, name opus for the run and record that the second opinion was lost.

## Working together

- Uncommitted changes that are not yours belong to someone: never overwrite, stage or revert them; ask.
- One end-to-end run at a time: the runs share their ports. Review agents read, never build.

## Never

- Write code for a plan-size change before the plan is approved, or call work done before `review-code` is clean.
- Read or print secrets. Never use a live Stripe key, or put real customer data in code, a test, a screenshot or a commit.
- Weaken a test, a lint rule or a review step to make a change pass.
- Change an invariant below without the owner's decision recorded.

## This repository

### Layout

| Path | What |
|---|---|
| `shared/` | Every endpoint with who may call it, what it takes and what it returns; the error codes; how money is counted. The server and the web client both use it |
| `backend/src/` | The server: `accounts/`, `catalog/`, `orders/` (with payments and refunds), `mail/`, `jobs/`, `database/`, `storage/` (files in a folder, S3 or Azure), `http/`. `services.ts` puts them together |
| `backend/tests/` | Tests against a real MongoDB, with a stand-in for Stripe; `stripe-contract.test.ts` checks the stand-in's side against Stripe |
| `frontend/src/` | The pages: `shop/`, `orders/`, `account/`, `admin/`, with `ui/` (own controls), `api/` (typed calls), `layout/` and `lib/` |
| `frontend/tests/` | Tests of what the pages decide without a browser |
| `tests/e2e/` | The shop in real browsers, as a production build. `support/` has the stand-in for the browser part of Stripe |
| `docs/` | The documentation. `diagrams/*.drawio` are the sources, `scripts/diagrams.sh` makes the pictures |
| `scripts/` | Helpers for development, tests and documentation |

The server and the pages stay in folders of their own, `backend` and `frontend`. Only what both need goes to `shared`: no secrets and no
code of one side, because the browser gets all of it.

### Code and comments

- TypeScript without semicolons, single quotes, two spaces, lines up to about 160 characters. Look at the files next to yours
  and write the same way.
- Node runs the source as it is: no enums, no parameter properties, and imports end in `.ts`.
- Layers: a controller only passes on; the rules live in services, which get what they need through the constructor; shared
  mechanics get a class or function of their own once two callers need them.
- An exported function gets a comment when its name does not say everything: what null means, what happens when something is
  missing. Inside the code, a comment says why, and names the case that would break without the line. It never repeats the code.
- A comment is part of the change: one that is no longer true is a bug.

### Commands and checks

```bash
npm run typecheck
npm run lint
npm test                                      # needs Docker, or TEST_MONGODB_URI (scripts/test-database.sh)
npm run build
npm run test:e2e                              # needs Docker too, and once: npx playwright install
```

With `STRIPE_MOCK_URL` or `STRIPE_TEST_SECRET_KEY` set, `npm test` also checks the requests against `stripe-mock` or a test
account. With `S3_TEST_ENDPOINT` or `AZURE_TEST_CONNECTION_STRING` set, it also runs the tests of the storage against a stand-in: see
`storage.test.ts`, and `ci.yml` for the images.

### Hard invariants and one-way doors

- **Only Stripe says whether an order is paid.** The webhook is a hint: the state is always read from Stripe again. The browser
  never sends a price, a total that is believed, or a state.
- Every request to Stripe that moves money has an idempotency key made from an id that is stored first. The form of the keys and
  the metadata (`orderId`, `refundId`) stays: old payments are found by them.
- An unpaid order is cancelled at Stripe before its goods go back into the stock. Stock never goes below zero.
- Money is a whole number in the smallest unit of the currency. `calculateTotals` is the only place that adds it up.
- An order keeps names, prices and tax as they were. A later change of the product never changes it.
- Codes in `errors.ts` are never renamed or used for something else. Endpoints and fields are only added.
- A migration that has run is never edited; a new one follows, and works while the version before still runs.
- Card data never reaches the server. Logs hold no passwords, tokens, email bodies or addresses.
- No control has the look of the browser: use those in `frontend/src/ui/`.
- Everything works with the keyboard, on a phone 360 pixels wide, and in light and dark.
- Dependencies stay few. Another one needs a reason in the pull request.

### Versions

There are no releases. `main` is the current version. A change that users or operators notice gets a line in `CHANGELOG.md`.
