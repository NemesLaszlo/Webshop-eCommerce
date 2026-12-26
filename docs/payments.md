# Payments

The rule behind everything: **only Stripe says whether an order is paid.** The browser cannot say it, and even the webhook is only a hint to
look.

![The steps from the order to the payment between browser, server, MongoDB and Stripe](diagrams/payment.png)

1. The browser sends products, quantities, the address and the total it showed. The server calculates the total again and refuses the order
   when it differs. In one transaction, it takes the goods from the stock and writes the order.
2. The server creates a PaymentIntent for the order, or returns the one that exists.
3. The customer pays in the form of Stripe. The bank may ask for an approval (3-D Secure).
4. Something tells the server that there is news: the webhook, the browser that comes back, or the job.
5. The server asks Stripe for the state of the payment.
6. The order becomes paid, once, together with its email.

So it makes no difference when a webhook is lost, late, repeated or in the wrong order.

## States of an order

![Waiting for payment, paid, shipped, delivered, canceled and refunded, with what leads from one to the next](diagrams/order-states.png)

## When something goes wrong

| What happens | What the shop does |
|---|---|
| The order is sent twice | the same `checkoutId` returns the order that exists |
| The price or the stock changed | the order is refused, and the page shows what is new |
| The card is declined | the order waits, and the customer can try another card |
| The customer closes the page | the order can be paid from "Orders" until its time is over |
| Nobody pays for 30 minutes | the payment is canceled at Stripe, then the goods go back into the stock |
| The customer pays at the moment the order is canceled | Stripe allows only one of the two; the order follows it |
| A slow payment, such as a direct debit | the order waits, and the goods stay reserved. The shop never cancels it |
| The total is below what Stripe takes, about 0.50 EUR | the order is canceled and the customer is told |
| Stripe does not know a payment, for example after the keys changed | the order is canceled, and the log has a warning |
| A payment arrives for a canceled order | it is paid back, and the order stays canceled |
| The server stops after a refund was requested | the job finishes it, and looks at Stripe first so that nothing is paid back twice |
| Somebody makes a refund in the Stripe Dashboard | the order takes it over |
| A refund fails | the order returns to its state before, and the overview of the admins shows it until the money is paid back |
| A customer disputes a payment | the order is marked, and the admins see it on their overview. Answer it in the Stripe Dashboard |

## Setting up Stripe

You need three values in `.env`:

- `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` from [API keys](https://dashboard.stripe.com/test/apikeys). Use the test keys
  (`sk_test_`, `pk_test_`) until you open the shop. The server refuses to start when one key is live and the other one is not.
- `STRIPE_WEBHOOK_SECRET`, which belongs to the webhook.

A restricted key (`rk_`) works too. It has to be allowed to write payment intents and refunds, and to read disputes. When a right is missing,
the log has an error with `does not have access`, and the report of a dispute does not reach the overview.

Finish open payments and refunds before you change to the keys of another account, because the new keys do not see them. An order that
waits for such a payment is canceled, and such a refund is shown as failed. Look in the old account whether the money went back before you
repeat it.

The payment methods come from the [settings in the Dashboard](https://dashboard.stripe.com/settings/payment_methods). Cards, wallets and
methods with a redirect or a delay all work with the same code.

### The webhook on your computer

The [Stripe CLI](https://docs.stripe.com/stripe-cli) sends the events of your test account to your computer. It prints the secret when it
starts.

```bash
stripe listen --forward-to localhost:5000/api/webhooks/stripe --events payment_intent.succeeded,payment_intent.processing,payment_intent.payment_failed,payment_intent.canceled,refund.created,refund.updated,refund.failed,charge.dispute.created,charge.dispute.closed
```

This is for `npm run dev`. With `docker compose up`, the shop listens on port 8080, so write `localhost:8080` instead.

To try the shop without the Stripe CLI, write `whsec_none` as the secret. This only works with test keys. Payments still work, because the shop asks Stripe when the customer
comes back. Refunds and disputes that are made in the Dashboard do not arrive.

### The webhook online

Add an [endpoint](https://dashboard.stripe.com/webhooks) with the address `https://<your shop>/api/webhooks/stripe` and the nine events
above. Its signing secret goes into `STRIPE_WEBHOOK_SECRET`.

### Test cards

| Number | What happens |
|---|---|
| 4242 4242 4242 4242 | paid |
| 4000 0000 0000 0002 | declined |
| 4000 0025 0000 3155 | the bank asks for an approval |

Any future date and any CVC work. Stripe has [many more](https://docs.stripe.com/testing).

## How it is tested

- The tests run against a stand-in for Stripe that keeps payments and refunds in memory. It can lose answers, send events twice and refuse
  requests, which the real test account cannot do on demand.
- `stripe-contract.test.ts` sends the same requests to [stripe-mock](https://github.com/stripe/stripe-mock) in CI, which checks them with
  Stripe's own description of its API.
- With `STRIPE_TEST_SECRET_KEY` set to a test key, the same file also pays, declines, cancels and refunds in a real test account.
