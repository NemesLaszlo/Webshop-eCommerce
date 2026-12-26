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
4242". Emails arrive when it is paid, shipped or refunded, and when it was canceled because nobody paid.

### Making an account

1. Enter an email address. The page stays open, so a typo can be corrected and the link sent again. By default, one address gets at most three emails an hour.
2. Open the link in the email. It works for 24 hours by default. Choose a name and a password, and you are signed in.

Opened in the same browser, the link leads on to the cart, and the page where you began goes on to the checkout when you come back to it. On another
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

![Paid orders to ship, products that run out, and the revenue of 30 days](images/admin-overview.webp)

What has to be shipped, what runs out, and the revenue of the last 30 days without refunds and lost disputes. When a customer disputes a payment, a bank
asks about one, or a refund failed, a box at the top says so and leads to these orders.

### Orders

![The list of orders with search and filters](images/admin-orders.webp)

Search by number, name or email address, or show only what has to be shipped or needs attention. Open an order to mark it as shipped, with the
carrier and, if there is one, the tracking number, and later as delivered. The customer gets an email when it is shipped.

The order shows its payment as Stripe has it when you open the page: status, payment method, what was charged and refunded, the Stripe fee, the net
amount, the risk and the receipt. "Refresh" reads it once more, for example when the fee was not there yet. When a part is missing, the page says why, and the
rest of the order works as usual. More about it is in [Payments](payments.md#the-payment-on-the-admin-page).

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

### Products

![A product with its pictures and its stock](images/admin-product.webp)

- Up to eight pictures by default, which can be moved and removed. The first one is shown in the lists.
- The stock is changed by adding and taking away, so that an order that arrives in the same moment is not lost.
- A product cannot be deleted, because orders refer to it. Set it to inactive, and customers do not see it any more.
- When two admins edit the same product, the second one is told and nothing is overwritten.

### Users

Make somebody an admin, or block an account. Blocking signs the person out everywhere at once. The last admin cannot be removed.
