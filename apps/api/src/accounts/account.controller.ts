import { api } from '@webshop/contracts'
import { ObjectId } from 'mongodb'
import type { ApiRouter } from '../http/apiRouter.ts'
import type { Services } from '../services.ts'
import { toProfileDTO } from './user.mapper.ts'

export function addAccountEndpoints(router: ApiRouter, { accounts, sessions, users }: Services): void {
  router.handle(api.account.session, async (_, { user }) => ({ user: user && toProfileDTO({ ...user, _id: user.id }) }))

  router.handle(api.account.register, async ({ body }, { ip, req, res }) => {
    const user = await accounts.register(body, ip)
    await sessions.signIn(user._id, req, res)
    return toProfileDTO(user)
  })

  router.handle(api.account.login, async ({ body }, { ip, req, res }) => {
    const user = await accounts.login(body, ip)
    await sessions.signIn(user._id, req, res)
    return toProfileDTO(user)
  })

  router.handle(api.account.logout, (_, { req, res }) => sessions.signOut(req, res))

  router.handle(api.account.updateProfile, ({ body }, { user }) => accounts.updateProfile(user, body))

  router.handle(api.account.changePassword, async ({ body }, { user, req, res }) => {
    await accounts.changePassword(user, body)
    // Every session ended, so this device gets a new one.
    await sessions.signIn(user.id, req, res)
  })

  router.handle(api.account.requestPasswordReset, ({ body }, { ip }) => accounts.requestPasswordReset(body, ip))

  router.handle(api.account.resetPassword, ({ body }, { ip }) => accounts.resetPassword(body, ip))

  router.handle(api.account.delete, async ({ body }, { user, req, res }) => {
    await accounts.delete(user, body)
    await sessions.signOut(req, res)
  })

  router.handle(api.admin.users, ({ query }) => users.query(query))

  router.handle(api.admin.updateUser, ({ params, body }) => users.update(new ObjectId(params.id), body))
}
