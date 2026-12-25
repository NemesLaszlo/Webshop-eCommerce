import { expectTypeOf, it } from 'vitest'
import type { api, RequestOf } from '../src/index.ts'

/** TypeScript checks this file, not Vitest. */
it('asks for an object, also when an endpoint takes nothing', () => {
  expectTypeOf<RequestOf<typeof api.account.session>>().toEqualTypeOf<object>()
  expectTypeOf<{ body: { email: string } }>().toExtend<RequestOf<typeof api.account.requestPasswordReset>>()
})
