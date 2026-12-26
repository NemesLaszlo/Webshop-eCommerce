# Payments

The rule behind everything: **only Stripe says whether an order is paid.** The browser cannot say it, and even the webhook is only a hint to
look.

![The steps from the order to the payment between browser, server, MongoDB and Stripe](diagrams/payment.png)

1. The browser sends products, quantities, the address and the total it showed. The server calculates the total again and refuses the order
   when it differs. In one transaction, it takes the goods from the stock and writes the order.
2. The server creates a PaymentIntent for the order, or returns the one that exists.
3. The customer pays in the form of Stripe. The bank may ask for an approval (3-D Secure).
4. Something tells the server that there is news: the webhook, the browser that comes back, or a job.
5. The server asks Stripe for the state of the payment.
6. The order becomes paid, once, together with its email. The email holds the terms that the order was placed under. When they cannot be read, it has links to them, and the
   order becomes paid all the same.

So it makes no difference when a webhook is lost, late, repeated or in the wrong order.

## Who does what

| | Stripe | The shop |
|---|---|---|
| Card number and security code | gets them directly from the browser, in a form that is a page of Stripe inside of the shop's page | never sees them. Of the card, it keeps only the brand and the last four digits |
| Approval by the bank (3-D Secure), wallets, checks for fraud | does all of it | waits for the result |
| Which ways to pay are offered | decides by your settings in the Dashboard, the currency and the country | shows what Stripe offers |
| The amount | takes what the server says | calculates it on the server; what the browser sends is only compared |
| Whether an order is paid | knows it | asks |
| Stock, order, emails | knows nothing about them | does all of it |

**What Stripe gets:** from the server the amount, the currency, the name of the shop, the number and the id of the order, and the name and address for shipping, which
help to detect fraud. From the browser, when the customer pays, what is in the payment form; the shop fills in the name, the address and the email address there.
The form sends the email address only for ways to pay that need it. Stripe does not get the products. Mention this in your privacy policy.

