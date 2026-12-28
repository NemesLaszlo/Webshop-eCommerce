import { createHash, randomBytes } from 'node:crypto'

/** 256 random bits, for a cookie or a link. */
export const createToken = (): string => randomBytes(32).toString('base64url')

/** What is stored of a token. A fast hash is enough here, because a random token cannot be guessed. */
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('base64url')
