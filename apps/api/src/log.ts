import { pino, type Logger } from 'pino'
import type { Config } from './config.ts'

export type { Logger }

/** One JSON object for each line, to standard output. Nothing secret gets into it, even if somebody logs a whole request. */
export function createLog(config: Pick<Config, 'logLevel' | 'isProduction'>): Logger {
  return pino({
    level: config.logLevel,
    redact: {
      paths: [
        'req.headers.cookie', 'req.headers.authorization', 'req.headers["stripe-signature"]', 'res.headers["set-cookie"]',
        '*.password', '*.newPassword', '*.currentPassword', '*.token', '*.clientSecret', '*.client_secret', '*.passwordHash',
      ],
      censor: '[hidden]',
    },
    ...(config.isProduction || config.logLevel === 'silent' ? {} : { transport: { target: 'pino-pretty', options: { ignore: 'pid,hostname' } } }),
  })
}
