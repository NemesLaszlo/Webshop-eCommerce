# Architecture

One Node.js process serves the pages and the API. It needs MongoDB, Stripe, a mail server and a place for pictures, which can be a folder. No
Redis, no queue. Several processes can run side by side, because everything they share is in the database and in that place.

![The browser, the server with its modules, and Stripe, the mail server, MongoDB and the storage for files around it](diagrams/architecture.png)

## One description of the API

`shared` describes every endpoint once: who may call it, what it takes, what it returns and which errors it can have.

```ts
cancel: defineEndpoint({
  method: 'post', path: '/api/orders/:id/cancel', access: 'customer', summary: 'Cancels an order that is not paid',
  params: idParams, response: orderDTO, errors: ['order.not_found', 'order.wrong_status', 'payment.in_progress', 'payment.unavailable'],
}),
```

- The server refuses requests that do not match, checks the access before anything else, and checks its own answers. A field that is not
  described there, such as a password hash, never leaves the server.
- The web client gets its types from it: `call(api.orders.cancel, { params: { id } })`. The forms use the same rules.
- `/api/openapi.json` is written from it, for other clients.

## Where to start

| To change | Start in |
|---|---|
| An endpoint | `shared/src/api.ts`, then the controller next to its service |
| What an order may do | `backend/src/orders/order.service.ts` |
| What happens after a payment | `backend/src/orders/payment.service.ts`, see [Payments](payments.md) |
| What admins see of a payment | `backend/src/orders/adminPayment.service.ts` |
| Shipping cost and tax | `shared/src/money.ts` |
| A collection or an index | a new migration in `backend/src/database/migrations.ts` |
| An email | `backend/src/mail/templates.ts` |
| Where files are kept | `backend/src/storage/` |
| A setting | `backend/src/config.ts` and `.env.example` |
| A page | `frontend/src/routes.tsx` |
| A control or a color | `frontend/src/ui/`, `frontend/src/index.css` |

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
| `delete-unused-images` | 6 hours | removes pictures that no product and no order has used for a day |
| `remove-old-order-data` | 6 hours | removes the personal data from [old orders](deployment.md#old-orders) of deleted accounts |

A lease in the database makes sure that only one server runs a job at a time. When a job stops in the middle, the next
run goes on. Money never moves twice, because Stripe knows the id of each request. An email can arrive twice, if the server stops right after
sending it.

## Inside the pages

| Folder in `frontend/src/` | What |
|---|---|
| `shop/`, `orders/`, `account/`, `admin/` | the pages, with the parts that only they use |
| `layout/` | the header, the footer, and who may open which page |
| `ui/` | the controls and the building blocks of all pages. Nothing uses the controls of the browser |
| `api/` | the calls to the server, and what is known about them |
| `lib/` | helpers without a look: forms, filters, the cart, formats |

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

## Data

![The collections and how they refer to each other](diagrams/data-model.png)

An order keeps its own copy of names, prices and tax, so it stays as it was when a product changes. The database itself refuses a negative
stock and a refund above the total, in case the code ever has a bug.

There is one exception. Some years after the order, `OldOrderService` removes the personal data when the account was deleted. It reads all old orders
once, by the index on `createdAt`, and changes each one in a transaction of its own that looks at the order again. So a refund that starts at the same moment wins,
and a run that was stopped leaves the rest to the next one. `personalDataRemovedAt` says when it happened.

Migrations run when the server starts. Each one runs once, and other servers wait for it.

**Pictures** are files in the storage that `STORAGE` names. `FileStore` has one class for each of them, and all pass the same tests. The
database only knows that a picture exists and when it was last used.

- A new picture is written to the database first and then to the storage. Deleting goes the other way. So whatever is interrupted, the job
  finds it and finishes the work.
- The job marks a picture before it deletes the files, and no product can be saved with a marked one.
- A request to S3 or Azure ends after six seconds. Then this one picture is missing on the page, the error is in the log, and the shop goes on.
- The server tries its storage out when it starts, and does not start when it cannot write, read and delete a file there.

## Security

| Risk | What the shop does |
|---|---|
| Card data | is typed into a frame of Stripe. The number and the security code never reach the server. The shop keeps only the brand and the last four digits |
| Somebody else's order | every query of a customer includes their id; an order of another person does not exist for them |
| Changed prices | the browser sends only products, quantities and the total it showed; the server calculates and compares |
| Forged webhooks | the signature is checked, and the state is read from Stripe anyway |
| Stolen database | passwords are hashed with scrypt; session and reset tokens are stored as hashes |
| Stolen cookie | not readable by scripts, only sent over HTTPS, ended by signing out, by a new password and by blocking the account |
| Requests from other sites | `SameSite` cookies, and a check of the origin for everything that changes something |
| Script injection | React escapes text, and a strict content security policy allows scripts only from the shop and from Stripe |
| Guessing passwords | limits for each account and address, counted in the database |
| Flooding a mailbox | at most three emails for a new password in an hour for one account; the last link stays valid |
| Holding the stock without paying | one unpaid order at a time, except while a bank is still working on the payment or Stripe does not answer; after ten in 24 hours that were given up, the customer has to wait |
| Many sign-ins at once | two passwords are checked at a time on each server, twenty wait, and the others are told to try again |
| Dangerous uploads | only for admins; every picture is decoded and written again as WebP |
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
- **Node.js runs the TypeScript as it is** during development and in tests. For production, esbuild joins it into a few files.

## Limits

- One currency and one tax rate, and prices include the tax. There is no calculation for other countries.
- Customers need an account. There is no order as a guest.
- Email addresses are not confirmed. The page to register therefore tells whether an address already has an account.
- The search looks for words in name, brand and category, and reads all products for it. That is fine for some thousand products; for more,
  use a search index.
- Pages are drawn in the browser, so search engines that run no scripts see an empty page.
- Invoices are not made. The Stripe Dashboard can send receipts.
