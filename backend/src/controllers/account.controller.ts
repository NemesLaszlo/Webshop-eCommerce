import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { toProfileDTO } from '../models/accounts/user.mapper.ts'
import type { Services } from '../services.ts'
import type { ApiRouter } from './apiRouter.ts'

export function addAccountEndpoints(router: ApiRouter, { accounts, sessions, users }: Services): void {
  router.handle(api.account.session, async (_, { user }) => ({ user: user && toProfileDTO({ ...user, _id: user.id }) }))

  router.handle(api.account.register, ({ body }, { ip }) => accounts.register(body, ip))

  router.handle(api.account.readEmailLink, ({ body }, { ip }) => accounts.readEmailLink(body, ip))

  router.handle(api.account.confirmRegistration, async ({ body }, { ip, req, res }) => {
    const user = await accounts.confirmRegistration(body, ip)
    await sessions.signIn(user, req, res)
    return toProfileDTO(user)
  })

  router.handle(api.account.login, async ({ body }, { ip, req, res }) => {
    const user = await accounts.login(body, ip)
    await sessions.signIn(user, req, res)
    return toProfileDTO(user)
  })

  router.handle(api.account.logout, (_, { req, res }) => sessions.signOut(req, res))

  router.handle(api.account.updateProfile, ({ body }, { user, ip }) => accounts.updateProfile(user, body, ip))

  router.handle(api.account.confirmEmail, ({ body }, { ip }) => accounts.confirmEmail(body, ip))

  router.handle(api.account.changePassword, async ({ body }, { user, ip, req, res }) => {
    // Every session ends, so this device gets a new one.
    await sessions.signIn(await accounts.changePassword(user, body, ip), req, res)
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
