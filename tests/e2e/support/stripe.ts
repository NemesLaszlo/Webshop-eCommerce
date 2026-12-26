import type { BrowserContext } from '@playwright/test'
import { StripeStandIn } from './app.ts'
import { CONTROL_URL, SHOP_URL } from './settings.ts'

/**
 * A stand-in for Stripe.js. It has only what `PaymentForm` uses, and one plain field for the number of the card.
 *
 * What it does not prove: that the real Stripe.js accepts these calls and options, that its form can be seen and used in the colors
 * of the shop, that its frames get along with the security policy, or that a real bank approves. For that, pay once with the test
 * keys and Stripe's test cards before a new version goes out: docs/payments.md
 */
export const CARDS = {
  good: '4242 4242 4242 4242',
  declined: '4000 0000 0000 0002',
  /** Leads to a page of the bank and back. */
  redirect: '4000 0025 0000 3155',
  /** The connection breaks: before Stripe hears of it, or when the answer is on its way. */
  unheard: '4000 0000 0000 1111',
  unanswered: '4000 0000 0000 2222',
  /** Stripe.js itself breaks. */
  broken: '4000 0000 0000 3333',
  /** The browser is told that it worked, but Stripe knows nothing of it. A manipulated page could do the same. */
  lying: '4000 0000 0000 9999',
}

export interface Payment {
  id: string
  status: string
  amount: number
  refunds: { amount: number; status: string }[]
}

/** The payment as the stand-in for Stripe has it. */
export const readPayment = async (id: string): Promise<Payment> => (await (await fetch(`${CONTROL_URL}/payments/${id}`)).json()) as Payment

export type PaymentStatus = 'succeeded' | 'processing' | 'requires_payment_method'

async function change(id: string, values: object): Promise<void> {
  const response = await fetch(`${CONTROL_URL}/payments/${id}`, { method: 'POST', body: JSON.stringify(values) })
  if (!response.ok) throw new Error(await response.text())
}
export const setPayment = (id: string, status: PaymentStatus, error?: string) => change(id, { status, error })
/** What became of the refunds of a payment, also of those that follow. One that failed stays so, as at Stripe, but not with `isAlsoFailed`. */
export const setRefunds = (id: string, refundStatus: 'pending' | 'succeeded' | 'failed', isAlsoFailed = false) => change(id, { refundStatus, isAlsoFailed })

/** A customer disputes a payment, or their bank decides. Without `details`, it is about the whole payment. The shop does not know it yet. */
export async function setDispute(id: string, paymentId: string, status: string, details?: { amount?: number; currency?: string }): Promise<void> {
  const response = await fetch(`${CONTROL_URL}/disputes`, { method: 'POST', body: JSON.stringify({ id, paymentId, status, details }) })
  if (!response.ok) throw new Error(await response.text())
}

/** Stripe tells the shop that something happened. */
export async function tellShop(type: string, object: object): Promise<void> {
  const status = await new StripeStandIn().sendEvent(SHOP_URL, type, object)
  if (status !== 200) throw new Error(`The shop answered ${status} to ${type}`)
}

/** The same, and the shop hears of it. It reads the dispute from Stripe, so the event alone is not enough. */
export async function reportDispute(...dispute: Parameters<typeof setDispute>): Promise<void> {
  await setDispute(...dispute)
  await tellShop('charge.dispute.updated', { id: dispute[0] })
}

