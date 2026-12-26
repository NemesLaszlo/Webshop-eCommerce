# Webshop

A web shop for one seller on the MERN stack (MongoDB, Express, React and Node.js), written in TypeScript from end to end. Customers browse, order and
pay with Stripe without leaving the shop. Admins ship, refund, and look after products, stock and accounts.

It is a complete rewrite of [my MERN shop from 2021](https://github.com/NemesLaszlo/Webshop-eCommerce/tree/3671d09), with the same idea, new code and many new features. See
[what is new](#from-2021-to-today).

- **Payments that stay correct.** Only Stripe decides whether an order is paid. Lost, late and repeated messages, a closed browser and a
  stopped server are all handled, and [tested](docs/payments.md#how-it-is-tested).
- **Stock that stays correct.** An order takes its goods at once, holds them for 30 minutes (a setting) and gives them back when nobody pays.
- **Refunds and disputes.** Refunds of a part or of all. Money that a bank takes back is counted, and the shop asks Stripe for messages that got lost.
- **Your own terms.** Admins write the pages for contact, terms, returns and privacy in the shop, and an order keeps the version of the terms it was placed under.
  Customers can withdraw from an order, also without signing in.
- **Help to go live.** Commands that try out the settings of Stripe and of the mail server, and one that deletes your test orders. An email when money needs a person.
- **Also in it.** Accounts with a confirmed email address, reviews, parcel numbers, low stock, a cache for the catalog, light and dark.
- **Few parts.** One container, MongoDB, a Stripe account and a mail server. No queue. Pictures are in a folder, in S3 or in Azure Blob
  Storage. Several servers can share the work, and Redis can hold their cache.

What it does not do is in [Limits](docs/architecture.md#limits), for example orders without an account, or tax for several countries.

![The catalog of the shop](docs/images/catalog.webp)

More pictures are in the [guide](docs/guide.md).

## Try it

You need [Docker](https://docs.docker.com/get-docker/) and a free [Stripe](https://dashboard.stripe.com/register) account in test mode.

```bash
git clone https://github.com/NemesLaszlo/Webshop-eCommerce.git && cd Webshop-eCommerce
cp .env.example .env      # fill in the three values from Stripe, see below
docker compose --profile mailbox up -d --build --wait
docker compose exec shop node backend/dist/cli.js seed
```

The two keys are on the [page for API keys](https://dashboard.stripe.com/test/apikeys). For `STRIPE_WEBHOOK_SECRET`, write `whsec_none` to try
the shop; [Payments](docs/payments.md#setting-up-stripe) explains the real one.

Open <http://localhost:8080>. The last command prints the demo accounts. Pay with the card `4242 4242 4242 4242`, any future date and any
CVC. The emails of the shop arrive at <http://localhost:8026>.

## How it works

![The browser, the server with its modules, and Stripe, the mail server, MongoDB, the storage for files and, if you want it, Redis around it](docs/diagrams/architecture.png)

| Folder | What is in it |
|---|---|
| [`backend/`](backend) | The server: accounts, catalog, orders, payments, emails and jobs |
| [`frontend/`](frontend) | The pages for customers and admins |
| [`shared/`](shared) | What both use: the endpoints with their rules, the error codes, and how money is counted |
| [`docs/`](docs) | The documentation, with its diagrams as draw.io files |

## From 2021 to today

The first version had a catalog with search and reviews, a cart, PayPal, and pages for admins. The rewrite keeps that idea, and does what a
shop needs before it can take real money.

| | 2021 | Today |
|---|---|---|
| Language | JavaScript | TypeScript, with one description of the API for the server and the pages |
| Built with | Express 4, Mongoose, Redux, Bootstrap | Express 5, the MongoDB driver, TanStack Query, Tailwind CSS |
| Payments | PayPal, and the browser told the server that an order was paid | Stripe in the shop: cards, wallets and bank payments, and only Stripe says what is paid |
| Prices | counted in the browser | counted on the server, with shipping and tax |
| Stock | a number that admins changed | an order takes its goods, and gives them back when nobody pays |
| After the order | delivered or not | parcel numbers, refunds, disputes, withdrawals and emails |
| Accounts | sign in and register | a confirmed email address, a new password by email, limits against guessing, deletion |
| Pictures | a folder on the server | a folder, S3 or Azure Blob Storage |
| Running it | by hand, or on Heroku | Docker, health checks, migrations, backup, and Redis if you want it |
| Tests | none | the server with a real MongoDB, and the shop in real browsers |

The data of the old version cannot be taken over. Its code is still in the [history](https://github.com/NemesLaszlo/Webshop-eCommerce/tree/3671d09).

## Documentation

| Page | For |
|---|---|
| [Using the shop](docs/guide.md) | what customers and admins can do, with pictures |
| [Architecture](docs/architecture.md) | how the parts work together, where to change what, decisions and limits |
| [Payments](docs/payments.md) | the way of a payment, what happens when something fails, disputes, withdrawals, setting up Stripe, going live, what to do every day |
| [Running the shop](docs/deployment.md) | a server of your own, all settings, pictures, cache, updates, backup |
| [Changelog](CHANGELOG.md) | what changed, and what to do in an update |

The server describes its API at `/api/openapi.json`.

## Development

You need [Node.js](https://nodejs.org/) 26.15 or newer and Docker.

```bash
npm ci
cp .env.example .env                              # put in the test keys from Stripe
docker compose -f compose.dev.yaml up -d --wait   # MongoDB, and a mailbox at http://localhost:8025
npm run cli -- seed                               # demo products and accounts
npm run dev                                       # http://localhost:5173
```

`npm run typecheck`, `npm run lint` and `npm test` check a change. [CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

## License

[MIT](LICENSE)
