import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, KeyRound, LogIn, Send } from 'lucide-react'
import type { UseAuth } from '@/hooks/useAuth'
import { Turnstile } from '@/components/Turnstile'
import { authApi } from '@/lib/api'

interface LoginProps {
  auth: UseAuth
}

type LoginMode = 'login' | 'forgot' | 'reset'

export function Login({ auth }: LoginProps) {
  const [mode, setMode] = useState<LoginMode>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [siteKey, setSiteKey] = useState('')
  const [captchaToken, setCaptchaToken] = useState<string | undefined>()
  const [captchaRound, setCaptchaRound] = useState(0)
  const onToken = useCallback((t: string) => setCaptchaToken(t), [])

  useEffect(() => {
    authApi.config().then((c) => setSiteKey(c.captcha ? c.siteKey : '')).catch(() => undefined)
  }, [])

  function goTo(nextMode: LoginMode) {
    setFormError(null)
    setMode(nextMode)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    if (mode === 'login') {
      await auth.login(email, password, captchaToken)
      // Cada token vale uma tentativa: pede um novo para a próxima.
      setCaptchaToken(undefined)
      setCaptchaRound((n) => n + 1)
      return
    }
    if (mode === 'forgot') {
      const requested = await auth.requestPasswordReset(email)
      if (requested) setMode('reset')
      return
    }
    if (newPassword.length < 8) {
      setFormError('Use uma senha com pelo menos 8 caracteres.')
      return
    }
    if (newPassword !== confirmPassword) {
      setFormError('As senhas não conferem.')
      return
    }
    const updated = await auth.resetPassword(email, code, newPassword)
    if (updated) {
      setPassword('')
      setCode('')
      setNewPassword('')
      setConfirmPassword('')
      setMode('login')
    }
  }

  const isLogin = mode === 'login'
  const isForgot = mode === 'forgot'

  return (
    <main className="flex flex-1 items-center justify-center px-8 py-8">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <div className="flex size-12 items-center justify-center rounded-xl bg-brand-soft">
            <img src="/sena-identity.jpg" alt="Sena" className="size-9 rounded-lg object-cover" />
          </div>
          <span className="eyebrow text-brand">Flux</span>
          <h1 className="font-serif text-4xl font-semibold tracking-tight text-fg">
            {isLogin ? 'Entrar' : isForgot ? 'Recuperar acesso' : 'Criar nova senha'}
          </h1>
          <p className="text-sm text-fg-muted">
            {isLogin && 'Acesse suas contas e transações.'}
            {isForgot && 'Enviaremos um código para o Telegram vinculado à sua conta.'}
            {!isLogin && !isForgot && 'Informe o código recebido e escolha uma senha nova.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4 rounded-2xl border border-edge bg-surface p-6">
          {(auth.error || formError) && (
            <div className="rounded-xl border border-negative/40 bg-negative/10 px-4 py-3 text-sm text-negative">
              {formError || auth.error}
            </div>
          )}
          {auth.notice && (
            <div className="rounded-xl border border-brand/40 bg-brand/10 px-4 py-3 text-sm text-fg">
              {auth.notice}
            </div>
          )}

          <label className="flex flex-col gap-2">
            <span className="text-sm font-medium text-fg-muted">Email</span>
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)}
              className="rounded-xl border border-edge bg-surface-raised px-3 py-2 text-sm text-fg outline-none focus:border-brand" placeholder="voce@email.com" />
          </label>

          {isLogin && auth.captchaRequired && siteKey && (
            <Turnstile siteKey={siteKey} onToken={onToken} resetKey={captchaRound} />
          )}

          {isLogin && (
            <label className="flex flex-col gap-2">
              <span className="text-sm font-medium text-fg-muted">Senha</span>
              <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
                className="rounded-xl border border-edge bg-surface-raised px-3 py-2 text-sm text-fg outline-none focus:border-brand" placeholder="Sua senha" />
            </label>
          )}

          {mode === 'reset' && (
            <>
              <label className="flex flex-col gap-2">
                <span className="text-sm font-medium text-fg-muted">Código do Telegram</span>
                <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  className="rounded-xl border border-edge bg-surface-raised px-3 py-2 text-sm text-fg outline-none focus:border-brand" placeholder="000000" />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-sm font-medium text-fg-muted">Nova senha</span>
                <input type="password" minLength={8} required autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                  className="rounded-xl border border-edge bg-surface-raised px-3 py-2 text-sm text-fg outline-none focus:border-brand" placeholder="Pelo menos 8 caracteres" />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-sm font-medium text-fg-muted">Repita a nova senha</span>
                <input type="password" minLength={8} required autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
                  className="rounded-xl border border-edge bg-surface-raised px-3 py-2 text-sm text-fg outline-none focus:border-brand" placeholder="Repita a senha" />
              </label>
            </>
          )}

          <button type="submit" disabled={auth.loading} className="mt-2 flex items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50">
            {isLogin ? <LogIn className="size-4" strokeWidth={2} /> : isForgot ? <Send className="size-4" strokeWidth={2} /> : <KeyRound className="size-4" strokeWidth={2} />}
            {auth.loading ? 'Aguarde…' : isLogin ? 'Entrar' : isForgot ? 'Enviar código' : 'Atualizar senha'}
          </button>

          {isLogin && (
            <button type="button" onClick={() => goTo('forgot')} className="text-sm text-fg-muted underline-offset-4 hover:text-fg hover:underline">
              Esqueceu a senha?
            </button>
          )}
          {!isLogin && (
            <button type="button" onClick={() => goTo('login')} className="flex items-center justify-center gap-2 text-sm text-fg-muted hover:text-fg">
              <ArrowLeft className="size-4" /> Voltar para entrar
            </button>
          )}
        </form>
      </div>
    </main>
  )
}
