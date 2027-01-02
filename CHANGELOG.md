# Changelog

## January 2027

- Pictures are uploaded in parts of 900 KB, so they also get through a proxy that refuses large requests, such as nginx with its limit of 1 MB. A part that gets lost is sent
  again, and the page shows how much has arrived. `PICTURE_PART_SIZE` changes the size of the parts. `POST /api/admin/images` still takes a whole file. See
  [Uploads](docs/architecture.md#uploads).
- A complete configuration for nginx is beside the one for Caddy. See [On one server](docs/deployment.md#on-one-server).

## December 2026

The shop is new. It shares its name and its idea with the version of 2021, but no code, and data of the old version cannot be taken over. It is written in
TypeScript, from the database to the pages, with one description of the API for both sides.

### If you already run the shop

Read [Updating](docs/deployment.md#updating) before the update, and make a [backup](docs/deployment.md#backup) of the database. Then:

- **Mail server.** `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER` and `SMTP_PASSWORD` replace `SMTP_URL`. The shop does not start until you change `.env`.
  Registering needs a mail server that works.
- **Pictures** move out of the database when the shop starts for the first time, which copies every one. From then on, the files need a backup too.
- **Webhook.** Add three events in the Stripe Dashboard: `charge.dispute.updated`, `charge.dispute.funds_withdrawn` and `charge.dispute.funds_reinstated`.
- **Restricted key.** Give it the rights Charges and Refunds (write), Balance (read) and Events (read). Without them, orders are still paid as before.
- **Currency.** `SHOP_CURRENCY` does not take `bgn` any more, because Stripe refuses it.
- **Terms.** Write the pages Contact, Terms, Returns and Privacy. The shop has no texts of its own, and those of the demo are hidden while it is online.
- **Old disputes and refunds.** A dispute that was lost before the update is not counted by itself. An order that missed a refund from the Dashboard, because it did not
  fit beside a refund that failed later, corrects itself when an admin tries "Paid back another way", or when a refund of it fails.
- **Test orders** that exist already have no mark. Before you change to live keys, run `delete-test-orders --yes` with their test keys, which deletes them.
- **Open pages and other clients.** Pages that are open during the update have to be loaded again. `POST /api/account/register` takes only the address and returns nothing.

### Ordering

- The server decides prices and totals, and only Stripe says whether an order is paid. Before, the browser could set all of it.
- Orders take their goods from the stock, hold them for 30 minutes and return them when nobody pays. While a bank is still working on a payment, they stay held.
- Admins write the pages for contact, terms, returns and privacy in the shop, with a preview. An order keeps the versions of the terms and of the returns policy it was
  placed under, and the email about the payment holds their text. Orders from before say nothing about terms. See [Pages](docs/guide.md#pages).
- Customers can withdraw from an order that is paid, or from some of its items, on its page or with a form that needs no account. An email confirms it with the date and
  the time. Admins pay the money back or close the request. Nothing is paid back or put into stock by itself, and an order is not shipped until an admin has decided.
- A page about payment and shipping, linked in the footer. Shipping costs, countries and tax on it come from the settings.
- Emails about orders, payments, parcels, refunds and withdrawals.
- A gray look like that of 2021, light and dark. Color says something: every state of an order has its own color and icon, categories are buttons with icons, and an order shows how far it is.

### Payments

- Payments with Stripe in the shop: cards, wallets, 3-D Secure, slow payment methods, partial refunds, disputes. PayPal is gone.
- Notes below the payment form say what happens with the payment. With test keys, the test cards of Stripe are there too.
- An order keeps how it was paid, such as the brand and the last four digits of a card. Admins can read the payment from Stripe: what was charged and paid back, the
  fee, the risk and the receipt.
- When the shop loses a dispute, the money counts as gone: it is no revenue, cannot be refunded a second time, and an order that lost all of it is not shipped. The order
  says until when a dispute has to be answered. See [Disputes](docs/payments.md#disputes).
- When a refund fails, an admin can record that the money went back another way, and the customer gets an email.
- After ten failed tries to pay, an order is canceled and its goods go back into the stock.
- Card customers see the number of the order on their bank statement, such as `NO 100002`.
- The shop asks Stripe every 15 minutes for events that the webhook did not bring, so a refund from the Dashboard or a dispute is not lost.
- Orders remember whether they were paid with test keys or with real money. A shop with live keys leaves test orders and demo orders out of the numbers on the overview and
  does not refund them. `npm run cli -- delete-test-orders` deletes them, and never an order with real money.
- `npm run cli -- check-stripe` says whether the keys, the webhook, the domain and the account at Stripe are right. It charges nobody, also with live keys.

### Accounts and personal data

- Accounts with password reset, limits against guessing, and deletion.
- A new customer enters the email address first, and the name and the password after opening a link that is sent there. A changed address is confirmed the same way, with
  the password. Neither tells whether an address has an account. Accounts that exist stay as they are.
- Orders of deleted accounts lose the name, the address and other personal data some years later, for good. The default is 8 full calendar years;
  `SHOP_KEEP_ORDER_DATA_YEARS` changes it. See [Old orders](docs/deployment.md#old-orders).

### Running it

- An admin area with an overview, orders, refunds, products, pictures and accounts.
- Docker image and Compose file, health checks, migrations, tests with a real database.
- `SHOP_ALERT_EMAIL`: an address that gets an email when a refund failed, a payment does not fit its order, a customer withdrew, or the events of Stripe do not arrive.
- `npm run cli -- test-email <address>` tries out the mail server and says what is wrong.
- Pictures are kept in a folder, in S3 or in Azure Blob Storage, as `STORAGE` says, and no longer in the database.
- A cache for the catalog, in the memory of the server or, with `CACHE=redis`, in Redis for several servers. What an admin changes shows at once. Stock that an order takes
  can be 30 seconds old in the catalog, and 60 on a page that stays open. The checkout always uses the real price and stock. `CACHE_CATALOG_LIFETIME` changes the first 30,
  `CACHE=none` turns the cache off, `CACHE_MAX_SIZE` limits its memory, `REDIS_PASSWORD` sets the password of Redis, and `REDIS_PREFIX` is for one that several shops share. See
  [Cache](docs/deployment.md#cache).
- Settings for how long sessions, links and reservations last, for the limits against guessing and for withdrawals (`LIMIT_WITHDRAWAL`, `LIMIT_WITHDRAWAL_MAILBOX`), for the size and number of pictures,
  and for when a product is running out. Without them, all stays as it was. When settings are wrong, the start names all of them at once. See
  [Settings](docs/deployment.md#settings).
- When a new connection to the database gets no answer, a request waits 5 seconds for it and no longer 30, then the shop tries again. The log gets the warning
  "A new connection to the database failed".
- A shop that is online with `TRUST_PROXY=0` writes a warning to its log when it starts.
- `/health/ready` answers after 3 seconds at the latest that the shop is not ready, also when the database is silent.
