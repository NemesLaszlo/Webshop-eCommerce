# Server

Express 5 on Node.js, which runs the TypeScript as it is; esbuild bundles it for production. Read `docs/architecture.md` for the whole
picture and `docs/payments.md` before touching `orders/`. Commands and invariants are in the `AGENTS.md` of the repository.

## The way of a request

`main.ts` starts everything. `http/app.ts` puts the middleware in order: security headers, the webhook of Stripe with its raw body, pictures, the origin
check and the session, the upload of pictures (raw body, admins only), the JSON parser, then `ApiRouter`. That one checks access and input from the description in `shared`, calls the handler, and cuts the answer down to what
`shared` promises. An `AppError` goes to the caller with its code; everything else goes to the log, and the caller gets only the id of the request.

| Folder | Owns |
|---|---|
| `accounts/` | registration, sessions, passwords, the links in emails, users for admins |
| `catalog/` | products, stock, search, pictures, reviews, and what of them is cached |
| `orders/` | orders, payments, refunds, disputes, withdrawals, the webhook and the search for events it did not bring, `check-stripe`, test orders, old orders, the overview |
| `mail/` | the texts, the sending, and the alerts to whoever looks after the shop |
| `jobs/` | the schedule. What runs is listed in `createJobs` (`services.ts`) |
| `database/` | documents, transactions, leases, migrations, search helpers |
| `storage/` | files, in a folder, S3 or Azure Blob Storage. Nothing else knows which one it is |
| `cache/` | what may be forgotten at any moment, in memory or in Redis. Nothing else knows which one it is |
| `shop/` | limits against guessing and flooding, and the pages that admins write, with their versions |
| `http/` | the router, errors, security headers, OpenAPI |
| `settings/` | one file for each topic: the settings, their defaults and what they may be. `config.ts` puts them together |

## Patterns

- **Services.** A class gets what it needs through the constructor, and `services.ts` is the only place that puts them together. No service looks up another one.
- **A controller** connects endpoints with services: `router.handle(api.orders.cancel, ...)`. An `if` about a business rule belongs in the service.
- **An error for the caller** is a function in `Errors` with a code from `shared/src/errors.ts`. A new code also goes into `errors` of its endpoint.
- **More than one document changes:** `Database.transaction`. The driver may run it again, so it holds nothing but calls to the database, all with the session. When a
  rule depends on documents that are only read, `Database.lock` or `UserService.lock` makes the others wait.
- **An order changes only through `OrderStore.change`.** It reads the order again and starts over when somebody else was faster, so check the status inside.
- **Something outside the database** (Stripe, an email, a file) never happens in a transaction. Write down what is to be done, commit, do it, and let a job finish what was
  interrupted. The refunds are the example: `refund.service.ts`.
- **Stripe** is only called in `stripe.gateway.ts`. "Not there", "refused" and "no answer" are three different things; a caller has to handle each.
- **A file** never goes into the database. Its document comes first and says that the file may be there, then the file; deleting marks the document, removes the file, then the
  document. So nothing is left behind that no document knows. See `image.service.ts`.
- **What the catalog shows** is read through `CatalogCache`. Whoever changes a product clears it, after the change is committed and never inside the transaction. Only orders do
  not touch it. Nothing personal goes into it, and nothing that decides what somebody pays comes out of it.
- **A setting** is a line in the file of its topic in `settings/`, with a sentence that says what to write when it is wrong, never with the value. A service gets its topic, not
  the whole config. What the pages need goes into `shopConfigDTO`.
- **A limit** is a setting in `settings/limits.ts`, with a fixed maximum. `check` throws, `allows` stays silent where an error would tell a secret.
- **A person** only ever sees their own: every query of a customer has their id in it.

## Stored data

- `documents.ts` describes what is stored. A field that can be empty is null, not missing.
- A collection, an index or a new field for old documents is a new migration at the end of the list in `migrations.ts`. It can run twice, and works while the version
  before still runs. `indexes.test.ts` checks that the important queries use an index.
- The database refuses a negative stock, and refunds and lost disputes that are together above the total, whatever the code does. Keep those rules.

## Tests

`TestShop.open()` starts a whole shop with its own database and its own stand-in for Stripe, on a free port. `shop.customer()`, `shop.admin()`, `shop.product()` and
`shop.placeOrder()` make what a test needs; a `TestClient` calls the API like a browser. To test two things at the same moment, start both and await them together;
do not wait for a time. The cache of the catalog is off; `cache.test.ts` turns it on. The stand-in cannot tell whether a request is right for Stripe: `stripe-contract.test.ts` sends the requests of `StripeGateway` to stripe-mock, or to a
test account. Extend it with every new call, and let the stand-in answer as Stripe does there.
