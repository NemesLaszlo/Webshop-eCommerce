# Contributing

Bug reports and pull requests are welcome. For anything larger than a small fix, open an issue first, so that we agree on
the change before you spend time on it.

## Building and testing

You need Node.js 26.15 or newer, and Docker.

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

The tests start a MongoDB in Docker each time. `bash scripts/test-database.sh` keeps one running, which is faster; it prints the
line to set. No Stripe account is needed.

The end-to-end tests run the built shop in Chromium, Firefox and WebKit:

```bash
npx playwright install   # once, and after an update of Playwright. On Linux, add --with-deps
npm run test:e2e
```

## Pull requests

- Add a test that fails without your change.
- A new endpoint starts in `shared`, with who may call it.
- Never commit keys, and never use live keys of Stripe while you develop.
- Update the docs, and add a line to `CHANGELOG.md` when users or operators will notice the change.
- `AGENTS.md` lists what must not change. It also describes the Claude Code setup the maintainer works with; you do not need it.
- Your contribution is published under the [MIT license](LICENSE).