/** Answers for every address of Stripe that a browser asks. */
export async function routeStripe(context: BrowserContext): Promise<void> {
  await context.route('https://js.stripe.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: `(${stripeInBrowser.toString()})()` }))

  await context.route('https://api.stripe.com/v1/payment_intents/*/confirm', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/')[3] ?? ''
    const input = new URLSearchParams(route.request().postData() ?? '')
    const answer = (status: number, body: object) => route.fulfill({ status, json: body, headers: { 'access-control-allow-origin': '*' } })
    switch (input.get('card')) {
      case CARDS.good.replaceAll(' ', ''):
        await setPayment(id, 'succeeded')
        return answer(200, { id, status: 'succeeded' })
      case CARDS.unheard.replaceAll(' ', ''):
        return route.abort()
      case CARDS.unanswered.replaceAll(' ', ''):
        await setPayment(id, 'succeeded')
        return route.abort()
      case CARDS.lying.replaceAll(' ', ''):
        return answer(200, { id, status: 'succeeded' })
      case CARDS.redirect.replaceAll(' ', ''): {
        const bank = new URL(`https://hooks.stripe.com/redirect/${id}`)
        bank.searchParams.set('return_url', input.get('return_url') ?? '')
        return answer(200, { id, status: 'requires_action', next_action: { redirect_to_url: { url: bank.href } } })
      }
      case CARDS.declined.replaceAll(' ', ''):
        await setPayment(id, 'requires_payment_method', 'Your card was declined.')
        return answer(402, { error: { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' } })
      default:
        return answer(400, { error: { type: 'validation_error', code: 'incomplete_number', message: 'Your card number is incomplete.' } })
    }
  })

  // The bank, on another website. So the way back is one between two sites, like the real one.
  await context.route('https://hooks.stripe.com/redirect/**', async (route) => {
    const url = new URL(route.request().url())
    const id = url.pathname.split('/')[2] ?? ''
    const result = url.searchParams.get('result')
    if (!result) {
      const link = (name: string) => `<a href="${url.pathname}?${new URLSearchParams([...url.searchParams, ['result', name]]).toString().replaceAll('&', '&amp;')}">${name}</a>`
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="en"><title>Bank</title><h1>Your bank</h1>${link('Approve')} ${link('Refuse')}` })
    }
    if (result === 'Approve') await setPayment(id, 'succeeded')
    else await setPayment(id, 'requires_payment_method', 'Your bank refused the payment.')
    const back = new URL(url.searchParams.get('return_url') ?? '')
    back.searchParams.set('payment_intent', id)
    back.searchParams.set('payment_intent_client_secret', `${id}_secret`)
    back.searchParams.set('redirect_status', result === 'Approve' ? 'succeeded' : 'failed')
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Bank</title><script>location.replace(${JSON.stringify(back.href)})</script>` })
  })
}

/** Runs in the page, so it cannot use anything from outside of it. */
function stripeInBrowser(): void {
  const script = document.currentScript as HTMLScriptElement

  const createElement = () => {
    const field = document.createElement('input')
    field.inputMode = 'numeric'
    field.autocomplete = 'cc-number'
    const label = document.createElement('label')
    label.append('Card number ', field)
    return {
      number: () => field.value.replaceAll(' ', ''),
      mount: (place: HTMLElement) => place.replaceChildren(label),
      destroy: () => label.remove(),
      update: () => undefined,
      on: (event: string, handler: () => void) => {
        // A test can hold the form back, as a slow connection does.
        const tell = () => { if ('holdStripe' in document.documentElement.dataset) setTimeout(tell, 20); else handler() }
        if (event === 'ready') setTimeout(tell)
      },
      off: () => undefined,
    }
  }

  const createElements = ({ clientSecret }: { clientSecret: string }) => {
    let element: ReturnType<typeof createElement> | null = null
    return {
      clientSecret,
      create: (type: string) => {
        if (type !== 'payment') throw new Error(`The stand-in has no element "${type}"`)
        return (element = createElement())
      },
      getElement: () => element,
      update: () => undefined,
    }
  }

  const confirmPayment = async ({ elements, confirmParams, redirect }: {
    elements: ReturnType<typeof createElements>
    confirmParams: { return_url: string }
    redirect: string
  }) => {
    if (redirect !== 'if_required') throw new Error('The stand-in only knows redirect: if_required')
    if (elements.getElement()?.number() === '4000000000003333') throw new Error('Stripe.js broke')
    const id = elements.clientSecret.split('_secret_')[0]
    const response = await fetch(`https://api.stripe.com/v1/payment_intents/${id}/confirm`, {
      method: 'POST', body: new URLSearchParams({ card: elements.getElement()?.number() ?? '', return_url: confirmParams.return_url }),
    }).catch(() => null)
    if (!response) return { error: { type: 'api_connection_error', message: 'Stripe cannot be reached.' } }
    const answer = (await response.json()) as { error?: object; next_action?: { redirect_to_url: { url: string } } }
    if (!answer.next_action) return answer.error ? { error: answer.error } : { paymentIntent: answer }
    window.location.assign(answer.next_action.redirect_to_url.url)
    // Like the real one, it never answers when it leads away.
    return new Promise(() => undefined)
  }

  const missing = () => { throw new Error('The stand-in for Stripe.js does not have this') }
  Object.assign(window, {
    Stripe: Object.assign(
      () => ({ elements: createElements, confirmPayment, createToken: missing, createPaymentMethod: missing, confirmCardPayment: missing }),
      // The package compares it with the version in the address that it asked for.
      { version: new URL(script.src).pathname.split('/')[1] },
    ),
  })
}
