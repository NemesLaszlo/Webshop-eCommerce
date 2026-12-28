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
- Two builders at the same time get a git worktree each below `.local/worktrees/`, for parts that share no files, for example the server
  and the pages. Run `npm ci` in it first: without a `node_modules` of its own, `@webshop/shared` silently comes from the main folder.
  `_Plans/` is git-ignored and not in it, so give them its full path.

## Never

- Write code for a plan-size change before the plan is approved, or call work done before `review-code` is clean.
- Read or print secrets. Never use a live Stripe key, or put real customer data in code, a test, a screenshot or a commit.
- Weaken a test, a lint rule or a review step to make a change pass.
- Change an invariant below without the owner's decision recorded.

## This repository

How code is written in `backend/` and `frontend/`, with the patterns to follow, is in the `CLAUDE.md` of each folder. What holds for all of it is here.

### Layout

| Path | What |
|---|---|
| `shared/src/` | `api.ts` has every endpoint with who may call it, `dtos/` what they take and return, a file for each area. Also the error codes and how money is counted. The server and the web client both use it |
| `backend/src/` | The server, by kind: `controllers/`, `middlewares/`, `models/<area>/` (what is stored), `services/<area>/` (the rules), `database/`, `settings/`. The areas are `accounts`, `catalog`, `orders`, `payments`, `policies` and more. `services.ts` puts the services together, `app.ts` the server |
| `backend/tests/` | Tests against a real MongoDB, with a stand-in for Stripe, in the same areas; `payments/stripe-contract.test.ts` sends the requests of the shop to `stripe-mock`, or to a test account when a key is set |
| `frontend/src/` | The features `shop/`, `orders/`, `accounts/` and `admin/`, each with `pages/`, `components/`, `hooks/` and `lib/` inside. For all of them: `ui/` (own controls), `api/` (typed calls), `layout/`, `hooks/` and `lib/` |
| `frontend/tests/` | Tests of what the pages decide without a browser |
| `tests/e2e/` | The shop in real browsers, as a production build. `support/` has the stand-in for the browser part of Stripe |
| `docs/` | The documentation. `diagrams/*.drawio` are the sources, `scripts/diagrams.sh` makes the pictures |
| `scripts/` | Helpers for development, tests and documentation |

The server and the pages stay in folders of their own, `backend` and `frontend`. Only what both need goes to `shared`: no secrets and no
code of one side, because the browser gets all of it.

A folder says what kind of thing is in it, then comes the area, and an area has the same name everywhere. What belongs in which folder, and where something new
goes, is in `docs/architecture.md`, Folders.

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
npm test                                      # needs Docker. With TEST_MONGODB_URI, it does not start MongoDB (scripts/test-database.sh)
npm run build
npm run test:e2e                              # needs Docker too, and once: npx playwright install
```

With `STRIPE_MOCK_URL` or `STRIPE_TEST_SECRET_KEY` set, `npm test` also checks the requests against `stripe-mock` or a test
account. With `S3_TEST_ENDPOINT` or `AZURE_TEST_CONNECTION_STRING` set, it also runs the tests of the storage against a stand-in: see
`storage.test.ts`, and `ci.yml` for the Docker images of the stand-ins. A part of the tests runs with `npx vitest run --project backend orders` or `npx playwright test account --project chromium`.

| Changed | Also run or update |
|---|---|
| Something people see | all browsers, and the pictures of the guide: `node scripts/screenshots.ts`, which says at its top what it needs |
| `backend/src/services/orders/`, `backend/src/services/payments/` | the tests against Stripe, and `docs/payments.md` |
| `backend/src/services/storage/` | `storage.test.ts` against all three stores |
| What the catalog shows, or something new that changes a product | `CatalogCache`: does it have to be cleared, and is it the same for every visitor? |
| A setting | `.env.example` and the table in `docs/deployment.md`; `settings.test.ts` compares the two |
| A command of `cli.ts` | its help text, and `docs/deployment.md`, On one server |
| A collection, a job, an endpoint | `docs/architecture.md`, and the diagram when its boxes change: `bash scripts/diagrams.sh` |

### Environment quick reference

| What | Address |
|---|---|
| Pages while developing (`npm run dev`) | http://localhost:5173, which passes `/api` on to the server |
| Server while developing | http://localhost:5000, with the description of the API at `/api/openapi.json` |
| Database and mailbox while developing (`docker compose -f compose.dev.yaml up -d`) | port 27017, and http://localhost:8025 |
| The whole shop in Docker (`docker compose --profile mailbox up -d --build --wait`) | http://localhost:8080, mailbox http://localhost:8026 |
| End-to-end tests | ports 5280 and 5281 |

Settings come from `.env` in the main folder; `.env.example` explains each one. `npm run cli -- seed` fills an empty shop with demo data.

### Local test infrastructure

- The tests start MongoDB in Docker by themselves. `bash scripts/test-database.sh` keeps one running and prints the line to set. `cache.test.ts` starts a Redis of its own.
- Stripe has a stand-in on the server (`backend/tests/support/stripeStandIn.ts`) and one in the browser (`tests/e2e/support/stripe.ts`). No test needs an account.
- An agent may start any container that a test needs. Name it `webshop-test-<purpose>`, open its ports only on 127.0.0.1, and remove it at the end.
- In the tests no email leaves the shop: it stays in the `mails` collection, where `shop.mailsTo()` reads it. While developing, emails go to the mailbox on
  this computer, never to a real server.
- Not testable here: money that really moves, bank debits that take days, a real domain with its certificate, delivery of emails. Say so in the report.

### Hard invariants and one-way doors

- **Only Stripe says whether an order is paid.** The webhook is a hint: the state is always read from Stripe again. The browser
  never sends a price, a total that is believed, or a state.
- Every request to Stripe that moves money has an idempotency key made from an id that is stored first. The form of the keys and
  the metadata (`orderId`, `refundId`) stays: old payments are found by them.
- An unpaid order is canceled at Stripe before its goods go back into the stock. Stock never goes below zero.
- Money is a whole number in the smallest unit of the currency. `calculateTotals` is the only place that adds it up.
  After the payment, `backend/src/services/payments/orderMoney.ts` decides about the money: what went back, what the bank took, what is owed.
- An order keeps names, prices and tax as they were. A later change of the product never changes it. The one exception: when the account was
  deleted, `remove-old-order-data` removes the personal data after the years in `SHOP_KEEP_ORDER_DATA_YEARS`. The products, all amounts, the tax and the country stay.
- Codes in `errors.ts` are never renamed or used for something else. Endpoints and fields are only added.
- A migration that has run is never edited; a new one follows, and works while the version before still runs.
- Card numbers and security codes never reach the server; the shop keeps only the brand and the last four digits.
- Logs hold no passwords, tokens, email bodies or addresses.
- No control has the look of the browser: use those in `frontend/src/ui/`.
- Everything works with the keyboard, on a phone 360 pixels wide, and in light and dark.
- Dependencies stay few. Another one needs a reason in the pull request.

### Versions

There are no releases. `main` is the current version. A change that users or operators notice gets a line in `CHANGELOG.md`.

## Skill sources

| Skill | Source |
|---|---|
| `start-work`, `plan-feature`, `review-plan`, `implement`, `review-code`, `finish-work`, `investigate`, `security-scan` | [claude-code-harness](https://github.com/NemesLaszlo/claude-code-harness), adapted to this shop |
| `unslop` | [cursor/plugins (pstack)](https://github.com/cursor/plugins/tree/main/pstack/skills/unslop), MIT, see `.claude/skills/unslop/LICENSE` |
