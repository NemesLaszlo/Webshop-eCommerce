# Review

What every review of a change checks, whoever does it. Each point is a yes-or-no question. A "no" blocks the change,
unless the owner accepts it with the reason recorded.

## Always

1. **Checks.** Do the type check, lint, the tests and the build pass, with the counts recorded?
2. **The plan.** Does the change do what its plan or issue says, all of it and only that?
3. **Invariants.** Does it leave the hard invariants in `AGENTS.md` alone, or name the owner's decision?
4. **Tests.** Is new behavior covered by a test that fails without it, and a bug fix by one that reproduced the bug?
5. **Access.** Does each endpoint say who may call it, and does a test show that others are turned away?
6. **Privacy.** Do secrets and personal data stay out of logs, error answers, the browser bundle, tests and pictures?
7. **Docs.** Did the comments, `README.md`, `docs/`, `.env.example` and `CHANGELOG.md` move with it?
8. **Dependencies.** Is each new or bumped package needed, free of known advisories, and under a license that fits MIT?
9. **Evidence.** Does every claim in the report point at a test, a capture or a measured number?

## Sensitive areas

On top of those in `.claude/skills/review-code/lenses.md`:

- **Money and stock:** `backend/src/orders/`, `shared/src/money.ts`.
- **Who may see and do what:** `backend/src/accounts/`, `backend/src/http/`, `access` in `shared/src/api.ts`.
- **Stored data:** `backend/src/database/`.
- **What runs and what is checked:** `.github/workflows/`, the Docker files, `LICENSE`.

A finding here is never fixed without the owner's yes, and a blocker here is never waived.

## Project lenses

`(correctness)` runs on fable, `(design)` on opus.

### same-moment (correctness)

Applies when: `backend/src/` is in the scope. Applies to plans: yes.

Two requests, a webhook and a job arrive at the same moment, in any order, on two servers, or one of them twice. Is anybody
charged twice, or not paid back? Is the last item sold twice, or lost from the stock? And when the server stops between two
steps, who finishes the work?

### every-hand (correctness)

Applies when: something that users see is in the scope. Applies to plans: yes.

Does it work with the keyboard alone, with a screen reader, with a finger on a phone, in dark mode, with a slow connection
and with long names? What does somebody see whose session ended, whose product was sold out meanwhile, or whose card was
declined? Where does the focus go when something disappears?
