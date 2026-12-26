import type { PolicySlug } from '@webshop/shared'

/**
 * What the demo shows on the pages that an admin has to write. None of it is a legal text or a template for one, and each page says so.
 * While the shop is online, customers cannot see them.
 */
export const DEMO_PAGES: Record<PolicySlug, string> = {
  contact: `**This shop is a demo and sells nothing.** The address is made up. Replace this text with your own details before you open the shop.

# Write to us

Demo Shop
Fő utca 1.
1011 Budapest
Hungary

help@example.com`,

  terms: `**This shop is a demo and sells nothing. This is not a contract.** Replace this text with your own terms before you open the shop.

# What belongs here

The rules for an order in your shop. Ask somebody who knows the law of your country what they have to say.

# How a text can look

## A smaller heading

- a line of a list
- another one, with a word in **bold**

A web address becomes a link: https://example.com/terms`,

  returns: `**This shop is a demo and sells nothing, so nothing can be sent back.** Replace this text with your own rules before you open the shop.

# What belongs here

- how a customer tells you that they want to return something
- where the parcel goes, and who pays for it
- when the money comes back

Ask somebody who knows the law of your country which rights your customers have.`,

  privacy: `**This shop is a demo. This is not a privacy policy.** Replace this text with your own before you open the shop.

# What belongs here

- which personal data your shop stores, and why
- who else gets it, such as the payment service and the parcel service
- how long you keep it, and whom to ask about it

Ask somebody who knows the law of your country what has to be in it.`,
}
