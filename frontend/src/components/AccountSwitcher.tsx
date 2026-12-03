import { useMemo } from 'react'
import { Wallet } from 'lucide-react'
import type { Account } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useCountUp } from '@/hooks/useCountUp'
import { useCurrency } from '@/contexts/CurrencyContext'
import { CurrencySelector } from './CurrencySelector'
import { categoryColor } from '@/lib/chartColors'
import { isBenefitAccount, accountAmount } from '@/lib/accounts'

interface AccountSwitcherProps {
  accounts: Account[]
  /** null = "Todas as contas" (agregado). */
  selectedId: number | null
  onSelect: (id: number | null) => void
  loading?: boolean
}

export function AccountSwitcher({
  accounts,
  selectedId,
  onSelect,
  loading = false,
}: AccountSwitcherProps) {
  const total = useMemo(
    // VR/VA é uma carteira de benefício e não entra no saldo financeiro geral.
    () => accounts
      .filter((account) => !isBenefitAccount(account))
      .reduce((acc, account) => acc + accountAmount(account.amount), 0),
    [accounts],
  )

  const selected =
    selectedId == null
      ? { description: 'Todas as contas', amount: total }
      : (accounts.find((a) => a.accountId === selectedId) ?? {
          description: 'Conta',
          amount: 0,
        })

  const { format } = useCurrency()
  const animatedAmount = useCountUp(accountAmount(selected.amount))

  return (
    <section className="flex h-full flex-col gap-4">
      {/* Card hero com deck empilhado atrás */}
      <div className="relative flex-1">
        {/* Cluster de ícones (fora do overflow-hidden pra o dropdown não cortar) */}
        <div className="absolute right-6 top-6 z-20 flex flex-col items-center gap-1">
          <span className="flex size-8 items-center justify-center text-brand">
            <Wallet className="size-5" strokeWidth={1.8} />
          </span>
          <CurrencySelector />
        </div>

        {/* Cards decorativos empilhados */}
        <div
          aria-hidden
          className="absolute -right-3 top-2 h-full w-full rounded-2xl border border-edge bg-surface-raised opacity-40"
        />
        <div
          aria-hidden
          className="absolute -right-1.5 top-1 h-full w-full rounded-2xl border border-edge bg-surface-raised opacity-70"
        />

        <div
          key={selectedId ?? 'all'}
          className="relative flex h-full min-h-[190px] flex-col gap-5 overflow-hidden rounded-2xl border border-edge p-5 sm:p-6 animate-[fadeInUp_400ms_ease]"
          style={{
            background:
              'linear-gradient(135deg, var(--color-brand-soft) 0%, var(--color-surface-raised) 55%, var(--color-surface) 100%)',
          }}
        >
          {loading ? (
            <>
              <div className="h-4 w-24 animate-pulse rounded bg-surface-raised" />
              <div className="h-9 w-40 animate-pulse rounded bg-surface-raised" />
              <div className="h-4 w-48 animate-pulse rounded bg-surface-raised" />
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="eyebrow text-brand">Saldo acumulado</span>
              </div>
              <span
                className={cn(
                  'font-rounded text-4xl font-bold tabular-nums tracking-tight',
                  accountAmount(selected.amount) < 0 ? 'text-negative' : 'text-fg',
                )}
              >
                {format(animatedAmount)}
              </span>
              <Composition accounts={accounts} selectedId={selectedId} total={total} format={format} />
            </>
          )}
        </div>
      </div>

      {/* Pills de seleção — clicar troca a conta e atualiza o dashboard */}
      <div className="flex flex-wrap gap-2">
        <AccountPill
          label="Todas"
          active={selectedId == null}
          onClick={() => onSelect(null)}
          title="Todas as contas financeiras (VR/VA separado)"
        />
        {accounts.map((account) => (
          <AccountPill
            key={account.accountId}
            label={account.description}
            active={selectedId === account.accountId}
            onClick={() => onSelect(account.accountId)}
            title={account.description}
          />
        ))}
      </div>
    </section>
  )
}

function AccountPill({
  label,
  active,
  onClick,
  title,
}: {
  label: string
  active: boolean
  onClick: () => void
  title?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        'rounded-full border px-4 py-1.5 text-sm transition-colors duration-200',
        active
          ? 'border-brand bg-brand-soft text-brand'
          : 'border-edge bg-surface text-fg-muted hover:text-fg',
      )}
    >
      {label}
    </button>
  )
}

/** De quais contas é o saldo: barra segmentada fina + lista (nome, valor, %). VR fica de fora do total. */
function Composition({
  accounts, selectedId, total, format,
}: {
  accounts: Account[]
  selectedId: number | null
  total: number
  format: (v: number) => string
}) {
  const financial = accounts.filter((a) => !isBenefitAccount(a))
  const benefit = accounts.filter((a) => isBenefitAccount(a))
  const positive = financial.filter((a) => accountAmount(a.amount) > 0)
  const sum = positive.reduce((s, a) => s + accountAmount(a.amount), 0)

  return (
    <div className="flex flex-col gap-2.5">
      {sum > 0 && (
        <div className="flex h-2 gap-0.5" role="img" aria-label="Composição do saldo por conta">
          {positive.map((a, i) => (
            <div
              key={a.accountId}
              className="h-full rounded-full transition-opacity"
              style={{
                width: `${(accountAmount(a.amount) / sum) * 100}%`,
                background: categoryColor(i),
                opacity: selectedId == null || selectedId === a.accountId ? 1 : 0.25,
              }}
            />
          ))}
        </div>
      )}
      <ul className="space-y-1 text-xs">
        {financial.map((a, i) => {
          const value = accountAmount(a.amount)
          const share = total > 0 && value > 0 ? Math.round((value / total) * 100) : 0
          return (
            <li key={a.accountId} className={cn('flex items-center justify-between gap-3', selectedId != null && selectedId !== a.accountId && 'opacity-50')}>
              <span className="flex min-w-0 items-center gap-2 text-fg">
                <span className="size-2 shrink-0 rounded-full" style={{ background: value > 0 ? categoryColor(positive.indexOf(a) >= 0 ? positive.indexOf(a) : i) : 'transparent', border: value > 0 ? undefined : '1px solid var(--color-edge)' }} />
                <span className="truncate">{a.description}</span>
              </span>
              <span className="whitespace-nowrap font-mono tabular-nums text-fg-muted">
                {format(value)}{share > 0 && <span className="ml-2 text-fg">{share}%</span>}
              </span>
            </li>
          )
        })}
        {benefit.map((a) => (
          <li key={a.accountId} className="flex items-center justify-between gap-3 border-t border-edge/60 pt-1.5 text-fg-muted">
            <span className="truncate">{a.description} (benefício, fora do total)</span>
            <span className="whitespace-nowrap font-mono tabular-nums">{format(accountAmount(a.amount))}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
