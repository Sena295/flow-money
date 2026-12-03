import { useCallback, useEffect, useState } from 'react'
import { ApiError, authApi, UNAUTHORIZED_EVENT } from '@/lib/api'
import { clearToken, getToken, setToken } from '@/lib/auth'

interface AuthState {
  isAuthenticated: boolean
  loading: boolean
  error: string | null
  notice: string | null
  /** O servidor pediu o CAPTCHA (depois de várias senhas erradas). */
  captchaRequired?: boolean
}

export interface UseAuth extends AuthState {
  login: (email: string, password: string, captchaToken?: string) => Promise<void>
  requestPasswordReset: (email: string) => Promise<boolean>
  resetPassword: (email: string, code: string, newPassword: string) => Promise<boolean>
  logout: () => void
}

export function useAuth(): UseAuth {
  const [state, setState] = useState<AuthState>({
    isAuthenticated: Boolean(getToken()),
    loading: false,
    error: null,
    notice: null,
  })

  useEffect(() => {
    function handleUnauthorized() {
      setState({ isAuthenticated: false, loading: false, error: null, notice: null })
    }
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized)
  }, [])

  const login = useCallback(async (email: string, password: string, captchaToken?: string) => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const { token } = await authApi.login(email, password, captchaToken)
      setToken(token)
      setState({ isAuthenticated: true, loading: false, error: null, notice: null })
    } catch (error) {
      if (error instanceof ApiError && error.detail === 'captcha_required') {
        setState((s) => ({ ...s, isAuthenticated: false, loading: false, captchaRequired: true,
          error: 'Por segurança, confirme que você é uma pessoa e tente de novo.', notice: null }))
        return
      }
      if (error instanceof ApiError && error.message.startsWith('429')) {
        setState((s) => ({ ...s, isAuthenticated: false, loading: false, error: error.detail ?? 'Muitas tentativas. Aguarde alguns minutos.', notice: null }))
        return
      }
      const message = error instanceof Error && error.message.startsWith('401')
        ? 'Email ou senha inválidos.'
        : 'Não foi possível concluir o login. Verifique a conexão com o Flux e tente novamente.'
      setState({ isAuthenticated: false, loading: false, error: message, notice: null })
    }
  }, [])

  const requestPasswordReset = useCallback(async (email: string) => {
    setState((s) => ({ ...s, loading: true, error: null, notice: null }))
    try {
      const { message } = await authApi.requestPasswordReset(email)
      setState((s) => ({ ...s, loading: false, notice: message }))
      return true
    } catch {
      setState((s) => ({ ...s, loading: false, error: 'Não foi possível solicitar o código agora.' }))
      return false
    }
  }, [])

  const resetPassword = useCallback(async (email: string, code: string, newPassword: string) => {
    setState((s) => ({ ...s, loading: true, error: null, notice: null }))
    try {
      const { message } = await authApi.resetPassword(email, code, newPassword)
      setState((s) => ({ ...s, loading: false, notice: message }))
      return true
    } catch (error) {
      const message = error instanceof Error && error.message.includes('400')
        ? 'Código inválido ou expirado. Solicite um novo código.'
        : 'Não foi possível atualizar a senha agora.'
      setState((s) => ({ ...s, loading: false, error: message }))
      return false
    }
  }, [])

  const logout = useCallback(() => {
    clearToken()
    setState({ isAuthenticated: false, loading: false, error: null, notice: null })
  }, [])

  return { ...state, login, requestPasswordReset, resetPassword, logout }
}
