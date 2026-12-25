import { pino, type DestinationStream, type Logger } from 'pino'
import type { Config } from './config.ts'

export type { Logger }

const SECRETS = ['password', 'newPassword', 'currentPassword', 'token', 'clientSecret', 'client_secret', 'passwordHash']

/** One JSON object for each line, to standard output. Nothing secret gets into it, even if somebody logs a whole request. */
export function createLog(config: Pick<Config, 'logLevel' | 'isProduction'>, output?: DestinationStream): Logger {
  return pino({
    level: config.logLevel,
    redact: {
      paths: [
        'req.headers.cookie', 'req.headers.authorization', 'req.headers["stripe-signature"]', 'res.headers["set-cookie"]',
        ...SECRETS.flatMap((name) => [name, `*.${name}`, `*.body.${name}`]),
      ],
      censor: '[hidden]',
    },
    ...(config.isProduction || config.logLevel === 'silent' ? {} : { transport: { target: 'pino-pretty', options: { ignore: 'pid,hostname' } } }),
  }, output)
}
