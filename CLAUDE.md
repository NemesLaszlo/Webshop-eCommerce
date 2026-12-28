# Webshop

@AGENTS.md

`AGENTS.md` (imported above) owns the loop, the landing rules, the layout, the commands and the invariants. `REVIEW.md` holds the
review questions, the sensitive areas and the project lenses. This file holds only what Claude Code needs on top of them.

A web shop for one seller on the MERN stack (MongoDB, Express, React, Node.js), all of it in TypeScript. Customers browse, order and pay with
Stripe's form inside the shop; admins ship, refund, look after products, stock and users, and write the terms. The hard part is the money: an order, its goods and
its payment stay right when a webhook is lost, a browser is closed, two people buy the last item, or the server stops halfway.

## Where to work

| If the task touches... | Work in | Detailed docs |
|---|---|---|
| What an endpoint takes, returns, or who may call it | `shared/src/`, first | `AGENTS.md`, Hard invariants |
| Rules of orders, payments, refunds, withdrawals, stock, accounts, emails, jobs, the cache | `backend/src/` | `backend/CLAUDE.md`, `docs/payments.md` |
| Stored data and indexes | `backend/src/models/`, `backend/src/database/` | `backend/CLAUDE.md`, Stored data |
| A page, a control, a form, a color | `frontend/src/` | `frontend/CLAUDE.md` |
| The shop as a person uses it, in real browsers | `tests/e2e/` | `AGENTS.md`, Local test infrastructure |
| Running it, settings, backup | `Dockerfile`, `compose*.yaml`, `backend/src/settings/` | `docs/deployment.md` |
| Checks on GitHub | `.github/workflows/` | `.claude/agents/devops-automator.md` |

The `CLAUDE.md` of a folder loads by itself when you work inside it, so its content is not repeated here.

## Rules

- Run the loop without being asked: `start-work` before the first edit of a code change, `review-code` after the
  last one, `finish-work` before saying anything is done. Say in one line which step you are on.
- Query Context7 (`.mcp.json`) before coding against a library, SDK, CLI tool or GitHub action. Stripe, React Router, Tailwind and
  the MongoDB driver change often, so memory is not enough for them.
- Models: agents that plan, investigate or review correctness run on **fable**; agents that build, and the design side
  of reviews, run on **opus**. Never downgrade an agent without asking.
- Builders do the building: a task or a fix goes to its builder agent, unless it is a one-line change.
- Ask questions as a choice of options with a recommendation first, one decision at a time.
- Apply `/unslop` to every commit message, report, plan, doc edit and comment.

## Agents

Research-only agents cannot edit files. Each file says what the agent has to know about this shop.

| Agent | File in `.claude/agents/` | Role | Model |
|---|---|---|---|
| Feature Planner | `feature-planner.md` | Drafts plans in three validation phases, read-only | fable |
| DeepDive | `deepdive.md` | Root cause analysis, read-only | fable |
| Security Vulnerability Scanner | `security-vulnerability-scanner.md` | Security audit, read-only | fable |
| Clean Code Architect | `clean-code-architect.md` | `backend/`, `shared/`, tests, docs | opus |
| Frontend Developer | `frontend-developer.md` | `frontend/` and its browser tests | opus |
| DevOps Automator | `devops-automator.md` | Docker, workflows, repository settings files | opus |

## Which skill runs which agent

| Step | Skill | Agents |
|---|---|---|
| Start | `start-work` | `plan-feature` (Feature Planner) drafts, `review-plan` (fresh reviewers) reviews |
| Build | `implement` | the builder that the task names |
| Review | `review-code` | fresh reviewers; fixes by the builder that owns the file |
| Finish | `finish-work` | main context |
| Any | `investigate` | DeepDive, whose handoff goes to the builder that owns the file |
| Before a larger change lands | `security-scan` | Security Vulnerability Scanner |

## Hand-offs between agents

- A new endpoint: Clean Code Architect (`shared`, server, tests), then Frontend Developer. The types of `shared` are the hand-off; nothing is
  generated.
- A payment that went wrong: DeepDive reads the events of the order and the log first, then Clean Code Architect gets its handoff, with a test that
  repeats the case against the stand-in for Stripe.
- A new setting: Clean Code Architect (`backend/src/settings/`, `.env.example`, `docs/deployment.md`), then DevOps Automator when Docker or a workflow needs it.
