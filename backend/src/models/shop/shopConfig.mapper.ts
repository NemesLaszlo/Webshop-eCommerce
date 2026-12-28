import type { ShopConfigDTO } from '@webshop/shared'
import type { Config } from '../../config.ts'

/** What everybody may know about the settings. */
export function toShopConfigDTO({ shop, pictures, accounts, limits, stripe }: Config): ShopConfigDTO {
  const { name, currency, countries, shippingFee, freeShippingFrom, taxPercent, keepOrderDataYears, reservationMinutes, lowStock } = shop
  return {
    name, currency, countries, shippingFee, freeShippingFrom, taxPercent, keepOrderDataYears, reservationMinutes, lowStock,
    // Rounded so that nobody is promised too much: a link lasts at least that long, and after the time of the limit there is a new email.
    resetLinkMinutes: Math.floor(accounts.resetLinkLifetime / 60_000),
    emailLinkMinutes: Math.floor(accounts.emailLinkLifetime / 60_000),
    mailboxLimit: { count: limits.emailLinkMailbox.limit, minutes: Math.ceil(limits.emailLinkMailbox.window / 60_000) },
    pictureMaxMb: pictures.maxMb,
    pictureMaxMegapixels: pictures.maxMegapixels,
    picturesPerProduct: pictures.perProduct,
    stripePublishableKey: stripe.publishableKey,
  }
}
