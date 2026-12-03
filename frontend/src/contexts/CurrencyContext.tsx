import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { formatCurrency, type Currency } from '@/lib/utils'
import { setValuesHidden } from '@/lib/chartUi'

interface CurrencyContextValue {
  currency: Currency
  setCurrency: (c: Currency) => void
  /** Formata um valor na moeda atualmente selecionada. */
  format: (value: number | string) => string
  valuesVisible: boolean
  toggleValuesVisible: () => void
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null)

const STORAGE_KEY = 'flux:currency'
const LEGACY_STORAGE_KEY = 'money-flow:currency'

function initialCurrency(): Currency {
  const stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY)
  return stored === 'EUR' || stored === 'USD' ? stored : 'BRL'
}

/** Moeda de exibição global do dashboard (persistida em localStorage). */
const VISIBILITY_KEY = 'flux:values-visible'
const LEGACY_VISIBILITY_KEY = 'money-flow:values-visible'

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [currency, setCurrencyState] = useState<Currency>(initialCurrency)
  // Privacidade: os valores SEMPRE começam ocultos ao abrir o app e voltam a ocultar quando ele vai para segundo plano.
  const [valuesVisible, setValuesVisible] = useState<boolean>(false)
  setValuesHidden(!valuesVisible)
  useEffect(() => {
    try { localStorage.removeItem(VISIBILITY_KEY); localStorage.removeItem(LEGACY_VISIBILITY_KEY) } catch { /* sem armazenamento */ }
    const hideAgain = () => { if (document.visibilityState === 'hidden') setValuesVisible(false) }
    document.addEventListener('visibilitychange', hideAgain)
    return () => document.removeEventListener('visibilitychange', hideAgain)
  }, [])

  const setCurrency = useCallback((c: Currency) => {
    setCurrencyState(c)
    localStorage.setItem(STORAGE_KEY, c)
  }, [])

  const toggleValuesVisible = useCallback(() => {
    setValuesVisible((prev) => !prev)
  }, [])

  const value = useMemo<CurrencyContextValue>(
    () => ({
      currency,
      setCurrency,
      format: (v) => (valuesVisible ? formatCurrency(v, currency) : '••••••'),
      valuesVisible,
      toggleValuesVisible,
    }),
    [currency, setCurrency, valuesVisible, toggleValuesVisible],
  )

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>
}

export function useCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext)
  if (!ctx) throw new Error('useCurrency precisa estar dentro de <CurrencyProvider>')
  return ctx
}
