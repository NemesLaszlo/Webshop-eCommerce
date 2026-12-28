import { z } from 'zod'
import { atMost, dateSchema, idSchema, pageQuery, searchQuery, text } from '../common.ts'

export const USER_ROLES = ['customer', 'admin'] as const
export type UserRole = (typeof USER_ROLES)[number]

export const emailSchema = z.string().trim().toLowerCase().max(254, atMost(254)).pipe(z.email('This is not a valid email address.'))
/** Length is what counts (NIST SP 800-63B), so there are no rules about digits or symbols. */
export const MIN_PASSWORD_LENGTH = 10
const password = z.string().max(200, atMost(200))
export const newPasswordSchema = password.min(MIN_PASSWORD_LENGTH, `At least ${MIN_PASSWORD_LENGTH} characters.`)
const currentPassword = password.min(1, 'This field is needed.')

export const profileDTO = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  role: z.enum(USER_ROLES),
}).meta({ id: 'ProfileDTO' })
export type ProfileDTO = z.infer<typeof profileDTO>

export const sessionDTO = z.object({
  /** Null for a visitor who is not signed in. */
  user: profileDTO.nullable(),
}).meta({ id: 'SessionDTO' })
export type SessionDTO = z.infer<typeof sessionDTO>

/** Only the address. The name and the password come with the link, so that a stranger cannot choose them for the owner of the address. */
export const registerDTO = z.object({ email: emailSchema }).meta({ id: 'RegisterDTO' })
export type RegisterDTO = z.infer<typeof registerDTO>

/** From a link in an email. */
const token = z.string().min(1).max(200)

export const confirmRegistrationDTO = z.object({ token, name: text(100), password: newPasswordSchema }).meta({ id: 'ConfirmRegistrationDTO' })
export type ConfirmRegistrationDTO = z.infer<typeof confirmRegistrationDTO>

export const readEmailLinkDTO = z.object({ token }).meta({ id: 'ReadEmailLinkDTO' })
export type ReadEmailLinkDTO = z.infer<typeof readEmailLinkDTO>

export const emailLinkDTO = z.object({
  /** The address that the link was sent to. */
  email: z.string(),
  /** True for a new customer, false when an account changes its address. */
  isNew: z.boolean(),
}).meta({ id: 'EmailLinkDTO' })
export type EmailLinkDTO = z.infer<typeof emailLinkDTO>

/** With the password of the account, because a mailbox that was only a typo must not get it. */
export const confirmEmailDTO = z.object({ token, password: currentPassword }).meta({ id: 'ConfirmEmailDTO' })
export type ConfirmEmailDTO = z.infer<typeof confirmEmailDTO>

export const loginDTO = z.object({ email: emailSchema, password: currentPassword }).meta({ id: 'LoginDTO' })
export type LoginDTO = z.infer<typeof loginDTO>

export const updateProfileDTO = z.object({
  name: text(100),
  /** Another one than before only gets a link. The account keeps the old one until somebody opens it. */
  email: emailSchema,
  /** Needed when the email address changes, because it is the way back into the account. */
  password: password.optional(),
}).meta({ id: 'UpdateProfileDTO' })
export type UpdateProfileDTO = z.infer<typeof updateProfileDTO>

export const changePasswordDTO = z.object({ currentPassword, newPassword: newPasswordSchema }).meta({ id: 'ChangePasswordDTO' })
export type ChangePasswordDTO = z.infer<typeof changePasswordDTO>

export const requestPasswordResetDTO = z.object({ email: emailSchema }).meta({ id: 'RequestPasswordResetDTO' })
export type RequestPasswordResetDTO = z.infer<typeof requestPasswordResetDTO>

export const resetPasswordDTO = z.object({ token, newPassword: newPasswordSchema }).meta({ id: 'ResetPasswordDTO' })
export type ResetPasswordDTO = z.infer<typeof resetPasswordDTO>

export const deleteAccountDTO = z.object({ password: currentPassword }).meta({ id: 'DeleteAccountDTO' })
export type DeleteAccountDTO = z.infer<typeof deleteAccountDTO>

export const adminUserDTO = profileDTO.extend({ isBlocked: z.boolean(), createdAt: dateSchema }).meta({ id: 'AdminUserDTO' })
export type AdminUserDTO = z.infer<typeof adminUserDTO>

export const queryUsersDTO = z.object({ ...pageQuery, search: searchQuery })
export type QueryUsersDTO = z.infer<typeof queryUsersDTO>

/** Only what is sent changes, so that two admins who change different things do not undo each other's work. */
export const updateUserDTO = z.object({ role: z.enum(USER_ROLES).optional(), isBlocked: z.boolean().optional() })
  .refine(({ role, isBlocked }) => role !== undefined || isBlocked !== undefined, 'Send the role, or whether the account is blocked.')
  .meta({ id: 'UpdateUserDTO' })
export type UpdateUserDTO = z.infer<typeof updateUserDTO>
