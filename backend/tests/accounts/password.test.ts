import { scrypt } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { hashPassword, verifyForUnknownUser, verifyPassword } from '../../src/services/accounts/password.ts'

vi.mock('node:crypto', { spy: true })

it('takes the same work for an unknown user as for a wrong password, from the first time on', async () => {
  expect(await verifyForUnknownUser('a long enough password')).toBe(false)
  expect(scrypt).toHaveBeenCalledTimes(1)
  const hash = await hashPassword('a long enough password')
  vi.mocked(scrypt).mockClear()
  expect(await verifyPassword('not the password', hash)).toBe(false)
  expect(scrypt).toHaveBeenCalledTimes(1)
})

it('takes two at a time, lets twenty wait and refuses the others at once', async () => {
  const running: (() => void)[] = []
  vi.mocked(scrypt).mockClear()
  vi.mocked(scrypt).mockImplementation(((_password: string, _salt: Buffer, length: number, _options: object, done: (error: null, key: Buffer) => void) => {
    running.push(() => done(null, Buffer.alloc(length)))
  }) as typeof scrypt)
  const work = Array.from({ length: 22 }, () => hashPassword('a long enough password'))
  await expect(hashPassword('one too many')).rejects.toMatchObject({ code: 'generic.too_many_requests' })
  await expect(verifyForUnknownUser('one too many')).rejects.toMatchObject({ code: 'generic.too_many_requests' })

  for (let done = 0; done < 22; done++) {
    expect(scrypt).toHaveBeenCalledTimes(Math.min(done + 2, 22))
    running[done]?.()
    await work[done]
  }
  // All places are free again.
  vi.mocked(scrypt).mockReset()
  expect(await verifyPassword('right password', await hashPassword('right password'))).toBe(true)
})
