import { scrypt } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { hashPassword, verifyForUnknownUser, verifyPassword } from '../src/accounts/password.ts'

vi.mock('node:crypto', { spy: true })

it('takes the same work for an unknown user as for a wrong password, from the first time on', async () => {
  expect(await verifyForUnknownUser('a long enough password')).toBe(false)
  expect(scrypt).toHaveBeenCalledTimes(1)
  const hash = await hashPassword('a long enough password')
  vi.mocked(scrypt).mockClear()
  expect(await verifyPassword('not the password', hash)).toBe(false)
  expect(scrypt).toHaveBeenCalledTimes(1)
})
