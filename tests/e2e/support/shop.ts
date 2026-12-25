import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext } from '@playwright/test'
import { api, toSlug, type AddressDTO, type AdminProductDTO, type CartItemDTO, type CreateProductDTO, type Endpoint, type OrderDTO, type RequestOf, type ResponseOf } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { createLog, createServices, Database, readConfig, type OrderDocument, type Services } from './app.ts'
import { CONTROL_URL, shopSettings } from './settings.ts'
import { setPayment } from './stripe.ts'

export const PASSWORD = 'a long enough password'
export const ADDRESS: AddressDTO = { name: 'Anna Kiss', line1: 'Fő utca 1.', line2: '', postalCode: '1011', city: 'Budapest', state: '', country: 'HU' }

/** Something that no other test has, for names and searches. */
export const unique = () => randomUUID().slice(0, 8)

/** Behind the pages: prepares what a test needs, and looks at what is really stored. */
export class Shop {
  private readonly database: Database
  private readonly services: Services

  private constructor(database: Database, services: Services) {
    this.database = database
    this.services = services
  }

  static async open(): Promise<Shop> {
    const { uri } = (await (await fetch(`${CONTROL_URL}/database`)).json()) as { uri: string }
    // Payments go through the pages and their server, so this one needs no Stripe.
    const config = readConfig(shopSettings(uri, 'http://127.0.0.1:1', 'whsec_unused'))
    const database = await Database.connect(config.mongoUri)
    return new Shop(database, createServices(database, config, createLog(config)))
  }

  async close(): Promise<void> {
    this.services.mails.close()
    await this.database.close()
  }

  product(values: Partial<CreateProductDTO> = {}): Promise<AdminProductDTO> {
    const name = values.name ?? `Teapot ${unique()}`
    return this.services.products.create({
      name, slug: toSlug(name), brand: 'Brand', category: 'Things', description: '', price: 2_500, imageIds: [], isActive: true, stock: 10, ...values,
    })
  }

  async stockOf(productId: string): Promise<number> {
    return (await this.services.products.get(new ObjectId(productId))).stock
  }

  async setStock(productId: string, stock: number): Promise<void> {
    await this.database.products.updateOne({ _id: new ObjectId(productId) }, { $set: { stock } })
  }

  async setPrice(productId: string, price: number): Promise<void> {
    await this.database.products.updateOne({ _id: new ObjectId(productId) }, { $set: { price } })
  }

  /** Of an order that is not paid yet. */
  async setTotal(orderId: string, total: number): Promise<void> {
    await this.database.orders.updateOne({ _id: new ObjectId(orderId) }, { $set: { 'totals.total': total } })
  }

  async makeAdmin(email: string): Promise<void> {
    await this.database.users.updateOne({ email }, { $set: { role: 'admin' } })
  }

  /** The last order of a customer. */
  async orderOf(email: string): Promise<OrderDocument> {
    const order = await this.database.orders.findOne({ 'customer.email': email }, { sort: { createdAt: -1 } })
    if (!order) throw new Error(`${email} has no order`)
    return order
  }

  /** The text of an email that waits to be sent. */
  async mailTo(email: string, subject: string | RegExp): Promise<string> {
    let text = ''
    await expect.poll(async () => {
      const mails = await this.database.mails.find({ to: email }).toArray()
      text = mails.find((mail) => (typeof subject === 'string' ? mail.subject.startsWith(subject) : subject.test(mail.subject)))?.text ?? ''
      return text
    }, `an email "${subject}" to ${email}`).not.toBe('')
    return text
  }
}

/** Calls the API with the cookies of a page. */
export async function call<E extends Endpoint>(request: APIRequestContext, endpoint: E, input: RequestOf<E>): Promise<ResponseOf<E>> {
  const { params = {}, body } = input as { params?: Record<string, string>; body?: object }
  const response = await request.fetch(endpoint.path.replace(/:(\w+)/g, (_, name: string) => params[name] ?? ''), { method: endpoint.method, ...(body && { data: body }) })
  if (!response.ok()) throw new Error(`${endpoint.path}: ${await response.text()}`)
  return (response.status() === 204 ? undefined : await response.json()) as ResponseOf<E>
}

export async function placeOrder(request: APIRequestContext, items: CartItemDTO[]): Promise<OrderDTO> {
  const { totals } = await call(request, api.orders.quote, { body: { items } })
  return call(request, api.orders.create, { body: { checkoutId: randomUUID(), items, shippingAddress: ADDRESS, expectedTotal: totals.total } })
}

export async function placePaidOrder(request: APIRequestContext, items: CartItemDTO[]): Promise<OrderDTO> {
  const { id } = await placeOrder(request, items)
  const { clientSecret } = await call(request, api.orders.startPayment, { params: { id } })
  await setPayment(clientSecret.split('_secret_')[0] ?? '', 'succeeded')
  return call(request, api.orders.refreshPayment, { params: { id } })
}
