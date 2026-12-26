# Changelog

## December 2026

The shop is new. It shares its name and its idea with the version of 2021, but no code.

- Written in TypeScript, from the database to the pages, with one description of the API for both sides.
- Payments with Stripe in the shop: cards, wallets, 3-D Secure, slow payment methods, partial refunds, disputes. PayPal is gone.
- Orders take their goods from the stock, hold them for 30 minutes and return them when nobody pays. While a bank is still working on a payment,
  they stay held.
- The server decides prices and totals, and only Stripe says whether an order is paid. Before, the browser could set all of it.
- Accounts with password reset, limits against guessing, and deletion.
- An admin area with an overview, orders, refunds, products, pictures and accounts.
- A look with color, light and dark: every state of an order has its own color and icon, categories are buttons with icons, and an order shows
  how far it is.
- Emails about orders, payments, parcels and refunds.
- Docker image and Compose file, health checks, migrations, tests with a real database.

Data of the old version cannot be taken over.