**What the shop keeps:** the id of the payment, whether it was real money or a test, the ids of the tries that failed, how it was paid, such as "Visa" and the last four digits, why the last try failed, the refunds with their amount, state and
reason, and the disputes with their amount, state and the date for an answer. Everything else that admins see of a payment is read from Stripe when they open the order. When the personal data of an
[old order](deployment.md#old-orders) is removed, the id, the refunds, the disputes and their amounts stay. The payment method, why the last try failed and the reasons that admins typed are gone, and admins do not
see the receipt any more. Stripe still has what it got.

## States of an order

![Waiting for payment, paid, shipped, delivered, canceled and refunded, with what leads from one to the next](diagrams/order-states.png)

What Stripe says about a payment, and what it means for the order:

| At Stripe | The order |
|---|---|
| `requires_payment_method`, `requires_action`, `requires_confirmation` | waits for the customer. A declined card is here too, with its reason |
| `processing` | waits for the bank, for days if need be. The goods stay reserved |
| `succeeded` | is paid. If it was canceled before, the money goes back |
| `canceled` | is canceled, and the goods go back into the stock |

## The payment on the admin page

Whoever opens an order as an admin sees its payment as Stripe has it at that moment:

- **Status and payment method**, also for a try that was declined.
- **Charged and refunded**, in the currency of the order.
- **Stripe fee and net.** Net is what is left after the refunds and the fee. Stripe writes the fee down some time after the payment, so it can be
  missing at first. It is in the currency of your Stripe account. When that is another one than the shop's, or the payment is disputed, the net amount
  is not shown, because the shop cannot know it. What a payment costs is on the [price list of Stripe](https://stripe.com/pricing); the fee usually
  does not come back with a refund.
- **Risk**, as Stripe rates it: normal, elevated or highest. Look at the order again before you ship one that is not normal.
- **Receipt**, a page of Stripe that you can send to a customer.

None of this decides anything in the shop. When Stripe does not answer, or the key may not read a part, the page says so and the rest works.
Only a dispute that is open here is read again too, in case Stripe's report that it ended got lost. If the bank decided for you, the order can be paid back again at once.

## When something goes wrong

| What happens | What the shop does |
|---|---|
| The order is sent twice | the same `checkoutId` returns the order that exists |
| The price or the stock changed | the order is refused, and the page shows what is new |
| The card is declined | the order waits, and the customer can try another card |
| The tenth try to pay one order fails | the payment and the order are canceled, and the goods go back into the stock. Whoever tries out stolen cards gets no more of them for it. After ten such orders in 24 hours, the account cannot place another |
| The customer closes the page | the order can be paid from "Orders" until its time is over |
| Nobody pays for 30 minutes, or as long as `SHOP_RESERVATION_MINUTES` says | the payment is canceled at Stripe, then the goods go back into the stock |
| The customer pays at the moment the order is canceled | Stripe allows only one of the two; the order follows it |
| A slow payment, such as a direct debit | the order waits, and the goods stay reserved. The shop never cancels it |
| The total is below what Stripe takes, about 0.50 EUR | the order is canceled and the customer is told |
| Stripe does not know a payment, for example after the keys changed | the order is canceled, and the log has a warning |
| A payment arrives for a canceled order | it is paid back, and the order stays canceled |
| The server stops after a refund was requested | the job finishes it, and looks at Stripe first so that nothing is paid back twice |
| Somebody makes a refund in the Stripe Dashboard | the order takes it over. When it is more than what is left of the order, it is not counted but gets a line in the history, and it is counted when a refund that was in its way fails later. An older order where this already went wrong corrects itself when an admin tries "Paid back another way", or when a refund of it fails |
| A refund fails | the order returns to its state before, and the order and the overview of the admins show what is owed until it is paid back |
| It fails again, for example because the card is closed | an admin pays the money another way and records it: see [Paid back another way](#paid-back-another-way) |
| A refund failed here, but Stripe says that it succeeded or is on its way | it stays failed, and the order tells the admins to look at the payment in the Dashboard before they pay anything back |
| A customer disputes a payment | the order and the overview show it to the admins: see [Disputes](#disputes) |

## Disputes

A customer can ask their bank to take a payment back. The bank decides, not Stripe and not the shop. Answer in the Stripe Dashboard: the order shows until when, and has
a link to the payment. The shop writes no email about it.

| At Stripe | The order |
|---|---|
| The bank only asks (`warning_needs_response`, `warning_under_review`) | shows a notice. A refund still works, and a full one can end it |
| The dispute is open | shows a notice. Stripe pays nothing back until the bank has decided, so there is no refund. What a failed refund still owes waits too |
| Won, or the bank stopped asking | is as before |
| Lost, or paid back by Stripe before it became a dispute (`prevented`) | the money is gone. It is no revenue, cannot be refunded, and nobody owes it. When all of it is gone, the order is refunded and is not shipped |

- When a part was lost, the rest of the order goes on, and can still be refunded.
- When the dispute is in another currency than the order, nobody can say how much of the order it is. All that is left of the payment counts as gone.
- A lost dispute can be won later, for example after an appeal. Then the order is again what it was, and what was owed before is owed again.
- **The goods of a lost order stay out of the stock.** If they came back, add them under "Products". When the bank decides for you later, take them out there again
  before you ship. Otherwise they are counted twice.

## Paid back another way

When a refund failed, "Paid back another way" on the order records that you pay the money yourself, for example by bank transfer. It moves no money.

1. Record it first. The shop asks Stripe for the refunds and disputes of the payment, and refuses when nothing is owed any more or a dispute is open.
2. Send the money only after that worked. From then on, the amount counts as paid back, and the shop never asks Stripe to pay it too.

When the payment belongs to another Stripe account, because the keys were changed, the shop cannot ask. It records the amount all the same, and the history of the order says
that nobody checked it. Look in the old account yourself before you send the money.

The customer gets an email that the money comes another way, without the reason that you typed. While a bank only asks about the payment, the shop warns you but lets you
record it: the bank could still take the payment back, and the customer would have the money twice. A refund through Stripe is the safe way when it works.

## When a customer withdraws

A customer can withdraw from a paid order, or from some of its items. The order keeps the statement, and Stripe is not asked anything. It is no refund.

| | What a withdrawal does |
|---|---|
| Money | nothing. An admin makes the refund by hand, as any other. The shop suggests no amount for the withdrawn items |
| Stock | nothing. With the refund, an admin can put all items back. While only a part is withdrawn, the shop refuses that, because the customer keeps the rest. Add the items of the part under "Products" |
| Shipping | a paid order cannot be marked as shipped until an admin has closed the request. When all of the money went back, it is not shipped either |
| State of the order | nothing. It stays paid, shipped or delivered until all of its money went back |

- **To pay back** is an order with an open request and with money that is left. A refund that is on its way counts as paid. When it fails, the order is to be paid back again.
- **A refund closes no request.** After one for a part, an admin closes it. After one for all that was left, nothing is to be done.
- **A dispute comes first.** While one is open, Stripe pays nothing back, but the day to pay back stays the same. When the bank only asks, a refund works. When the
  bank gave all of the money to the customer, nothing is left to pay back.

With `SHOP_ALERT_EMAIL`, the shop gets [an email](#emails-when-something-is-wrong) for each statement. What an admin has to do, and by when, is in the [guide](guide.md#when-a-customer-withdraws).

## Setting up Stripe

You need three values in `.env`:

- `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` from [API keys](https://dashboard.stripe.com/test/apikeys). Use the test keys
  (`sk_test_`, `pk_test_`) until you open the shop. The server refuses to start when one key is live and the other one is not.
- `STRIPE_WEBHOOK_SECRET`, which belongs to the webhook.

A restricted key (`rk_`) is safer than the secret key, because it can only do what the shop needs. Its rights:

| Right | Level | Without it |
|---|---|---|
| Payment Intents | write | nobody can pay |
| Charges and Refunds | write | no refunds, and orders do not show how they were paid |
| Disputes | read | the shop does not know about disputes, and "Paid back another way" cannot be recorded |
| Balance | read | admins do not see the Stripe fee |
| Events | read | the shop does not find what the webhook did not bring, and does not notice that nothing arrives |

When a right is missing, the log has a line with the answer of Stripe, which names the key and says that it lacks access or permissions. For what is only shown, it is
`How an order was paid could not be read` or `A part of a payment could not be read`. An order becomes paid all the same, as long as the first right is there.

An order remembers whether its payment was a test or real money. After you changed from test keys to live ones, or back, the shop leaves refunds of the other kind alone:

| Order | With the keys of the other kind |
|---|---|
| A test order in a shop with live keys | does not count on the overview, and cannot be refunded or recorded as paid back another way. Close a withdrawal from it. A refund on its way stays as it is. When nobody paid it, it is canceled |
| An order with real money in a shop with test keys | cannot be refunded, recorded as paid back another way, canceled or paid until the live keys are back, and its goods stay reserved |

The shop does not know this for orders from before the end of December 2026. The next paragraph is about them, and about another account of the same kind.

Finish open payments and refunds before you change to the keys of another account, because the new keys do not see them. An order that
waits for such a payment is canceled, and such a refund is shown as failed. Look in the old account whether the money went back before you
repeat it.

The payment methods come from the [settings in the Dashboard](https://dashboard.stripe.com/settings/payment_methods). Cards, wallets and
methods with a redirect or a delay all work with the same code.

### The webhook on your computer

The [Stripe CLI](https://docs.stripe.com/stripe-cli) sends the events of your test account to your computer. It prints the secret when it
starts.

```bash
stripe listen --forward-to localhost:5000/api/webhooks/stripe --events payment_intent.succeeded,payment_intent.processing,payment_intent.payment_failed,payment_intent.canceled,refund.created,refund.updated,refund.failed,charge.dispute.created,charge.dispute.updated,charge.dispute.closed,charge.dispute.funds_withdrawn,charge.dispute.funds_reinstated
```

This is for `npm run dev`. With `docker compose up`, the shop listens on port 8080, so write `localhost:8080` instead.

To try the shop without the Stripe CLI, write `whsec_none` as the secret. This only works with test keys. Payments still work, because the shop asks Stripe when the customer
comes back. Refunds and disputes that are made in the Dashboard take up to 15 minutes, until the shop [asks for them](#when-events-do-not-arrive).

### The webhook online

Add an [endpoint](https://dashboard.stripe.com/webhooks) with the address `https://<your shop>/api/webhooks/stripe` and these twelve events. Its
signing secret goes into `STRIPE_WEBHOOK_SECRET`. Choose Snapshot as the payload style. The shop cannot read thin events and refuses them.

| Event | What the shop does |
|---|---|
| `payment_intent.succeeded`, `.processing`, `.payment_failed`, `.canceled` | reads the payment from Stripe and brings the order to the same state |
| `refund.created`, `.updated`, `.failed` | reads the refund. One that was made in the Dashboard is added to its order |
| `charge.dispute.created`, `.updated`, `.closed`, `.funds_withdrawn`, `.funds_reinstated` | reads the dispute, and counts the money that the bank took or gave back |

An event without a valid signature is refused. When the shop cannot handle one, it answers with an error, and Stripe sends it again for up to three days.
Payments of other systems in the same Stripe account are ignored.

### Checking the setup

One command says whether Stripe is set up right, with test keys and with live keys. Run it while the shop runs, because it waits for an event to arrive there:

```bash
npm run cli -- check-stripe
docker compose exec shop node backend/dist/cli.js check-stripe
```

It prints a line for each check, with `ok`, `PROBLEM` or `not checked`, and ends with the exit code 1 when there is a problem:

- Stripe takes the secret key, and the key may read what the shop needs. For each right that is missing, it says what the shop loses.
- The clock of the server is at most 5 minutes off.
- A payment can be opened, with a text for the bank statement as an order has it, and the publishable key belongs to the same account.
- The event of this payment arrives at the webhook. This takes up to 30 seconds.
- The webhook endpoint gets all twelve events, the domain is registered for Apple Pay, Google Pay and Link, and the account can take payments and pay out.
- The name on the bank statement leaves room for the number of the order. When it does not, the line has a note, and the exit code stays the same.

It charges nobody. At Stripe it opens one payment of 500.00, or 50,000 yen, without a payment method, and cancels it right away. You see it in the Dashboard as canceled. When
you stop the command in between, the payment stays there as incomplete, which charges nobody either. Its id is in the output, so you can cancel it in the
Dashboard.

A restricted key needs three more rights for all of these checks: read for webhook endpoints, payment method domains and the account. The shop itself does not
need them, and without them the command says "not checked". The endpoint and the domain are also not checked when `PUBLIC_URL` is a local address.

Like every command but `test-email`, it brings the database up to date first.

### When events do not arrive

Every 15 minutes, the shop asks Stripe for the events since the last time and gives them to the same code as the webhook. So a refund from the
Dashboard or a dispute is found although its event was lost. What the shop knows already changes nothing.

- Stripe keeps events for 30 days. When the shop was away for longer, the log has an error with the time to look at in the Dashboard.
- When Stripe does not answer, the next run starts at the same place again.
- Live and test keys have a place of their own. When a live shop ran on test keys for a while, the search with the live keys goes on where it stopped, up to
  30 days back.
- When the clock of the server is more than 5 minutes off, the run ends with an error in the log that says so, and nothing is lost: once the clock is right, the
  next run starts at the same place. With a clock that is ahead, the webhook refuses every event until then.
- An event that can never be handled, for example because Stripe does not know its object, is in the log and does not stop the others. After you gave a
  restricted key a right that it lacked, look at the payments of that time in the Dashboard, because those events are not read again.
- A shop that is online notices when Stripe has an event that is older than 15 minutes and the webhook brought neither this one nor a newer one. This
  starts with the first run, so events from before an update do not count.

### Emails when something is wrong

With `SHOP_ALERT_EMAIL`, one address gets an email when money needs a person. It names the order and the amount and has a link to the order for admins. It
does not name the customer.

| When | How often |
|---|---|
| A refund failed | once for each refund |
| A payment arrived for a canceled order. The shop pays it back by itself | once for each order |
| Stripe does not know the payment of an order, so the order was canceled | once for each order |
| A payment has another amount or currency than its order, so the order does not become paid | once for each order |
| Stripe reports a refund that is more than what is left, or that succeeded after it failed here | once for each refund |
| A customer [withdrew](#when-a-customer-withdraws) from an order or from a part of it, or added items | once for each statement. One that changes nothing sends none |
| Stripe has events that the webhook did not bring, sends them with the payload style Thin, or was not asked for more than 30 days | once a day at most for each of the three |

### Before you take real money

1. Activate your account at Stripe, and choose the ways to pay for live mode. They are separate from those of the test mode.
2. [Delete your test orders](#deleting-test-orders), while the test keys are still in `.env`.
3. Put the live keys into `.env`, both of them. The server refuses to start with one of each.
4. Add the webhook in live mode, with a secret of its own. With a live key, the server refuses a secret that is too short to be a real one.
5. Open the shop only with HTTPS, and with `PUBLIC_URL` set to its real address. The form of Stripe and the way back from a bank need it.
6. Set the name that customers see on their bank statement, in the Stripe Dashboard. A name that they do not know is a common reason for disputes. For cards, the shop adds
   the number of the order, such as `NO 100002`. Stripe puts the number behind your name and cuts what is longer than 22 characters together. So when the name has more than 10
   characters, also set the shortened descriptor there, with 2 to 10 characters. It stands in front of the number.
7. Run [`check-stripe`](#checking-the-setup) with the live keys.
8. Buy something with a real card, pay it back as an admin, and look for both in the Dashboard.
9. Decide who answers disputes. There is a deadline, and the shop shows them only on the overview and on the order.

### Deleting test orders

This command deletes the orders that were paid with test keys and those of the demo data. Without `--yes`, it only says what it would do. It names
every order by its number, and says whether the keys are test or live ones:

```bash
docker compose exec shop node backend/dist/cli.js delete-test-orders
docker compose exec shop node backend/dist/cli.js delete-test-orders --yes
```

On your computer, it is `npm run cli -- delete-test-orders`. Make a [backup](deployment.md#backup) first, because it cannot be undone.

- **It never deletes an order with real money.** It asks Stripe about each payment, and only a test may go. An order whose payment Stripe does not know with these keys stays,
  unless it is marked as a test and the keys are live ones. An unpaid order without a payment stays too.
- Run it with the test keys that the orders were made with. Live keys do not know test payments, so with them the shop cannot tell what an order from before the end of
  December 2026 was.
- Goods that were neither shipped nor returned go back into the stock. A payment that is still open is canceled first. While a bank works on one, its order stays.
- Accounts, reviews and emails that wait stay. Remove test accounts and their reviews as an admin. Pictures that only these orders used are deleted by the
  job that looks for unused ones. The numbers of the deleted orders are not used again.
- When it is stopped, run it again. It goes on with what is left. When Stripe is the reason, it says whether Stripe did not answer, or the key is wrong or lacks a right, and
  ends with the exit code 1.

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
