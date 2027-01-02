# Using the shop

What customers and admins can do, page by page.

## For customers

### Finding a product

![The catalog with search, filters and product cards](images/catalog.webp)

Search by name, brand or category, and filter by category, price and stock. The filters are in the address, so a list can be bookmarked or
sent to somebody. A product that is sold out stays visible.

![A product with its picture, price, stock and description](images/product.webp)

Only customers who bought a product can review it, once, and they can change their review later. An admin can remove it.

### Ordering

The cart is kept in the browser, without an account. An account is needed to order. Whoever has none [makes one](#making-an-account) on the way,
and the cart stays.

![The checkout with the shipping address and the order](images/checkout.webp)

Prices and stock are checked again when the order is sent. If something has changed, the page says what, and nothing is ordered before the
customer agrees.

The line above the button links the pages that the shop has: terms, returns and privacy. They open in a new tab, so the address
stays. If the terms change while somebody is at the checkout, the first press orders nothing and the page links the new ones. The page of the order leads to the terms that it was placed under, and
the email about the payment has their whole text.

The page "Payment and shipping", linked at the bottom of every page, says how to pay, who sees which data, how refunds work, what shipping costs, where
the shop ships to and how much tax is in the prices. Shipping costs, countries and tax come from the settings.

### Paying

![The order with the payment form of Stripe](images/payment.webp)

The goods are held for 30 minutes, unless the [settings](deployment.md#shop) say something else. The form offers what is switched on in the Stripe
Dashboard. When a card is declined, the customer can try another one. An order that waits for its payment can also be paid later from "Orders".

Notes below the form say three things. Stripe handles the payment, and the shop never sees the card number. The customer is charged when they pay, and the bank
may ask for an approval. An order that is not paid in time is canceled and costs nothing. With test keys, the test cards of Stripe are listed there too.

![The paid order](images/order.webp)

The page of the order shows its state, the address and what happened when. When the way it was paid is known, it is there too, for example "Visa ending in
4242". Emails arrive when it is paid, shipped or refunded, also when the money comes back another way, when you withdrew from it, and when it was canceled
because nobody paid.

### Withdrawing from an order

![A paid order with the form to withdraw, where the customer ticks the items](images/withdraw.webp)

"Withdraw from contract here" is on the page of every order that is paid, until you withdrew from all of it or all of its money went back. It is also at the bottom of
every page.

- **From the order,** signed in: tick the items and confirm. An item is taken with its whole quantity.
- **From the bottom of a page,** also without an account: type your name, the number of the order and its email address, or the one that your account has now. This form
  is always for the whole order.

An email confirms what you stated, with the date and the time. The form says the same whether it found the order or not, so look for the email. When none comes,
check the number and the address and send the form again.

You can add items as long as the shop has not closed the request. What you stated cannot be taken back in the shop, so write to it if it was a mistake. An order that is
not paid yet can be canceled on its page. While a bank is still working on the payment, write to the shop.

The page of the order shows your latest statement, and when the shop closed the request. An order that is not on its way yet is not sent until the shop has decided.

### Making an account

1. Enter an email address. The page stays open, so a typo can be corrected and the link sent again. By default, one address gets at most three emails an hour.
2. Open the link in the email. It works for 24 hours by default. Choose a name and a password, and you are signed in.

Opened in the same browser, the link leads on to the cart, or to a page with a button to the products when the cart is empty, and the page where you began goes on to the checkout when you come back to it. On another
device, or in the browser of a mail app, make the account there. Then sign in where you began. The cart is still there.

The page says the same whether the address has an account or not. An address that has one gets an email that says so, with the ways to sign in and to
set a new password.

### The account

Change the name, email address and password, sign out, or delete the account. A forgotten password is replaced with a link that is sent by email,
works once and is valid for an hour by default. A new password signs out everywhere
else.

A new email address needs the password and gets a link too. Until somebody opens it and enters the password once more, the account keeps the old address.
The old address gets an email about the change. If it was not you, set a new password, and the link stops working.

### On a phone

![Catalog, product and cart on a phone, in the dark](images/phone.webp)

Every page works from a width of 360 pixels, with the keyboard, and in light and dark, as the device is set.

## For admins

The first admin is made on the [command line](deployment.md#on-one-server). Admins can make other people admins under "Users".

### Overview

![The overview with numbers for orders and stock, and a chart of the revenue of 30 days](images/admin-overview.webp)

The orders to ship, the products that run out, and the last 30 days: how many orders were paid, and the revenue without refunds and lost disputes. A day begins at
midnight in UTC.

Up to two boxes appear at the top:

- **Needs attention** when a customer disputes a payment, a bank asks about one, a refund failed, or a customer [withdrew](#when-a-customer-withdraws). It leads to these
  orders. It also names the [pages](#pages) that customers cannot read.
- **Check the connection to Stripe** when events of Stripe do not arrive or cannot be handled. It says what to compare. More is in
  [Payments](payments.md#when-events-do-not-arrive).

### Orders

![The list of orders with search and filters](images/admin-orders.webp)

Search by number, name or email address, or show only what has to be shipped or needs attention. Open an order to mark it as shipped, with the
carrier and, if there is one, the tracking number, and later as delivered. The customer gets an email when it is shipped. Under "Dates" are also the versions of Terms
and Returns that it was placed under.

The order shows its payment as Stripe has it when you open the page: status, payment method, what was charged and refunded, the Stripe fee, the net
amount, the risk and the receipt. "Refresh" reads it once more, for example when the fee was not there yet. When a part is missing, the page says why, and the
rest of the order works as usual. More about it is in [Payments](payments.md#the-payment-on-the-admin-page).

In a shop with live keys, orders that were paid with test keys and those of the demo data have the mark "Test". No real money was in them, so they cannot be paid
back. The overview does not count them, and they are only in the list without these two filters. One command [deletes them](payments.md#deleting-test-orders).

![The dialog for a refund](images/admin-refund.webp)

Refund the whole amount or a part, more than once if needed, and put the goods back into the stock if they came back. The money goes back the
way it was paid. Refunds that are made in the Stripe Dashboard appear here too.

When something is wrong with the money, the order says it at the top:

- **The customer disputes the payment, or their bank asks about it.** You see until when to answer, with a link to the payment in the Stripe Dashboard. While a dispute is
  open, nothing can be paid back. When the bank only asks, you can still refund, and a full refund can end it. Do not ship the order until it is over.
- **The bank took the money back.** The order says how much. If the goods came back, add them to the stock under "Products".
- **The customer is still owed money,** because a refund failed. Start a new one. If that fails too, choose "Paid back another way", record the amount, and only then send the
  money yourself, for example by bank transfer. The customer gets an email.

More about it is in [Payments](payments.md#disputes).

### When a customer withdraws

![An order for the admin, with what the customer withdrew from and until when to pay back](images/admin-withdrawal.webp)

The overview counts these orders, and they have the mark "Withdrawn" in the list. The order says at the top what the customer withdrew from, when, and until when to pay
back: 14 days after the statement. When the customer added items later, the days count from the first statement of the request.
With [`SHOP_ALERT_EMAIL`](payments.md#emails-when-something-is-wrong), the shop also gets an email for each statement.

**Nothing happens by itself.** You decide, and you act by that day:

| The order | What to do |
|---|---|
| Not shipped, all of it withdrawn | "Refund" the whole amount, and tick that all items go back into the stock |
| Not shipped, a part withdrawn | "Refund" the amount for these items, add them to the stock under "Products", then "Close the request". After that, the rest can be shipped |
| Shipped or delivered | you may wait until the goods are back or the customer shows that they sent them. Then "Refund". Put into the stock what came back. If money of the order is left, "Close the request" |
| The customer has no right to withdraw | "Close the request", and write to the customer. The shop sends no email about it |

- "Refund" suggests all that is left of the payment. For a part, type the amount yourself. The shop does not calculate it, and does not know what you have to pay back
  of the shipping costs.
- A refund of a part does not close the request. The order needs attention until you close it or all of its money went back.
- A closed request cannot be opened again, but the customer can withdraw again.
- While a payment is disputed, nothing can be paid back. The bank decides first.

**What the shop does not know.** It does not check the 14 days that a customer has to withdraw. It takes the statement for every paid order, however old. It does not know which products come without this right,
such as goods made to order. Whether all of this is enough for the law of your country is a question for somebody who knows that law.

### Products

![A product with its pictures and its stock](images/admin-product.webp)

- Up to eight pictures by default, which can be moved and removed. The first one is shown in the lists.
- A large picture shows how much of it has arrived. When the connection breaks, **Try again** goes on where it stopped, as long as the page is open.
- The stock is changed by adding and taking away, so that an order that arrives in the same moment is not lost.
- A product cannot be deleted, because orders refer to it. Set it to inactive, and customers do not see it any more.
- When two admins edit the same product, the second one is told and nothing is overwritten.

### Pages

![Writing the page about returns, with its preview](images/admin-page.webp)

Four pages are yours to write: Contact, Terms, Returns and Privacy. The shop does not write these texts and does not check them. Ask somebody who knows the law of
your country. Stripe also looks for them on the website of a shop, before and after it takes real money.

A page with a text is linked at the bottom of every page. One without a text has no link and no address. The preview shows the page as customers will see it. Nothing is
saved until you publish, so keep a draft in a file of your own.

| You type | Customers see |
|---|---|
| `# Returns by post` | a heading |
| `## Costs` | a smaller heading |
| `- within 14 days` | an item of a list |
| an empty line | a new paragraph |
| `**important**` | bold text |
| `https://example.com/form` | a link that shows its address and opens in a new tab |
| `help@example.com` | a link that opens the mail program |

Everything else stays as you type it, also numbers such as "3.2" and HTML. A text has at most 30,000 characters, which is about ten printed pages.

- **Terms and Returns** are part of an order. New orders refer to the text that you publish, and it goes into the email about the payment. Each version stays readable
  under its number for good, also after you changed or emptied the page. So write nothing private in it.
- **Contact and Privacy** have only one version. The text before is deleted.
- **An empty text** takes the page away.
- When two admins write the same page, the second one is told and nothing is overwritten.
- The texts of the demo data are only for trying the shop. A shop that is online hides them until you publish your own.

### Users

Make somebody an admin, or block an account. Blocking signs the person out everywhere at once. The last admin cannot be removed.
