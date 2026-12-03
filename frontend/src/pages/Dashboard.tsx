import { useMemo, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Eye, EyeOff, Repeat, Scale } from 'lucide-react'
import { AccountSwitcher } from '@/components/AccountSwitcher'
import { KpiCard } from '@/components/KpiCard'
import { CategoryDonut } from '@/components/CategoryDonut'
import { BalanceHistoryChart } from '@/components/BalanceHistoryChart'
import { IncomeExpenseChart } from '@/components/IncomeExpenseChart'
import { RecentTransactions } from '@/components/RecentTransactions'
import { PeriodPicker } from '@/components/PeriodPicker'
import { useCurrency } from '@/contexts/CurrencyContext'
import { useReports } from '@/hooks/useReports'
import { useAccounts } from '@/hooks/useAccounts'
import { useTransactions } from '@/hooks/useTransactions'
import type { DateRange } from '@/lib/types'
import { currentMonthRange } from '@/lib/utils'
import { isBenefitAccount, accountAmount } from '@/lib/accounts'
import { InsightsPanel } from '@/components/InsightsPanel'
import { groupBy, monthOf, totalsOf } from '@/lib/analysis'

export function Dashboard() {
  // draft = o que está nos inputs; applied = o que dispara o fetch (ao clicar na lupa).
  const [draftRange, setDraftRange] = useState<DateRange>(currentMonthRange)
  const [appliedRange, setAppliedRange] = useState<DateRange>(draftRange)
  // null = "Todas as contas" (agregado). Ao selecionar, os hooks repassam accountId.
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null)
  const accountId = selectedAccountId ?? undefined

  const { valuesVisible, toggleValuesVisible } = useCurrency()
  const accounts = useAccounts()
  const { data, loading, error } = useReports(appliedRange, accountId)
  const transactions = useTransactions(appliedRange, accountId)

  // Entrada/gasto/saldo vêm dos próprios lançamentos, com a mesma regra das abas Resumo/Entradas:
  // transferências entre contas suas não contam e estornos abatem os gastos.
  const totals = useMemo(() => totalsOf(transactions.data), [transactions.data])
  const monthly = useMemo(
    () =>
      [...groupBy(transactions.data, monthOf).entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([month, list]) => {
          const t = totalsOf(list)
          return { month: `${month}-01`, income: t.income, expense: t.netExpenses }
        }),
    [transactions.data],
  )

  return (
    <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      <header className="mb-6 flex flex-col items-start gap-5 sm:mb-8 xl:flex-row xl:items-end xl:justify-between">
        <div className="flex flex-col gap-1">
          <span className="eyebrow text-brand">Flux</span>
          <div className="flex items-center gap-3">
            <h1 className="font-serif text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
              Bom dia, Sena
            </h1>
            <button
              type="button"
              onClick={toggleValuesVisible}
              className="flex size-8 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-surface-raised hover:text-fg"
              title={valuesVisible ? 'Ocultar valores' : 'Mostrar valores'}
            >
              {valuesVisible ? (
                <Eye className="size-5" strokeWidth={1.8} />
              ) : (
                <EyeOff className="size-5" strokeWidth={1.8} />
              )}
            </button>
          </div>
          <p className="text-sm text-fg-muted">
            Visão geral das movimentações.
          </p>
        </div>
        <PeriodPicker
          range={draftRange}
          onChange={setDraftRange}
          onSearch={() => setAppliedRange(draftRange)}
          onApply={(r) => {
            setDraftRange(r)
            setAppliedRange(r)
          }}
        />
      </header>

      {error && (
        <div className="mb-6 rounded-xl border border-negative/40 bg-negative/10 px-4 py-3 text-sm text-negative">
          Não foi possível carregar os dados: {error}
        </div>
      )}

      <InsightsPanel className="mb-6" />

      {/* Contas (switcher) + histórico no tempo */}
      <section className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-1">
          <AccountSwitcher
            accounts={accounts.data}
            selectedId={selectedAccountId}
            onSelect={setSelectedAccountId}
            loading={accounts.loading}
          />
        </div>
        <div className="xl:col-span-2">
          <BalanceHistoryChart
            data={data?.balanceHistory}
            loading={loading}
            range={appliedRange}
            currentBalance={
              selectedAccountId == null
                ? accounts.data
                    .filter((account) => !isBenefitAccount(account))
                    .reduce((sum, account) => sum + accountAmount(account.amount), 0)
                : accountAmount(
                    accounts.data.find((a) => a.accountId === selectedAccountId)?.amount ?? 0,
                  )
            }
          />
        </div>
      </section>

      {/* KPIs — como antes */}
      <section className="mb-6 grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Entrada"
          value={totals.income}
          icon={ArrowUpRight}
          tone="data"
          loading={loading}
        />
        <KpiCard
          label="Gasto"
          value={totals.netExpenses}
          icon={ArrowDownRight}
          tone="negative"
          loading={loading}
        />
        <KpiCard
          label="Recorrente"
          value={data?.totalRecurring ?? 0}
          icon={Repeat}
          tone="neutral"
          loading={loading}
        />
        <KpiCard
          label="Saldo do período"
          value={totals.balance}
          icon={Scale}
          tone={totals.balance < 0 ? 'negative' : 'data'}
          loading={transactions.loading}
          glow
        />
      </section>

      {/* Esquerda: categorias (donut) + comparativo · Direita: transações */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="flex flex-col gap-6 xl:col-span-2">
          <CategoryDonut data={data?.ranking ?? []} loading={loading} />
          <div className="flex flex-1 flex-col">
            <IncomeExpenseChart data={monthly} loading={transactions.loading} />
          </div>
        </div>
        <div className="h-full xl:col-span-1">
          <RecentTransactions data={transactions.data} loading={transactions.loading} />
        </div>
      </section>
    </main>
  )
}
