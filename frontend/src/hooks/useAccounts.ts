import { useCallback, useEffect, useState } from 'react'
import { accountsApi } from '@/lib/api'
import type { Account } from '@/lib/types'

export interface AccountsState {
  data: Account[]
  loading: boolean
  error: string | null
}

export function useAccounts(): AccountsState & { reload: () => Promise<void> } {
  const [state, setState] = useState<AccountsState>({
    data: [],
    loading: true,
    error: null,
  })

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const accounts = await accountsApi.getAll()
      setState({ data: accounts, loading: false, error: null })
    } catch (err) {
      setState({
        data: [],
        loading: false,
        error: err instanceof Error ? err.message : 'Erro ao carregar contas',
      })
    }
  }, [])

  useEffect(() => {
    void load()

    // Contas também podem ser criadas pelo Telegram enquanto o dashboard está
    // aberto. Revalida ao voltar para a janela e em um intervalo curto para que
    // a visão "Todas" passe a incluir uma conta nova (como VR) sem exigir
    // logout ou uma atualização manual.
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') void load()
    }
    const refreshOnVisibility = () => {
      if (document.visibilityState === 'visible') void load()
    }
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, 30_000)
    window.addEventListener('focus', refreshOnFocus)
    document.addEventListener('visibilitychange', refreshOnVisibility)

    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', refreshOnFocus)
      document.removeEventListener('visibilitychange', refreshOnVisibility)
    }
  }, [load])

  return { ...state, reload: load }
}
