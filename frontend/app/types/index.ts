export interface AuthUser {
  id: number
  name: string
  email: string
  is_admin: boolean
  role?: string
  permissions?: string[]
}

export interface LoginResponse {
  token: string
  user: AuthUser
}

export interface MeResponse {
  user: AuthUser
}

export interface PortalSettings {
  portal_url: string
  portal_username: string
  portal_password_set: boolean
  ecom_url: string
  ecom_username: string
  ecom_password_set: boolean
  lfs_username: string
  lfs_password_set: boolean
  updated_at?: string | null
}
