import {
  ORDER_POLICY_SLUGS, POLICY_SLUGS, type AdminPolicyDTO, type AdminPolicySummaryDTO, type OrderPoliciesDTO, type OrderPolicySlug, type PolicyDTO, type PolicySlug,
  type PolicySummaryDTO, type PublishPolicyDTO,
} from '@webshop/shared'
import { ObjectId, type ClientSession } from 'mongodb'
import { isDuplicateKey, type Database } from '../../database/database.ts'
import { Errors } from '../../errors.ts'
import { toAdminPolicyDTO, toAdminPolicySummaryDTO, toPolicyDTO, toPolicySummaryDTO, type PolicyHead } from '../../models/policies/policy.mapper.ts'
import type { PolicyVersionDocument } from '../../models/policies/policyVersion.document.ts'

/** An order becomes paid after these texts were read, so nobody waits longer for them. */
const ORDER_TEXTS_TIMEOUT = 3_000
const WITHOUT_TEXT = { slug: 1, version: 1, isDemo: 1, publishedAt: 1, publishedBy: 1, hasText: { $ne: ['$text', ''] } }

/** Orders name versions of these pages, so each version stays for good. */
const isNamedByOrders = (slug: PolicySlug): slug is OrderPolicySlug => ORDER_POLICY_SLUGS.some((named) => named === slug)

/**
 * The pages that the admins of the shop write. Publishing adds a version and changes none, so an order can say with a number what was
 * valid. The current version is the one with the highest number.
 */
export class PolicyService {
  private readonly database: Database
  private readonly isOnline: boolean

  constructor(database: Database, isOnline: boolean) {
    this.database = database
    this.isOnline = isOnline
  }

  /** The pages that customers can read. */
  async list(): Promise<PolicySummaryDTO[]> {
    const pages = await this.findNewestOfAll()
    return pages.flatMap(({ page }) => (this.isReadable(page) ? [toPolicySummaryDTO(page)] : []))
  }

  /** The current version, or the one that an order names. */
  async get(slug: PolicySlug, version?: number): Promise<PolicyDTO> {
    const newest = await this.findNewest(slug)
    const page = version === undefined || version === newest?.version ? newest : await this.findOlder(slug, version)
    if (!this.isReadable(page)) throw Errors.pageNotFound()
    return toPolicyDTO(page, page.version === newest?.version)
  }

  async listForAdmin(): Promise<AdminPolicySummaryDTO[]> {
    return (await this.findNewestOfAll()).map(({ slug, page }) => toAdminPolicySummaryDTO(slug, page))
  }

  async getForAdmin(slug: PolicySlug): Promise<AdminPolicyDTO> {
    return toAdminPolicyDTO(slug, await this.findNewest(slug))
  }

  /** The pages that customers cannot read, for the overview. */
  async listEmpty(): Promise<PolicySlug[]> {
    return (await this.findNewestOfAll()).filter(({ page }) => !this.isReadable(page)).map(({ slug }) => slug)
  }

  /** Makes the text the current version. An empty one takes the page away from customers. */
  async publish(slug: PolicySlug, input: PublishPolicyDTO, publishedBy: string): Promise<AdminPolicyDTO> {
    const newest = await this.findNewest(slug)
    // Before the check of the version: a request that is sent again after its answer was lost must not fail.
    if (input.text === (newest?.text ?? '')) {
      if (newest) await this.removeOlder(newest)
      return toAdminPolicyDTO(slug, newest)
    }
    if (input.baseVersion !== (newest?.version ?? 0)) throw Errors.pageChanged()

    const page: PolicyVersionDocument = {
      _id: new ObjectId(), slug, version: input.baseVersion + 1, text: input.text, isDemo: false, publishedAt: new Date(), publishedBy,
    }
    try {
      await this.database.policyVersions.insertOne(page)
    } catch (error) {
      if (!isDuplicateKey(error)) throw error
      // Another admin was faster with this number. Now their version is the newest one, so the checks above decide.
      return this.publish(slug, input, publishedBy)
    }
    // For Contact and Privacy, a number is free again once its version was removed. When two others have published since the first line, this
    // text took such a number and is not the current one.
    const current = await this.removeOlder(page)
    if (current.version !== page.version) throw Errors.pageChanged()
    return toAdminPolicyDTO(slug, page)
  }

