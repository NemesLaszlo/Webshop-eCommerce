# Changelog

## December 2026

The shop is new. It shares its name and its idea with the version of 2021, but no code.

- Written in TypeScript, from the database to the pages, with one description of the API for both sides.
- Payments with Stripe in the shop: cards, wallets, 3-D Secure, slow payment methods, partial refunds, disputes. PayPal is gone.
- Orders take their goods from the stock, hold them for 30 minutes and return them when nobody pays. While a bank is still working on a payment,
  they stay held.
- An order keeps how it was paid, such as the brand and the last four digits of a card. Admins can read the payment from Stripe: what was charged and
  paid back, the fee, the risk and the receipt. A restricted key needs two more rights for it, Charges and Refunds (write) and Balance
  (read). Without them, orders are still paid as before.
- A page about payment and shipping, linked in the footer. Shipping costs, countries and tax on it come from the settings. Notes below the
  payment form say what happens with the payment. With test keys, the test cards of Stripe are there too.
- The server decides prices and totals, and only Stripe says whether an order is paid. Before, the browser could set all of it.
- Accounts with password reset, limits against guessing, and deletion.
- A new customer enters the email address first, and the name and the password after opening a link that is sent there. A changed address is confirmed
  the same way, with the password. Neither tells any more whether an address has an account. Accounts that exist stay as they are. If you already
  run the shop: registering now needs a mail server that works, pages that are open during the update have to be loaded again, and
  `POST /api/account/register` takes only the address and returns nothing.
- Orders of deleted accounts lose the name, the address and other personal data some years later, for good. The default is 8 full calendar years;
  `SHOP_KEEP_ORDER_DATA_YEARS` changes it. See [Old orders](docs/deployment.md#old-orders).
- An admin area with an overview, orders, refunds, products, pictures and accounts.
- A look with color, light and dark: every state of an order has its own color and icon, categories are buttons with icons, and an order shows
  how far it is.
- Pictures are kept in a folder, in S3 or in Azure Blob Storage, as `STORAGE` says, and no longer in the database. The first start moves those
  that are there. If you already run the shop: make a backup of the database, and follow
  [Updating](docs/deployment.md#updating), because the first start copies every picture. From then on, the files need a
  [backup](docs/deployment.md#backup) too.
- Settings for the mail server that can be read: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER` and `SMTP_PASSWORD`. `npm run cli -- test-email <address>`
  tries them out and says what is wrong. If you already run the shop: they replace `SMTP_URL`, and the shop does not start until you change `.env`. See
  [Updating](docs/deployment.md#updating).
- Settings for how long sessions, links and reservations last, for the limits against guessing, for the size and number of pictures, and for when a product is
  running out. Without them, all stays as it was. When settings are wrong, the start names all of them at once. See [Settings](docs/deployment.md#settings).
- A cache for the catalog, in the memory of the server or, with `CACHE=redis`, in Redis for several servers. What an admin changes shows at once. Stock that an
  order takes can be 30 seconds old in the catalog, and 60 on a page that stays open. `CACHE_CATALOG_LIFETIME` changes the first 30. The checkout
  always uses the real price and stock. `CACHE=none` turns the cache off, `CACHE_MAX_SIZE` limits its memory, and `REDIS_PASSWORD` and `REDIS_PREFIX` are for a Redis
  of your own. See [Cache](docs/deployment.md#cache).
- When a new connection to the database gets no answer, a request waits 5 seconds for it and no longer 30, then the shop tries again. The log
  gets the warning "A new connection to the database failed".
- `/health/ready` answers after 3 seconds at the latest that the shop is not ready, also when the database is silent.
- Pages for contact, terms, returns and privacy, which admins write in the shop with a preview. An order keeps the versions of the terms and of the returns policy it was placed
  under, and the email about the payment holds their text. Orders from before say nothing about terms. Before you open the shop, write all four: the shop has no texts of its own, and those
  of the demo are hidden while it is online. See [Pages](docs/guide.md#pages).
- When a customer wins a dispute, the money counts as gone: it is no revenue, cannot be refunded a second time, and an order that lost all of it is not shipped. The
  order says until when a dispute has to be answered. When a refund fails, an admin can record that the money went back another way, and the customer gets an email. If you
  already run the shop: add three events to the webhook in the Stripe Dashboard, `charge.dispute.updated`, `charge.dispute.funds_withdrawn` and
  `charge.dispute.funds_reinstated`. A dispute that was lost before this update is not counted by itself. An order that missed a refund from the Dashboard, because it
  did not fit beside a refund that failed later, corrects itself when an admin tries "Paid back another way", or when a refund of it fails. See [Disputes](docs/payments.md#disputes).
- The shop asks Stripe every 15 minutes for events that the webhook did not bring, so a refund from the Dashboard or a dispute is not lost. If you already run the shop
  with a restricted key, give it the right to read Events.
- Orders remember whether they were paid with test keys or with real money. A shop with live keys leaves test orders and demo orders out of the numbers on the overview and does not
  refund them, and `npm run cli -- delete-test-orders` deletes them. It never deletes an order with real money. Orders that exist already are known after the command has asked Stripe
  with their test keys.
- Card customers see the number of the order on their bank statement, such as `NO 100002`.
- After ten failed tries to pay, an order is canceled and its goods go back into the stock.
- `npm run cli -- check-stripe` says whether the keys, the webhook, the domain and the account at Stripe are right. It charges nobody, also with live keys.
- `SHOP_ALERT_EMAIL`: an address that gets an email when a refund failed, a payment does not fit its order, a customer withdrew, or the events of Stripe do not arrive.
- Customers can withdraw from an order that is paid, from its page or with a form that needs no account, and get an email with the date and the time. They can add
  items while the request is open. Admins see it on the order and on the overview, and pay the money back or close the request. Nothing is paid back or put into stock
  by itself, and an order is not shipped until an admin has decided. The new limits are `LIMIT_WITHDRAWAL` and `LIMIT_WITHDRAWAL_MAILBOX`.
- A shop that is online with `TRUST_PROXY=0` writes a warning to its log when it starts.
- Emails about orders, payments, parcels and refunds.
- Docker image and Compose file, health checks, migrations, tests with a real database.

Data of the old version cannot be taken over.
