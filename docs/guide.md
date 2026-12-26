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

The cart is kept in the browser, without an account. An account is needed to order. Whoever has none makes one on the way and comes back to the
checkout.

![The checkout with the shipping address and the order](images/checkout.webp)

Prices and stock are checked again when the order is sent. If something has changed, the page says what, and nothing is ordered before the
customer agrees.

### Paying

![The order with the payment form of Stripe](images/payment.webp)

The goods are held for 30 minutes. The form offers what is switched on in the Stripe Dashboard. When a card is declined, the customer can try
another one. An order that waits for its payment can also be paid later from "Orders".

![The paid order](images/order.webp)

The page of the order shows its state, the address and what happened when. Emails arrive when it is paid, shipped or refunded, and when it was
canceled because nobody paid.

### The account

Change the name, email address and password, sign out, or delete the account. A forgotten password is replaced with a link that is sent by email,
works once and is valid for an hour. A new password signs out everywhere else.

### On a phone

![Catalog, product and cart on a phone, in the dark](images/phone.webp)

Every page works from a width of 360 pixels, with the keyboard, and in light and dark, as the device is set.

## For admins

The first admin is made on the [command line](deployment.md#on-one-server). Admins can make other people admins under "Users".

### Overview

![Paid orders to ship, products that run out, and the revenue of 30 days](images/admin-overview.webp)

What has to be shipped, what runs out, and the revenue of the last 30 days without refunds. When a customer disputes a payment or a refund
failed, a box at the top says so and leads to these orders.

### Orders

![The list of orders with search and filters](images/admin-orders.webp)

Search by number, name or email address, or show only what has to be shipped or needs attention. Open an order to mark it as shipped, with the
carrier and, if there is one, the tracking number, and later as delivered. The customer gets an email when it is shipped.

![The dialog for a refund](images/admin-refund.webp)

Refund the whole amount or a part, more than once if needed, and put the goods back into the stock if they came back. The money goes back the
way it was paid. Refunds that are made in the Stripe Dashboard appear here too.

### Products

![A product with its pictures and its stock](images/admin-product.webp)

- Up to eight pictures, which can be moved and removed. The first one is shown in the lists.
- The stock is changed by adding and taking away, so that an order that arrives in the same moment is not lost.
- A product cannot be deleted, because orders refer to it. Set it to inactive, and customers do not see it any more.
- When two admins edit the same product, the second one is told and nothing is overwritten.

### Users

Make somebody an admin, or block an account. Blocking signs the person out everywhere at once. The last admin cannot be removed.