  /** The first version of each page, for a shop without any. */
  async addDemo(texts: Record<PolicySlug, string>): Promise<void> {
    await this.database.policyVersions.insertMany(POLICY_SLUGS.map((slug) => (
      { _id: new ObjectId(), slug, version: 1, text: texts[slug], isDemo: true, publishedAt: new Date(), publishedBy: 'Demo data' }
    )))
  }

  /** What an order that is placed now has to name. Null for a page that customers cannot read. */
  async currentForOrder(session?: ClientSession): Promise<OrderPoliciesDTO> {
    // One after the other, because a transaction cannot do two things at once.
    const terms = await this.findNewestHead('terms', session)
    const returns = await this.findNewestHead('returns', session)
    return { terms: this.isReadable(terms) ? terms.version : null, returns: this.isReadable(returns) ? returns.version : null }
  }

  /** The texts that an order was placed under, for its email. Throws when the database does not answer in time. Empty when it names none, or only the texts of the demo in a shop that is online. */
  async findForOrder(policies: OrderPoliciesDTO | null | undefined): Promise<PolicyVersionDocument[]> {
    const named = ORDER_POLICY_SLUGS.flatMap((slug) => {
      const version = policies?.[slug]
      return version ? [{ slug, version }] : []
    })
    // A signal, because `timeoutMS` has no effect in this version of the driver, and a connection that is lost can stay silent for ever.
    const signal = AbortSignal.timeout(ORDER_TEXTS_TIMEOUT)
    const pages = await Promise.all(named.map((version) => this.database.policyVersions.findOne(version, { signal })))
    return pages.filter((page) => this.isReadable(page))
  }

  private isReadable<T extends PolicyVersionDocument | PolicyHead>(page: T | null): page is T {
    if (!page) return false
    const hasText = 'text' in page ? page.text !== '' : page.hasText
    // The text of the demo is nobody's contract. A database that was filled on somebody's computer can go online later.
    return hasText && !(page.isDemo && this.isOnline)
  }

  private findNewest(slug: PolicySlug): Promise<PolicyVersionDocument | null> {
    return this.database.policyVersions.findOne({ slug }, { sort: { version: -1 } })
  }

  /** For everything that every visitor or every order asks for. */
  private findNewestHead(slug: PolicySlug, session?: ClientSession): Promise<PolicyHead | null> {
    return this.database.policyVersions.findOne<PolicyHead>({ slug }, { sort: { version: -1 }, projection: WITHOUT_TEXT, ...(session && { session }) })
  }

  private findNewestOfAll(): Promise<{ slug: PolicySlug; page: PolicyHead | null }[]> {
    return Promise.all(POLICY_SLUGS.map(async (slug) => ({ slug, page: await this.findNewestHead(slug) })))
  }

  private async findOlder(slug: PolicySlug, version: number): Promise<PolicyVersionDocument | null> {
    // Of the other pages one can still be there, when the server stopped before it was removed.
    return isNamedByOrders(slug) ? this.database.policyVersions.findOne({ slug, version }) : null
  }

  /** An address or a phone number that is no longer right should not stay, and no order names these versions. Returns the one that is current now. */
  private async removeOlder(page: PolicyVersionDocument): Promise<PolicyVersionDocument> {
    const { slug } = page
    if (isNamedByOrders(slug)) return page
    const newest = (await this.findNewest(slug)) ?? page
    await this.database.policyVersions.deleteMany({ slug, version: { $lt: newest.version } })
    return newest
  }
}
