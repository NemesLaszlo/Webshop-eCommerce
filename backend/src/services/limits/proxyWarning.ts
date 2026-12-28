import type { Config } from '../../config.ts'
import type { Logger } from '../../log.ts'

/**
 * The server speaks no HTTPS itself, so a shop that is online has something in front of it. When it does not know that, every request has the
 * same address. It is no reason to stop, because what stands in front may not tell the address of the visitor at all.
 */
export function warnAboutMissingProxy({ trustProxy, isOnline }: Pick<Config, 'trustProxy' | 'isOnline'>, log: Logger): void {
  if (!isOnline || trustProxy > 0) return
  log.warn('All visitors look like one to the shop, so one person with wrong passwords can lock the sign-in for everybody: '
    + 'write the number of proxies in TRUST_PROXY that stand in front of the shop.')
}
