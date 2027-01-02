# Architecture

One Node.js process serves the pages and the API. It needs MongoDB, Stripe, a mail server and a place for pictures, which can be a folder. No
queue, and Redis only if you want its cache to be shared. Several processes can run side by side, because everything that matters is in the database and in that place.

![The browser, the server with its modules, and Stripe, the mail server, MongoDB, the storage for files and, if you want it, Redis around it](diagrams/architecture.png)

## One description of the API

`shared` describes every endpoint once: who may call it, what it takes, what it returns and which errors it can have.

```ts
cancel: defineEndpoint({
  method: 'post', path: '/api/orders/:id/cancel', access: 'customer', summary: 'Cancels an order that is not paid',
  params: idParams, response: orderDTO,
  errors: ['order.not_found', 'order.wrong_status', 'payment.in_progress', 'payment.unavailable', 'generic.too_many_requests'],
}),
```

- The server refuses requests that do not match, checks the access before anything else, and checks its own answers. A field that is not
  described there, such as a password hash, never leaves the server.
- The web client gets its types from it: `call(api.orders.cancel, { params: { id } })`. The forms use the same rules.
- `/api/openapi.json` is written from it, for other clients. Pictures (`/api/images`), the parts of an [upload](#uploads) and the webhook (`/api/webhooks/stripe`) are not JSON and
  not in it.

## Where to start

| To change | Start in |
|---|---|
| An endpoint | `shared/src/api.ts`, then the controller of its area in `backend/src/controllers/` |
| What an order may do | `backend/src/services/orders/order.service.ts` |
| What happens after a payment | `backend/src/services/payments/payment.service.ts`, see [Payments](payments.md) |
| What the shop looks up when an event of Stripe was lost | `backend/src/services/payments/eventCatchUp.service.ts` |
| Which orders `delete-test-orders` may delete | `backend/src/services/orders/testOrder.service.ts` |
| What `check-stripe` looks at | `backend/src/services/payments/stripeCheck.ts` |
| What a refund or a dispute does to the money of an order | `backend/src/services/payments/orderMoney.ts` |
| What happens when a customer withdraws | `backend/src/services/orders/withdrawal.service.ts`, `takesWithdrawal` in `shared/src/dtos/orders.ts` |
| What admins see of a payment | `backend/src/services/payments/adminPayment.service.ts` |
| Shipping cost and tax | `shared/src/money.ts` |
| A collection or an index | its document in `backend/src/models/`, and a new migration in `backend/src/database/migrations.ts` |
| An email | `backend/src/services/mail/templates.ts` |
| When the shop writes to whoever looks after it | `backend/src/services/mail/alert.service.ts`, see [Payments](payments.md#emails-when-something-is-wrong) |
| The pages that admins write, such as the terms | `shared/src/dtos/policies.ts`, `backend/src/services/policies/policy.service.ts`, `frontend/src/lib/policyText.ts` |
| Where files are kept | `backend/src/services/storage/` |
| What the catalog remembers, and what clears it | `backend/src/services/catalog/catalogCache.ts`, and `backend/src/services/cache/` for where |
| A setting | the file of its topic in `backend/src/settings/`, `.env.example` and [Settings](deployment.md#settings) |
| A command | `backend/src/cli.ts` |
| A page | `frontend/src/routes.tsx` |
| A control or a color | `frontend/src/ui/`, `frontend/src/index.css` |

## Folders

A folder says what kind of thing is in it, and below that comes the area. An area has the same name everywhere: `orders` is in `models/`, in `services/`, in `backend/tests/`, in
`shared/src/dtos/` and in the pages. What goes over the wire, what is stored and what does the work never lie next to each other.

| Folder in `backend/src/` | What belongs in it | Example |
|---|---|---|
| `controllers/` | what takes requests: a controller for each area, the routers of the pictures and the webhook, `apiRouter.ts`, which checks access and input, and the description in OpenAPI | `order.controller.ts` |
| `middlewares/` | what runs before or after the controllers, for many requests | `originCheck.ts` |
| `models/<area>/` | what is stored, with one collection in a file (`*.document.ts`), and what makes an answer of it (`*.mapper.ts`) | `models/orders/order.document.ts` |
| `services/<area>/` | the rules and the work, with everything that belongs only to this area | `services/payments/refund.service.ts` |
| `database/` | the connection, transactions, leases, migrations and help for queries | `migrations.ts` |
| `settings/` | the settings, one file for each topic | `mail.ts` |
| directly in `src/` | what starts a program (`main.ts`, `cli.ts`, `seed.ts`), what puts it together (`app.ts`, `services.ts`), and what everything uses (`config.ts`, `errors.ts`, `log.ts`) | |

| Folder in `shared/src/` | What belongs in it | Example |
|---|---|---|
| `dtos/` | what goes over the wire, one file for each area: the fields with their rules, and the values that they can have | `payments.ts` |
| directly in `src/` | the list of the endpoints, the codes of the errors, how money is counted, and the building blocks of the DTOs | `api.ts` |

The folders of the pages are in [Inside the pages](#inside-the-pages).

### Where do I put a new ...

| A new ... | goes to |
|---|---|
| endpoint | its description in `shared/src/api.ts`, what it takes and returns in `shared/src/dtos/<area>.ts`, and one line in the controller of the area |
| rule | the service of its area in `backend/src/services/<area>/` |
| service | `backend/src/services/<area>/<name>.service.ts`, and `services.ts` gives it what it needs |
| collection | `backend/src/models/<area>/<name>.document.ts`, a line in `database/database.ts`, and a migration |
| job | a method of the service that does the work, and a line in `createJobs` in `services.ts` |
| area | the same name in `models/`, `services/`, `backend/tests/` and `shared/src/dtos/`, and a controller. A folder appears with its first file |
| page | `pages/` of its feature in `frontend/src/`, and a line in `routes.tsx` |
| part of a page | `components/` of its feature, or `frontend/src/ui/` when several features show it |
| hook, or helper without a look | `hooks/` or `lib/` of its feature. When several features use it, the folders with these names in `frontend/src/` |
| test | the folder of the area that it tests, in `backend/tests/` or `frontend/tests/`. What a person does in a browser: `tests/e2e/` |

## Inside the server

A controller only connects an endpoint with a service. The rules live in the services. They get what they need through the constructor,
and `services.ts` is the one place that puts them together. An error for the caller comes from `Errors` and has a code that stays the
same for good; all other errors go to the log, and the caller gets only the id of the request.

**Transactions.** What belongs together is written together: an order and the stock it takes, a payment and the email about it.
`OrderStore.change` reads an order, changes it and writes it in one transaction, and starts again when another request was faster. No
request to Stripe or to the mail server happens inside a transaction.

**Work that must not get lost** is written down first and done afterwards. A refund or an email exists in the database before it is sent,
and a job finishes what was interrupted.

| Job | Every | What |
|---|---|---|
| `send-mails` | 5 seconds | sends emails that wait, and waits longer after each failure |
| `close-expired-orders` | 1 minute | cancels orders that were not paid in time, and finds payments whose webhook never came |
| `finish-refunds` | 1 minute | sends refunds that did not get to Stripe, and asks about those on their way |
| `catch-up-events` | 15 minutes | asks Stripe for its events since the last run, for the case that the webhook did not bring them. See [Payments](payments.md#when-events-do-not-arrive) |
| `delete-unused-images` | 6 hours | removes pictures that no product and no order has used for a day |
| `delete-old-uploads` | 6 hours | removes [uploads](#uploads) that began more than 25 hours ago, with the parts that are left |
| `remove-old-order-data` | 6 hours | removes the personal data from [old orders](deployment.md#old-orders) of deleted accounts |

A lease in the database makes sure that only one server runs a job at a time. When a job stops in the middle, the next
run goes on. Money never moves twice, because Stripe knows the id of each request. An email can arrive twice, if the server stops right after
sending it.

## Inside the pages

| Folder in `frontend/src/` | What |
|---|---|
| `shop/`, `orders/`, `accounts/`, `admin/` | the features: the pages with everything that only they use. `shop/` is the catalog, the cart, the checkout and the texts of the shop |
| `layout/` | the header, the footer, and who may open which page |
| `ui/` | the controls and the building blocks of all pages. Nothing uses the controls of the browser |
| `api/` | the calls to the server, and what is known about them |
| `hooks/` | hooks for all features: forms, filters |
| `lib/` | helpers without a look for all features: the cart, formats, the texts of admins |

A feature has the same folders inside: `pages/` for what an address opens, `components/` for the parts of the pages, `hooks/`, and `lib/`. `admin/` has a folder for each area
first, such as `admin/products/pages/`; an area with only a few files keeps them side by side. No feature uses a file of another one. What two of them need goes to the
folders for all.

- **Reading.** `useQuery(read(api.orders.get, { params: { id } }))`. `Loaded` shows the waiting and the error. After a change, `useRefresh` loads
  again what it touched.
- **Forms.** `useForm` takes a schema from `shared`, so the browser and the server have the same rules. An error that only the server can know
  appears at the same field.
- **Filters and page numbers** are in the address, so the way back and a shared link work.
- **The cart** is in the storage of the browser and holds only products and quantities. Names, prices and stock always come from the server.
- **Who is signed in** is asked again whenever the tab gets the focus. When it is somebody else, everything that belonged to the last person is
  forgotten, and signing out empties the cart.
- **The payment form** is a part of the order page. An order that waits for its payment can be paid from there at any time.

Every page is loaded when it is opened, so customers never load the admin area.

## Settings

`config.ts` reads all settings at the start, and `settings/` has a file for each topic: which settings there are, their defaults, what they may be, and how
they have to fit together. All problems are told at once, by name and never with a value. A service gets only the topic it needs. What the pages have to know,
such as how long an order holds its goods, comes from `/api/config`.

Some numbers stay in the code, because a wrong one breaks the shop or its safety: the cost of the password hashes, the length of a password, the
formats of pictures, and how many unpaid orders are too many.

## Data

![The collections and how they refer to each other](diagrams/data-model.png)

An order keeps its own copy of names, prices and tax, so it stays as it was when a product changes. The database itself refuses a negative
stock, and refunds and lost disputes that are together above the total, in case the code ever has a bug.

There is one exception. Some years after the order, `OldOrderService` removes the personal data when the account was deleted. It reads all old orders
once, by the index on `createdAt`, and changes each one in a transaction of its own that looks at the order again. So a refund that starts at the same moment wins,
and a run that was stopped leaves the rest to the next one. `personalDataRemovedAt` says when it happened.

`isLive` on an order says whether its payment was real money (`true`), a test (`false`), or that the shop does not know it yet (`null`). What that changes is in
[Test orders](payments.md#test-orders).

`stripeStatus` has one document for live keys and one for test keys, so a shop that ran on test keys for a while goes on where its live keys stopped. Each says when the webhook
took an event the last time, when it refused one, since when and until when the events of Stripe were looked at, and when the last email about a problem with them was written.
The events themselves are not kept, because every one is only a reason to ask Stripe.

Migrations run when the server starts. Each one runs once, and other servers wait for it.

### Accounts

An account belongs to an address whose owner opened a link. `EmailLinkService` sends the links, and `emailLinks` holds the hash of the token, the
address, the account that wants to have it, or null for a new customer, and the end after `EMAIL_LINK_LIFETIME`.

![Making an account in three steps: enter the email address, open the link in the email, choose a name and a password. An address that has an account gets an email that says so, and a blocked one gets none, but the page says the same in all cases. After opening the link in the same browser, the customer goes on to the cart, or to a page with a button to the products when it is empty. After opening it on another device, they sign in where they began](diagrams/registration.png)

1. `POST /api/account/register` takes only the address and answers 204 whether it has an account or not. A free address gets a link, and one with an account an email that
   says so. A blocked account gets nothing.
2. `POST /api/account/email-link` tells the page whether the link still works and for which address. It does not use the link up.
3. `POST /api/account/register/confirm` takes the token, the name and the password, makes the account and signs in. The two come after the link on
   purpose. Otherwise a stranger could register an address with a password of their own, and its owner would confirm it for them.

A new address for an account works the same way. `PUT /api/account/profile` saves the name and sends a link, and `POST /api/account/email/confirm`
changes the address. It asks for the password of the account, so a mailbox that was only a typo cannot take it. The old address gets an email
when the change is asked for, while a new password can still stop it, and another one after it.

- A link is used up in the transaction that gives the address to an account, and all other links to that address go with it. The index on
  `users.email` is unique, so two links at the same moment make one account.
- A new customer can use every link that was sent, because a stranger may have asked for the newest. An account only waits for its newest address.
- A new password, a block and the deletion of the account end a change that waits.
- A link is also written for an address that is taken, but its token goes nowhere. So the work is the same, apart from the one email that a blocked
  account does not get, and a link that was sent before for another address ends in both cases.
- An account from before the shop sent these links counts as confirmed.

### Pages that admins write

Contact, Terms, Returns and Privacy are texts of the shop, not of the code. `PolicyService` keeps them in `policyVersions`. Publishing adds a version, and
the one with the highest number is current. An empty text is a version too, and takes the page away from customers.

| Endpoint | For | What |
|---|---|---|
| `GET /api/pages` | everybody | the pages that have a text, for the footer and the checkout |
| `GET /api/pages/:slug` | everybody | a text. Terms and Returns also with `version`, for the one that an order names |
| `GET /api/admin/pages` | admins | all four, with who published them and when |
| `GET /api/admin/pages/:slug` | admins | the newest text |
| `PUT /api/admin/pages/:slug` | admins | publishes a text |

- **Two admins.** The request says which version the admin started from. When it is not the current one, nothing is written. The index on page and version is unique,
  so two requests at the same moment cannot both make the next one. The same text again makes no new version.
- **An order names the versions of Terms and Returns** that its customer had on the page. The browser sends them, and the server accepts only the current
  ones, as it does with the total. A page from an older version, still open during an update, sends none, and then `policies` is null.
- **Old versions.** Those of Terms and Returns stay for good, because orders name them. Those of Contact and Privacy are deleted.
- **The email about a paid order holds the texts of its versions**, because a page can change and an email stays. They are read before the
  transaction that marks the order as paid. When the database gives no answer within three seconds, the email has links instead, and the order becomes paid all the same.
- **The texts of the demo** count as empty while the shop is online.
- **No HTML.** The server stores and sends what was typed. `parsePolicyText` makes typed parts of it, and `PolicyText` makes elements of those. A lint rule forbids
  `dangerouslySetInnerHTML`.

### Withdrawals

A customer who withdraws from the contract leaves a statement on the order. `WithdrawalService` takes it. It changes no money, no stock and no status:
see [Payments](payments.md#when-a-customer-withdraws).

| Endpoint | For | What |
|---|---|---|
| `POST /api/orders/:id/withdrawal` | the customer of the order | withdraws from the whole order, or from the products in `productIds` |
| `POST /api/withdrawals` | everybody | the form with a name, the number of the order and an email address, always for the whole order |
| `POST /api/admin/orders/:id/withdrawal/close` | admins | closes the statement with the time in `statedAt`, and no newer one |

`withdrawals` on the order holds all statements: when the server received each one, the name, the email address, whether it came through the account, the products or null for
the whole order, and when and by whom it was closed.

- **At most one is open.** One that adds items holds those of the open one too and takes its place. The one before is then closed by nobody. A statement
  that adds nothing changes nothing, so a second click or a lost answer does no harm.
- **The day to pay back** counts from the oldest statement since the last one that an admin closed.
- **The email is written in the same transaction** as the statement, so there is never one without the other. The time in it is the one when the request arrived.
  When the statement adds items, the email also says what was withdrawn before, and when.
- **The form tells nobody whether an order exists.** It answers 204 whether there is one or not. The email goes to the typed address, which has to be the one of the order or of its account. When the
  account has another one, it goes there too.
- **The name in the form is typed by a stranger** and is in that email, so its rule lets no web address, email address or number through.
- **The limits.** `LIMIT_WITHDRAWAL` counts for each network at the form, and for each customer who is signed in. `LIMIT_WITHDRAWAL_MAILBOX` counts for each email
  address that is typed into the form, which slows down somebody who tries order numbers for a customer from many networks. Both count before the order is looked up.
- **The index** on `withdrawals.isOpen` holds only orders with an open statement that are paid, shipped or delivered. The overview and the list of what needs attention use it.
  `HAS_WITHDRAWAL_TO_PAY_BACK` is the rule for the database, and `hasWithdrawalToPayBack` the same one for an order that is loaded.

### Pictures

Pictures are files in the storage that `STORAGE` names. `FileStore` has one class for each of them, and all pass the same tests. The
database only knows that a picture exists and when it was last used.

- A new picture is written to the database first and then to the storage. Deleting goes the other way. So whatever is interrupted, the job
  finds it and finishes the work.
- The job marks a picture before it deletes the files, and no product can be saved with a marked one.
- A request to S3 or Azure ends after six seconds. Then this one picture is missing on the page, the error is in the log, and the shop goes on.
- The server tries its storage out when it starts, and does not start when it cannot write, read and delete a file there.

### Uploads

Many proxies refuse a large request, nginx for example everything above 1 MB. So the pages cut a picture into parts of 900 KB, and no limit has to be raised in the proxy.

![A page sends the size, then the parts, then that it is done. Each request passes the proxy and can reach any server. The parts wait in the storage, MongoDB knows the upload, and a job removes what nobody finished](diagrams/upload.png)

| Step | Request | What the server does |
|---|---|---|
| 1 | `POST /api/admin/images/uploads` with `{ "size": 5242880 }` | refuses more than `PICTURE_MAX_MB`, and writes the upload down. The answer has its `id`, the `partSize` and the `partCount` |
| 2 | `PUT /api/admin/images/uploads/{id}/parts/{index}`, the bytes as they are | checks that the part is as long as it has to be, and saves it as `images/uploads/<id>-<index>`. The first index is 0 |
| 3 | `POST /api/admin/images/uploads/{id}/finish` | reads the parts, makes the picture of them as of a file that came whole, and deletes them. The answer has the `id` of the picture |

- **Any server can take any request.** The bytes are in the storage and never in the database, and nothing is kept in a process.
- **Every request can be sent again.** A part takes the place of the one before, and a second `finish` returns the same picture.
- **Two requests at the same moment** do not get in each other's way. Of the same part sent twice, one stays, whole, and it can be either. Of two `finish`, both return the picture that the
  upload knew first. Nobody uses the other one, so `delete-unused-images` removes it.
- **The size is checked twice.** The size that was named at the start decides how long each part has to be, so nobody can send more than that. `finish` checks each part again,
  because some damaged pictures can still be read.
- **An upload works for 24 hours**, and an hour later the job may delete it. In between, no part can still be on its way. The job deletes the files first and the document last. What it cannot
  delete, it tries again on its next run.
- **The size of the parts** is kept with the upload, so a change of `PICTURE_PART_SIZE` breaks none that has begun.
- **In the browser**, `PictureUpload` sends the parts one after the other. A request without an answer, or with an error of the server, is sent again after half a second, and once more after one and a half. Then the page shows
  the error, and "Try again" goes on with the part that failed. It begins anew when the server no longer has the whole upload, or when a proxy refused a part: by then, `PICTURE_PART_SIZE` can be another one.

| Code | When |
|---|---|
| `image.too_large` (413) | the file is larger than `PICTURE_MAX_MB`. Nothing was sent yet |
| `upload.not_found` (404) | the upload is older than a day, or never existed |
| `upload.part_invalid` (400) | a part that the upload does not have, or one with another length |
| `upload.incomplete` (409) | `finish` before all parts are there, each of them whole |
| `image.not_readable` (400) | the parts together are no picture that the shop takes |

### Cache

`CatalogService` reads through `CatalogCache`: pages of products, one product, and the categories. These are the same for every visitor. `Cache` has two
classes, one in the memory of the server and one for Redis, and both pass the same tests.

- **Never cached:** what somebody searches for, because it is different every time and can be about a person. Reviews, because they hold names, and a deleted account
  has to disappear at once. Accounts, sessions, limits, orders, everything for admins. The checkout reads the products from the database.
- **Cleared** by `ProductService` and `ReviewService`, after the change is committed. A review clears only when it changes the rating. Not by orders: they would empty the cache exactly when most people buy, and
  the code of the money would depend on it. So stock that an order moves can be 30 seconds old in the catalog.
- **By version.** In Redis, each group of entries has a random id that is a part of its keys, and a clear writes a new one. A slow read that began before the
  change saves its old value under the old id, where nobody looks. In memory, a clear also takes out what
  is being loaded, with the same effect.
- **The memory has a limit in bytes** and none for the number of entries. Each entry counts as two bytes for each character of its JSON and a fixed part, so many empty pages
  cannot fill the memory either.
- **Two versions of the shop** during an update do not read each other's answers: the key holds a hash of what the answers look like. A clear reaches both.
- **Redis is a help and never needed.** Nothing waits for its connection. A command that takes half a second is given up, and then the shop leaves Redis alone for five
  seconds. A clear that fails is tried again, by the server that made the change: before its next read, and when Redis is back. Until then that server reads from the
  database. Another server can show the old value until then, or until the lifetime is over.
- Many visitors who ask for the same thing at the same moment cause one read on each server.

## Security

| Risk | What the shop does |
|---|---|
| Card data | is typed into a frame of Stripe. The number and the security code never reach the server. The shop keeps only the brand and the last four digits |
| Somebody else's order | every query of a customer includes their id; an order of another person does not exist for them |
| Changed prices | the browser sends no price, only products, quantities and the total it showed; the server calculates and compares |
| Forged webhooks | the signature is checked, and the state is read from Stripe anyway |
| Stolen database | passwords are hashed with scrypt; the tokens of sessions and of links in emails are stored as hashes. Only an email that is not sent yet holds its link |
| Stolen cookie | not readable by scripts, only sent over HTTPS, ended by signing out, by a new password and by blocking the account |
| Requests from other sites | `SameSite` cookies, and a check of the origin for everything that changes something |
| Script injection | React escapes text, also that of the pages that admins write, and a strict content security policy allows scripts only from the shop and from Stripe |
| Guessing passwords | limits for each account and address, counted in the database |
| Finding out who is a customer | registering and changing the address answer the same for every address; only its mailbox gets to know more. See [Accounts](#accounts) |
| Finding out who ordered what | the form to withdraw without an account answers the same for every number and address; only the mailbox of the customer gets to know more. See [Withdrawals](#withdrawals) |
| An account with the address of somebody else | it is made, or gets a new address, only with a link that was sent there |
| Flooding a mailbox | by default, at most three emails an hour for a new password for one account, and three to confirm an address. The last link stays valid. The [settings](deployment.md#limits) have a fixed maximum |
| Holding the stock without paying | one unpaid order at a time, except while a bank is still working on the payment or Stripe does not answer; after ten in 24 hours that were given up, the customer has to wait |
| Many sign-ins at once | two passwords are checked at a time on each server, twenty wait, and the others are told to try again |
| Dangerous uploads | only for admins; every picture is decoded and written again as WebP. Its parts are never served, and their lengths are checked |
| Leaks through logs | no passwords, tokens, cookies, email texts or addresses |
| Personal data that nobody needs any more | orders of deleted accounts lose it after `SHOP_KEEP_ORDER_DATA_YEARS` |

## Decisions

- **MongoDB with transactions, no Mongoose.** The driver has types, and `shared` already checks what comes in. A replica set with one
  member is enough for transactions.
- **Sessions on the server, no JWT.** A session can be ended at once, for example when an account is blocked.
- **The payment form in the shop, no redirect to Stripe Checkout.** The customer stays in the shop. The price is the code in
  `payment.service.ts`, which has to handle every state of a payment.
- **Pictures come from the server, also those in S3 or Azure.** So a bucket stays private, the content security policy is the same everywhere, and
  all storages behave alike. The price is that they pass through the server. Browsers keep them for a year, and a proxy or a CDN in front
  can do the same.
- **The packages of Amazon and Microsoft** sign the requests, because that is nothing to write ourselves. Only the one that is needed is loaded.
- **The cache is in memory, and Redis is a choice.** For one server, memory is faster and one part less. Redis is for several servers, so that a new price shows on all of
  them at once. Sessions and limits stay in the database: with an empty cache, everybody would be signed out and the limits against guessing would be gone.
- **Node.js runs the TypeScript as it is** during development and in tests. For production, esbuild joins it into a few files.

## Limits

- One currency, one tax rate and one shipping fee, for all countries. Prices include the tax.
- The pages and the emails are in English. Only the pages that admins write can be in another language.
- Customers need an account. There is no order as a guest.
- New customers need an email that arrives. When the mail server fails, nobody can register until it works again.
- The search looks for words in name, brand and category, and reads all products for it. That is fine for some thousand products; for more,
  use a search index.
- Pages are drawn in the browser, so search engines that run no scripts see an empty page. Whether the review of Stripe runs them, when it looks for your terms and
  contact details, is not known.
- The shop writes no legal texts and checks none, and does not know whether an email with the terms is enough for the law of a country.
- The shop takes a withdrawal for every paid order. It does not check the 14 days, and does not know which products come without this right. Whether the way it
  does it is enough for the law is for somebody who knows the law.
- Invoices are not made. The Stripe Dashboard can send receipts.
