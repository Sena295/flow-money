import type { ReactNode } from 'react'
import { PeriodPicker } from '@/components/PeriodPicker'
import type { Account, DateRange } from '@/lib/types'

interface AnalysisHeaderProps {
  eyebrow: string
  title: string
  subtitle: string
  range: DateRange
  onRange: (range: DateRange) => void
  accounts: Account[]
  accountId: number | undefined
  onAccount: (accountId: number | undefined) => void
  actions?: ReactNode
}

/** Cabeçalho comum das abas de análise: título, período e conta. */
export function AnalysisHeader({
  eyebrow, title, subtitle, range, onRange, accounts, accountId, onAccount, actions,
}: AnalysisHeaderProps) {
  return (
    <header className="mb-6 flex flex-col items-start gap-5 sm:mb-8 xl:flex-row xl:items-end xl:justify-between">
      <div className="flex flex-col gap-1">
        <span className="eyebrow text-brand">{eyebrow}</span>
        <h1 className="font-serif text-3xl font-semibold tracking-tight text-fg sm:text-4xl">{title}</h1>
        <p className="text-sm text-fg-muted">{subtitle}</p>
      </div>
      <div className="flex w-full flex-wrap items-stretch gap-2 xl:w-auto">
        <PeriodPicker range={range} onSearch={() => undefined} onApply={onRange} />
        <select
          aria-label="Conta"
          value={accountId ?? ''}
          onChange={(e) => onAccount(e.target.value ? Number(e.target.value) : undefined)}
          className="rounded-xl border border-edge bg-surface px-3 py-2 text-sm text-fg outline-none [color-scheme:dark]"
        >
          <option value="">Todas as contas</option>
          {accounts.map((account) => (
            <option key={account.accountId} value={account.accountId}>{account.description}</option>
          ))}
        </select>
        {actions}
      </div>
    </header>
  )
}
