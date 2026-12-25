import type { AdminUserDTO, ProfileDTO } from '@webshop/contracts'
import type { UserDocument } from '../database/documents.ts'

export const toProfileDTO = (user: Pick<UserDocument, '_id' | 'name' | 'email' | 'role'>): ProfileDTO => ({
  id: user._id.toHexString(), name: user.name, email: user.email, role: user.role,
})

export const toAdminUserDTO = (user: UserDocument): AdminUserDTO => ({
  ...toProfileDTO(user), isBlocked: user.isBlocked, createdAt: user.createdAt.toISOString(),
})
