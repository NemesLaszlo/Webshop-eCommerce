import { z } from 'zod'
import { atMost, dateSchema, idSchema, pageQuery, searchQuery, text } from './common.ts'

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

export const registerDTO = z.object({ name: text(100), email: emailSchema, password: newPasswordSchema }).meta({ id: 'RegisterDTO' })
export type RegisterDTO = z.infer<typeof registerDTO>

export const loginDTO = z.object({ email: emailSchema, password: currentPassword }).meta({ id: 'LoginDTO' })
export type LoginDTO = z.infer<typeof loginDTO>

export const updateProfileDTO = z.object({
  name: text(100),
  email: emailSchema,
  /** Needed when the email address changes, because it is the way back into the account. */
  password: password.optional(),
}).meta({ id: 'UpdateProfileDTO' })
export type UpdateProfileDTO = z.infer<typeof updateProfileDTO>

export const changePasswordDTO = z.object({ currentPassword, newPassword: newPasswordSchema }).meta({ id: 'ChangePasswordDTO' })
export type ChangePasswordDTO = z.infer<typeof changePasswordDTO>

export const requestPasswordResetDTO = z.object({ email: emailSchema }).meta({ id: 'RequestPasswordResetDTO' })
export type RequestPasswordResetDTO = z.infer<typeof requestPasswordResetDTO>

export const resetPasswordDTO = z.object({ token: z.string().min(1).max(200), newPassword: newPasswordSchema }).meta({ id: 'ResetPasswordDTO' })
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
