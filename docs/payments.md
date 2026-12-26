# Payments

The rule behind everything: **only Stripe says whether an order is paid.** The browser cannot say it, and even the webhook is only a hint to
look.

| You want to | Read |
|---|---|
| understand it | [How a payment goes](#how-a-payment-goes), [When something goes wrong](#when-something-goes-wrong) |
| give money back, or lost some | [Refunds](#refunds), [Disputes](#disputes), [When a customer withdraws](#when-a-customer-withdraws) |
| try the shop with test keys | [Setting up Stripe](#setting-up-stripe), [Test orders](#test-orders) |
| take real money | [Going live](#going-live), [Checking the setup](#checking-the-setup) |
| run it | [Every day](#every-day), [Bookkeeping](#bookkeeping), [What the shop does not do](#what-the-shop-does-not-do) |

## How a payment goes

![The steps from the order to the payment between browser, server, MongoDB and Stripe](diagrams/payment.png)

1. The browser sends products, quantities, the address, the total it showed, and the versions of the Terms and Returns it showed. The server calculates the
   total again and refuses the order when the total or one of the versions is another one. In one transaction, it takes the goods from the stock and writes the order.
2. The server creates a PaymentIntent for the order, or returns the one that exists.
3. The customer pays in the form of Stripe. The bank may ask for an approval (3-D Secure).
4. Something tells the server that there is news: the webhook, the browser that comes back, the job that runs when the time to pay is over, or the
   job that looks every 15 minutes for [events that got lost](#when-events-do-not-arrive).
5. The server asks Stripe for the state of the payment.
6. The order becomes paid, once, together with its email. The email holds the terms that the order was placed under, or links to them when they
   cannot be read at that moment.
7. The page shows the paid order.

So it makes no difference when a webhook is lost, late, repeated or in the wrong order.

### Who does what

| | Stripe | The shop |
|---|---|---|
| Card number and security code | gets them directly from the browser, in a form that is a page of Stripe inside of the shop's page | never sees them. Of the card, it keeps only the brand and the last four digits |
| Approval by the bank (3-D Secure), wallets, checks for fraud | does all of it | waits for the result |
| Which ways to pay are offered | decides by your settings in the Dashboard, the currency and the country | shows what Stripe offers |
| The amount | takes what the server says | calculates it on the server; what the browser sends is only compared |
| Whether an order is paid | knows it | asks |
| Stock, order, emails | knows nothing about them | does all of it |

**What Stripe gets.** From the server: the amount, the currency, the name of the shop, the number and the id of the order, and the name and address for
shipping, which help to detect fraud. From the browser, when the customer pays: what is in the payment form. The shop fills in the name, the address and
the email address there, and the form sends the email address only for ways to pay that need it. Stripe does not get the products. Say this in your privacy policy.

**What the shop keeps.** The id of the payment, whether it was real money or a test, how it was paid, such as "Visa" and the last four digits, the ids of
the tries that failed, why the last one failed, and the refunds and disputes with their amounts and states. Everything else that admins see of a payment is
read from Stripe when they open the order. When the personal data of an [old order](deployment.md#old-orders) is removed, how it was paid is gone too, and
admins do not see the receipt any more. Stripe still has what it got.

### States of an order

![Waiting for payment, paid, shipped, delivered, canceled and refunded, with what leads from one to the next](diagrams/order-states.png)

| At Stripe | The order |
|---|---|
| `requires_payment_method`, `requires_action`, `requires_confirmation` | waits for the customer. A declined card is here too, with its reason |
| `processing` | waits for the bank, for days if need be. The goods stay reserved |
| `succeeded` | is paid. If it was canceled before, the money goes back |
| `canceled` | is canceled, and the goods go back into the stock |

## When something goes wrong

| What happens | What the shop does |
|---|---|
| The order is sent twice | the same `checkoutId` returns the order that exists |
| The price, the stock or the terms changed | the order is refused, and the page shows what is new |
| The card is declined | the order waits, and the customer can try another card |
| The tenth try to pay one order fails | the payment and the order are canceled, and the goods go back into the stock. So nobody can try out many stolen cards on it. A try that ends before the bank was asked does not count |
| Ten orders of one account end unpaid within 24 hours | the account cannot place another one until the first of them is older than that |
| The customer closes the page | the order can be paid from "Orders" until its time is over |
| The customer starts a new checkout | the unpaid order before is canceled |
| Nobody pays for 30 minutes, or as long as `SHOP_RESERVATION_MINUTES` says | the payment is canceled at Stripe, then the goods go back into the stock |
| The customer pays at the moment the order is canceled | Stripe allows only one of the two; the order follows it |
| A slow payment, such as a direct debit | the order waits, and the goods stay reserved. The shop never cancels it |
| The total is below what Stripe takes, about 0.50 EUR | the order is canceled and the customer is told |
| A payment arrives for a canceled order | it is paid back, and the order stays canceled |
| A payment has another amount or currency than its order | the order does not become paid, and its history says so. Look at the payment in the Dashboard |
| Stripe does not answer | nobody can pay. An order with an open payment is not canceled, and refunds wait. The jobs go on when Stripe is back |
| Stripe does not know a payment, for example after the keys changed | the order is canceled, and the log has a warning |

**A customer says that they paid, but the order still waits.** Open the order. "Payment" shows what Stripe says at this moment. When it is paid there, the
shop finds out by itself within 15 minutes. If it does not, the reason is in the history of the order, in the [log](deployment.md#watching-it), or on the
overview under "Check the connection to Stripe".

## Refunds

An admin pays back all or a part of an order, more than once if needed. The shop writes the refund down first and then sends it to Stripe. When the
server stops in between, a job finishes it, and looks at Stripe first so that nothing is paid back twice. The customer gets an email when Stripe says that
it is paid back. Their bank can take 5 to 10 business days to show it. The fee of Stripe usually does not come back.

| What happens | What the shop does |
|---|---|
| Somebody makes a refund in the Stripe Dashboard | the order takes it over |
| That refund is more than what is left of the order | it is not counted, but the history names it. It is counted when a refund that was in its way fails later |
| A refund stays "on its way" for days | the shop asks Stripe about it every minute. A common reason is that your balance at Stripe is too low: a refund to a card then [waits there](https://docs.stripe.com/refunds) until money comes in |
| A refund fails, for example because the card is closed | the order returns to its state before. The order and the overview show what is owed until it is paid back. Start a new refund, or [pay another way](#paid-back-another-way) |
| A refund failed here, but Stripe says that it succeeded or is on its way | it stays failed, and the order tells the admins to look at the payment in the Dashboard before they pay anything back |

### Paid back another way

When a refund failed, "Paid back another way" on the order records that you pay the money yourself, for example by bank transfer. It moves no money.

1. Record it first. The shop asks Stripe for the refunds and disputes of the payment, and refuses when nothing is owed any more or a dispute is open.
2. Send the money only after that worked. From then on, the amount counts as paid back, and the shop never asks Stripe to pay it too.

The customer gets an email that the money comes another way, without the reason that you typed.

- **When the payment belongs to another Stripe account,** because the keys were changed, the shop cannot ask. It records the amount all the same, and the
  history of the order says that nobody checked it. Look in the old account before you send the money. Only with test keys, and when the shop does not know
  whether the order was a test, it refuses: the payment could be a live one.
- **While a bank only asks about the payment,** the shop warns you but lets you record it. The bank could still take the payment back, and the customer would
  have the money twice. A refund through Stripe is the safe way when it works.

## Disputes

A customer can ask their bank to take a payment back. The bank decides, not Stripe and not the shop. Answer in the Stripe Dashboard: the order shows until
when, and has a link to the payment. The shop writes no email about it, but Stripe does.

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
- Stripe also takes a fee for a dispute. It is only in the Dashboard and in [its reports](#bookkeeping).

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

What an admin has to do, and by when, is in the [guide](guide.md#when-a-customer-withdraws).

## Test orders

An order remembers whether its payment was a test or real money. The orders of the demo data count as tests too. While the shop runs with test keys, no
order has a mark. After you changed from test keys to live ones, or back, the shop leaves the money of the other kind alone:

| Order | With the keys of the other kind |
|---|---|
| A test order in a shop with live keys | has the mark "Test". It does not count on the overview, and cannot be refunded or recorded as paid back another way. Close a withdrawal from it. A refund on its way stays as it is. When nobody paid it, it is canceled |
| An order with real money in a shop with test keys | cannot be refunded, recorded as paid back another way, canceled or paid until the live keys are back, and its goods stay reserved |

The shop does not know the kind of orders from before the end of December 2026. One that still waits for its payment learns it from the next news about it. One that was paid
does not: it has no mark and counts on the overview. The command below asks Stripe. With `--yes` and the test keys, it deletes the test orders. With the live keys, it marks the real ones.

### Deleting test orders

This command deletes the orders that were paid with test keys and those of the demo data. Without `--yes`, it only says what it would do, and
remembers nothing. It names by its number every order that it deletes or keeps for a reason, counts those with real money, and says whether the keys are test or live ones:

```bash
docker compose exec shop node backend/dist/cli.js delete-test-orders
docker compose exec shop node backend/dist/cli.js delete-test-orders --yes
```

On your computer, it is `npm run cli -- delete-test-orders`. Make a [backup](deployment.md#backup) first, because it cannot be undone.

- **It never deletes an order with real money.** It asks Stripe about each payment, and only a test may go. An order whose payment Stripe does not know with these keys stays,
  unless it is marked as a test and the keys are live ones. An unpaid order without a payment stays too.
- Run it with the test keys that the orders were made with. Live keys do not know test payments, so with them the shop cannot tell what an order that is not marked was.
- Goods that were neither shipped nor returned go back into the stock. A payment that is still open is canceled first. While a bank works on one, its order stays.
- Accounts, reviews and emails that wait stay. Remove test accounts and their reviews as an admin. Pictures that only these orders used are deleted by the
  job that looks for unused ones. The numbers of the deleted orders are not used again.
- When it is stopped, run it again. It goes on with what is left. When Stripe is the reason, it says whether Stripe did not answer, or the key is wrong or lacks a right, and
  ends with the exit code 1.

## Setting up Stripe

Start in a [sandbox](https://docs.stripe.com/sandboxes), which is a part of your Stripe account for tests, with keys, a webhook and settings of its own. No
money moves there. The test mode of an older account works the same way.

### The keys

You need three values in `.env`:

- `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` from [API keys](https://dashboard.stripe.com/test/apikeys). Use the test keys
  (`sk_test_`, `pk_test_`) until you open the shop. The server refuses to start when one key is live and the other one is not.
- `STRIPE_WEBHOOK_SECRET`, which belongs to the webhook: [on your computer](#the-webhook-on-your-computer) or [online](#the-webhook-online).

A restricted key (`rk_`) is safer than a secret key (`sk_`), because it can only do what the shop needs. It goes into `STRIPE_SECRET_KEY` too. Choose custom
permissions when you [create the key](https://docs.stripe.com/keys/restricted-api-keys), and give it these rights:

| Right | Level | Without it |
|---|---|---|
| Payment Intents | write | nobody can pay |
| Charges and Refunds | write | no refunds, and orders do not show how they were paid |
| Disputes | read | the shop does not know about disputes, and "Paid back another way" cannot be recorded |
| Balance | read | admins do not see the Stripe fee |
| Events | read | the shop does not find what the webhook did not bring, and does not notice that nothing arrives |
| Webhook Endpoints, Payment Method Domains, Account | read | only [`check-stripe`](#checking-the-setup) uses them, and says "not checked" |

When a right is missing, the log has a line with the answer of Stripe, which names the key and says that it lacks access or permissions. For what is only shown, it is
`How an order was paid could not be read` or `A part of a payment could not be read`. An order becomes paid all the same, as long as the first right is there.

### The webhook on your computer

The [Stripe CLI](https://docs.stripe.com/stripe-cli) sends the events of your test account to your computer. Sign in with `stripe login`, then start it. It prints the
secret:

```bash
stripe listen --forward-to localhost:5000/api/webhooks/stripe --events payment_intent.succeeded,payment_intent.processing,payment_intent.payment_failed,payment_intent.canceled,refund.created,refund.updated,refund.failed,charge.dispute.created,charge.dispute.updated,charge.dispute.closed,charge.dispute.funds_withdrawn,charge.dispute.funds_reinstated
```

This is for `npm run dev`. With `docker compose up`, the shop listens on port 8080, so write `localhost:8080` instead.

To try the shop without the Stripe CLI, write `whsec_none` as the secret. This only works with test keys. Payments still work, because the shop asks Stripe when the customer
comes back. Refunds and disputes that are made in the Dashboard take up to 15 minutes, until the shop [asks for them](#when-events-do-not-arrive).

### The webhook online

In the Dashboard, open [Webhooks](https://dashboard.stripe.com/webhooks) and create an event destination for your account:

1. Choose **Snapshot** as the payload format, although Stripe recommends Thin. The shop cannot read thin events and refuses them.
2. Select these twelve events.
3. Choose a webhook endpoint with the address `https://<your shop>/api/webhooks/stripe`.
4. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.

| Event | What the shop does |
|---|---|
| `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed`, `payment_intent.canceled` | reads the payment from Stripe and brings the order to the same state |
| `refund.created`, `refund.updated`, `refund.failed` | reads the refund. One that was made in the Dashboard is added to its order |
| `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated` | reads the dispute, and counts the money that the bank took or gave back |

An event without a valid signature is refused. When the shop cannot handle one, it answers with an error, and Stripe sends it again: with live keys for up to
three days, in a sandbox three times within some hours. Payments of other systems in the same Stripe account are ignored.

### Payment methods

Choose them in the [settings of the Dashboard](https://dashboard.stripe.com/settings/payment_methods). The shop needs no change for it. Stripe offers a customer
only what fits the currency, the amount and the country.

| Kind | In this shop |
|---|---|
| Cards | work |
| Apple Pay, Google Pay | work, on devices that have them, after you [registered the domain](https://dashboard.stripe.com/settings/payment_method_domains). Register the exact name in `PUBLIC_URL`: `www.example.com` and `example.com` are two |
| Methods that lead to a bank or another provider and back | work. Some, such as PayPal and Klarna, may also need the registered domain |
| Direct debits | work. The order waits for days, and its goods stay reserved |
| Vouchers and bank transfers, which the customer pays later on their own | **leave them off.** The shop cancels the order when its 30 minutes are over, before the money can arrive |
| Link, the wallet of Stripe | is switched off in the form |

### The name on the bank statement

A name that customers do not know is a common reason for disputes. Set it in the [business details](https://dashboard.stripe.com/settings/business-details) in the
Dashboard. For cards, the shop adds the number of the order: `WEBSHOP* NO 100002`.

The whole text has at most 22 characters, and Stripe cuts what is longer. When your name has more than 10 characters, also set the shortened descriptor there,
with 2 to 10 characters. It stands in front of the number.

### Checking the setup

One command says whether Stripe is set up right, with test keys and with live keys. Run it while the shop runs, because it waits for an event to arrive there:

```bash
npm run cli -- check-stripe
docker compose exec shop node backend/dist/cli.js check-stripe
```

It prints a line for each check, with `ok`, `PROBLEM` or `not checked`. Only `PROBLEM` ends with the exit code 1. A right that the key lacks is `not checked`, except Payment
Intents, which is a `PROBLEM`. So read these lines too. For refunds, it only tries to read, so it does not show whether the key may pay money back:

- Stripe takes the secret key, and the key may read what the shop needs. For each right that is missing, it says what the shop loses.
- The clock of the server is at most 5 minutes off.
- A payment can be opened, with a text for the bank statement as an order has it, and the publishable key belongs to the same account.
- The event of this payment arrives at the webhook. This takes up to 30 seconds.
- The webhook endpoint gets all twelve events, the domain is registered for Apple Pay and Google Pay, and the account can take payments and pay out. The endpoint and the domain are not
  checked when `PUBLIC_URL` is a local address.
- The name on the bank statement leaves room for the number of the order. When it does not, the line has a note, and the exit code stays the same.

It charges nobody. At Stripe it opens one payment of 500.00, or 50,000 yen, without a payment method, and cancels it right away. You see it in the Dashboard as canceled. When
you stop the command in between, the payment stays there as incomplete, which charges nobody either. Its id is in the output, so you can cancel it in the
Dashboard.

### Test cards

| Number | What happens |
|---|---|
| 4242 4242 4242 4242 | paid |
| 4000 0000 0000 0002 | declined |
| 4000 0025 0000 3155 | the bank asks for an approval |

Any future date and any CVC work. Stripe has [many more](https://docs.stripe.com/testing), also for disputes and for refunds that fail.

## Going live

1. **Activate your account** at Stripe. It asks for details about your business and your bank account.
2. **Fill the website.** Stripe [looks at it](https://docs.stripe.com/get-started/checklist/website), and may ask for what is missing:

   | Stripe wants to see | Where it goes in the shop |
   |---|---|
   | what you sell, and restrictions such as an age | the descriptions and pictures of the products |
   | the currency | is next to every price |
   | how to reach you, with an email address or a phone number, and your business address | the page Contact |
   | the rules for returns, refunds and cancellation | the page Returns. How a refund is paid is on "Payment and shipping" |
   | how, where and for how much you ship | "Payment and shipping" has the cost and the countries. Write the delivery times into Terms or Returns |
   | your privacy policy | the page Privacy |
   | that payments are safe | "Payment and shipping" says that Stripe handles them. Open the shop only with HTTPS |

   Admins write [these pages](guide.md#pages).
3. **Buy something in the sandbox** with a test card, and pay it back. This is the first time that your settings meet the real form of Stripe.
4. **[Delete your test orders](#deleting-test-orders)**, while the test keys are still in `.env`.
5. **Set up live mode.** Keys, payment methods, the webhook with its secret, and the domain are separate from those of the sandbox. Do the steps of
   [Setting up Stripe](#setting-up-stripe) once more there, and set the [name on the bank statement](#the-name-on-the-bank-statement).
6. **Put the three live values into `.env`**, with `PUBLIC_URL` as the real address with `https`, and run `docker compose up -d --wait`. With a live key, the server
   refuses a webhook secret that is too short to be a real one.
7. **Run [`check-stripe`](#checking-the-setup)** until no line says `PROBLEM`, and none says that the key lacks a right.
8. **Buy something with a real card**, pay it back as an admin, and look for both in the Dashboard.
9. **Decide who looks at the shop every day.** Set `SHOP_ALERT_EMAIL` to their address, and see that they get the emails of Stripe about disputes too.

### Changing keys later

- **A new key of the same account:** rotate it in the Dashboard and let the old one live for some days, at most seven. Put the new one into `.env`, run
  `docker compose up -d --wait`, then `check-stripe`.
- **A new secret of the webhook:** roll it in the same way. While both are valid, Stripe signs with both, so no event is lost.
- **Another account:** finish open payments and refunds first, because the new keys do not see them. An order that waits for such a payment is canceled, and such a
  refund is shown as failed. Look in the old account whether the money went back before you repeat it.

## Every day

| When | Look at |
|---|---|
| Every day | the overview: "To ship", "Needs attention" and, if it is there, "Check the connection to Stripe" |
| Before you ship | the risk of the payment on the order. When it is not normal, look at the order again |
| When a dispute comes | the last day for an answer. When nobody answers, it is lost |
| Every week | the errors in the [log](deployment.md#watching-it), and your balance at Stripe: refunds are paid out of it |
| Every month | the [reports for bookkeeping](#bookkeeping) |
| After a change of keys, webhook, domain or address | [`check-stripe`](#checking-the-setup) |

### The payment on the admin page

Whoever opens an order as an admin sees its payment as Stripe has it at that moment:

- **Status and payment method**, also for a try that was declined.
- **Charged and refunded**, in the currency of the order.
- **Stripe fee and net.** Net is what is left after the refunds and the fee. Stripe writes the fee down some time after the payment, so it can be
  missing at first. It is in the currency of your Stripe account. When that is another one than the shop's, or the payment is disputed, the net amount
  is not shown, because the shop cannot know it. What a payment costs is on the [price list of Stripe](https://stripe.com/pricing).
- **Risk**, as Stripe rates it: normal, elevated or highest.
- **Receipt**, a page of Stripe that you can send to a customer.

None of this decides anything in the shop. When Stripe does not answer, or the key may not read a part, the page says so and the rest works.
Only a dispute that is open here is read again too, in case Stripe's report that it ended got lost. If the bank decided for you, the order can be paid back again at once.

### Emails when something is wrong

With `SHOP_ALERT_EMAIL`, one address gets an email when money needs a person. It names the order and the amount and has a link to the order for admins. It
does not name the customer.

| When | How often |
|---|---|
| A refund failed | once for each refund |
| A payment arrived for a canceled order. The shop pays it back by itself | once for each order |
| Stripe does not know the payment of an order, so the order was canceled | once for each order |
| A payment has another amount or currency than its order | once for each order |
| Stripe reports a refund that is more than what is left, or one that failed here, but succeeded or is on its way at Stripe | once for each refund |
| A customer [withdrew](#when-a-customer-withdraws) from an order or from a part of it, or added items | once for each statement. One that changes nothing sends none |
| Stripe has events that the webhook did not bring, sends them as Thin, or was not asked for more than 30 days | once a day at most for each of the three |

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
  starts with the first run, so events from before an update do not count. The overview says so, and [an email](#emails-when-something-is-wrong).

After you restored a backup, read [Backup](deployment.md#backup).

## Bookkeeping

The shop has no export. The reports of Stripe hold every payment, refund, dispute and fee, and every payment there has the number of its order.

To see which orders are in a payout that reached your bank account:

1. Open the report [Payout reconciliation](https://dashboard.stripe.com/reports/reconciliation) in the Dashboard. It needs automatic payouts.
2. Choose the days. What counts is when the payout left your balance at Stripe, some days before it reached your bank.
3. Under "Payout reconciliation", click "Download" and choose "Itemized" and "All Columns". Under the metadata of the payment is `orderNumber`.

The file has a line for each payment, refund, dispute and fee, with the amount, the fee and what is left. With manual payouts, use the
[Balance report](https://dashboard.stripe.com/reports/balance), which has the same column but does not say what belongs to which payout.

Two things are not in it: money that you [paid back another way](#paid-back-another-way), which is on the order and in your bank account, and the tax, which is on each
order. Ask your accountant which of these papers they need.

## What the shop does not do

- **Invoices.** It makes none. Neither does it export orders.
- **Answer disputes.** You do it in the Dashboard.
- **Stop fraud.** It shows the risk that Stripe sees, and does not hold back an order because of it. Rules that block payments are in the Dashboard.
- **Save cards, take subscriptions, or charge later.** Each order is paid once, when it is placed.
- **Other currencies and tax by country.** See [Limits](architecture.md#limits).
- **The rules for cards (PCI).** The card data goes only to Stripe, which leaves you the smallest part of them. You still have to
  [confirm once a year](https://docs.stripe.com/security/guide) that you follow them.
- **Legal advice.** It does not know which law holds for you.

## How it is tested

- The tests run against a stand-in for Stripe that keeps payments and refunds in memory. It can lose answers, send events twice and refuse
  requests, which the real test account cannot do on demand.
- `stripe-contract.test.ts` sends the same requests to [stripe-mock](https://github.com/stripe/stripe-mock) in CI, which checks them with
  Stripe's own description of its API.
- With `STRIPE_TEST_SECRET_KEY` set to a test key, the same file also pays, declines, cancels and refunds in a real test account.
- Disputes, refunds that fail and the payment form in the browser are only tested against stand-ins.
