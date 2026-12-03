const TOKEN_KEY = 'flux:token'
const LEGACY_TOKEN_KEY = 'money-flow:token'

export function getToken(): string | null {
  const token = localStorage.getItem(TOKEN_KEY)
  if (token) return token
  const legacy = localStorage.getItem(LEGACY_TOKEN_KEY)
  if (legacy) localStorage.setItem(TOKEN_KEY, legacy)
  return legacy
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
  localStorage.removeItem(LEGACY_TOKEN_KEY)
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(LEGACY_TOKEN_KEY)
}
