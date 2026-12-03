import { useState } from 'react'
import { useAccounts } from '@/hooks/useAccounts'
import { useTransactions } from '@/hooks/useTransactions'
import type { DateRange } from '@/lib/types'
import { presetRange } from '@/lib/utils'

/** Estado comum das abas de análise: período (padrão: todo o histórico), conta e lançamentos. */
export function useAnalysis() {
  const [range, setRange] = useState<DateRange>(() => presetRange('all'))
  const [accountId, setAccountId] = useState<number | undefined>(undefined)
  const accounts = useAccounts()
  const transactions = useTransactions(range, accountId)
  return { range, setRange, accountId, setAccountId, accounts: accounts.data, transactions }
}
