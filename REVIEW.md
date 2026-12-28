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

## When the change touches them

10. **An endpoint.** Does its description in `shared` name the access, every error of its own (`ApiRouter` adds the common ones), and nothing that a caller must not see?
11. **A stored document.** Is there a migration, can it run twice, and does the version before still work next to it?
12. **A call to Stripe.** On the server, does the contract test cover it, and in the browser, a test in `tests/e2e/`? Does the caller tell "not there", "refused" and "no answer" apart?
13. **A setting.** Does a wrong value stop the start with a message that names it, and do `.env.example` and `docs/deployment.md` list it? (A review
    pack leaves `.env.example` out, so the main session checks that file.)
14. **A page.** Is it in `everyone.spec.ts`, and does it use the controls of `frontend/src/ui/`?

## Sensitive areas

On top of those in `.claude/skills/review-code/lenses.md`:

- **Money and stock:** `orders/`, `payments/` and `overview/` in `backend/src/services/`, `backend/src/models/orders/`, `backend/src/controllers/`, `shared/src/money.ts`.
- **Who may see and do what:** `accounts/` and `limits/` in `backend/src/services/`, `backend/src/models/accounts/`, `backend/src/app.ts`, `backend/src/controllers/`,
  `backend/src/middlewares/`, `access` in `shared/src/api.ts`.
- **Stored data:** `backend/src/database/`, `backend/src/models/`.
- **What runs and what is checked:** `.github/workflows/`, the Docker files, `LICENSE`.

A finding here is never fixed without the owner's yes, and a blocker here is never waived.

## Project lenses

`(correctness)` runs on fable, `(design)` on opus.

### same-moment (correctness)

Applies when: `backend/src/` is in the scope. Applies to plans: yes.

Two requests, a webhook and a job arrive at the same moment, in any order, on two servers, or one of them twice. Is anybody
charged twice, or not paid back? Is the last item sold twice, or lost from the stock? And when the server stops between two
steps, who finishes the work?

### only-stripe-knows (correctness)

Applies when: `orders/`, `payments/` or `overview/` in `backend/src/services/`, `backend/src/models/orders/`, `backend/src/controllers/`, `frontend/src/orders/` or
`shared/src/money.ts` is in the scope. Applies to plans: yes.

Does anything treat a webhook, an answer in the browser or a stored field as proof that money moved, without reading it from Stripe? Is there a request of the server that moves money without an
idempotency key from an id that was stored first? Is an amount added up anywhere but in `calculateTotals`? What happens when Stripe answers after the order has changed?

### nobody-else (correctness)

Applies when: an endpoint, a query, a session, an email or a log line is in the scope. Applies to plans: yes.

Can somebody see or change what belongs to another person? Does an answer, its time, a limit or an error tell whether an address has an account? Does personal data get into a log, a link, an
email that a stranger can trigger, or stay after its time?

### every-hand (correctness)

Applies when: something that users see is in the scope. Applies to plans: yes.

Does it work with the keyboard alone, with a screen reader, with a finger on a phone, in dark mode, with a slow connection
and with long names? What does somebody see whose session ended, whose product was sold out meanwhile, or whose card was
declined? Where does the focus go when something disappears?

### one-way-of-doing-it (design)

Applies when: code is in the scope. Applies to plans: yes.

Does the change use what is there: `ApiRouter`, `Errors`, `OrderStore.change`, `withLease`, `RateLimiter`, `read`, `useForm`, the controls in `ui/`? Is a rule in a service and not in a controller or a
page? Would a reader who knows one part of the shop recognize this one, and find each new file in the folder of its kind and area? Is there an abstraction with a single user, or a setting that nobody asked for?
