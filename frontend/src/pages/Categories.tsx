import { useMemo, useState } from 'react'
import { AnalysisHeader } from '@/components/AnalysisHeader'
import { useCurrency } from '@/contexts/CurrencyContext'
import { useAnalysis } from '@/hooks/useAnalysis'
import { dateLabel, groupBy, kindOf, monthLabel, monthOf, percent, totalsOf } from '@/lib/analysis'
import { cn } from '@/lib/utils'

/** Para onde foi o dinheiro: gastos por categoria, com o detalhe de cada uma. */
export function Categories() {
  const { range, setRange, accountId, setAccountId, accounts, transactions } = useAnalysis()
  const { format } = useCurrency()
  const [selected, setSelected] = useState<string | null>(null)

  const expenses = useMemo(() => transactions.data.filter((tx) => kindOf(tx) === 'expense'), [transactions.data])
  const total = useMemo(() => expenses.reduce((sum, tx) => sum + Number(tx.amount), 0), [expenses])

  const categories = useMemo(() => {
    return [...groupBy(expenses, (tx) => tx.categoryDescription).entries()]
      .map(([name, list]) => {
        const sum = list.reduce((s, tx) => s + Number(tx.amount), 0)
        return { name, list, sum, count: list.length, average: sum / list.length }
      })
      .sort((a, b) => b.sum - a.sum)
  }, [expenses])

  const active = categories.find((c) => c.name === selected) ?? null
  const refunds = totalsOf(transactions.data).refunds

  const monthly = useMemo(() => {
    if (!active) return []
    const byMonth = groupBy(active.list, monthOf)
    return [...byMonth.entries()]
      .map(([month, list]) => ({ month, sum: list.reduce((s, tx) => s + Number(tx.amount), 0) }))
      .sort((a, b) => a.month.localeCompare(b.month))
  }, [active])
  const monthlyMax = Math.max(1, ...monthly.map((m) => m.sum))

  return (
    <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      <AnalysisHeader
        eyebrow="Detalhes"
        title="Categorias"
        subtitle="Para onde foi o dinheiro: clique numa categoria para ver cada lançamento."
        range={range}
        onRange={(r) => { setRange(r); setSelected(null) }}
        accounts={accounts}
        accountId={accountId}
        onAccount={(id) => { setAccountId(id); setSelected(null) }}
      />

      <div className="mb-4 rounded-xl border border-edge bg-surface px-4 py-3 text-sm text-fg-muted">
        Gastos no período: <strong className="font-mono text-fg">{format(total)}</strong>
        {refunds > 0 && <> · estornos já recebidos: <strong className="font-mono text-data">{format(refunds)}</strong> (veja em Entradas)</>}
        {' '}· transferências entre suas contas não entram aqui.
      </div>

      {transactions.error && (
        <div className="mb-4 rounded-xl border border-negative/40 bg-negative/10 px-4 py-3 text-sm text-negative">
          Não foi possível carregar os lançamentos: {transactions.error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-edge bg-surface p-5">
          <h2 className="mb-4 font-serif text-xl font-semibold text-fg">Gastos por categoria</h2>
          {categories.length === 0 ? (
            <p className="py-6 text-center text-sm text-fg-muted">{transactions.loading ? 'Carregando…' : 'Nenhum gasto neste período.'}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {categories.map((c) => (
                <li key={c.name}>
                  <button
                    type="button"
                    onClick={() => setSelected(c.name === selected ? null : c.name)}
                    aria-pressed={c.name === selected}
                    className={cn(
                      'w-full rounded-xl border px-3 py-2.5 text-left transition-colors',
                      c.name === selected ? 'border-brand bg-surface-raised' : 'border-edge hover:bg-surface-raised',
                    )}
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-sm font-medium text-fg">{c.name}</span>
                      <span className="font-mono text-sm tabular-nums text-fg">{format(c.sum)}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-raised">
                      <div className="h-full rounded-full bg-brand" style={{ width: `${(c.sum / total) * 100}%` }} />
                    </div>
                    <div className="mt-1 flex justify-between text-xs text-fg-muted">
                      <span>{percent(c.sum, total)} do total</span>
                      <span>{c.count} lançamentos · média {format(c.average)}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-edge bg-surface p-5">
          {!active ? (
            <p className="py-10 text-center text-sm text-fg-muted">Selecione uma categoria ao lado para ver o detalhe.</p>
          ) : (
            <>
              <div className="mb-4 flex items-baseline justify-between gap-3">
                <h2 className="font-serif text-xl font-semibold text-fg">{active.name}</h2>
                <span className="font-mono text-sm text-fg">{format(active.sum)}</span>
              </div>

              <div className="mb-5 flex flex-col gap-1.5">
                {monthly.map((m) => (
                  <div key={m.month} className="flex items-center gap-3 text-xs">
                    <span className="w-16 shrink-0 text-fg-muted">{monthLabel(m.month)}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-raised">
                      <div className="h-full rounded-full bg-brand" style={{ width: `${(m.sum / monthlyMax) * 100}%` }} />
                    </div>
                    <span className="w-24 shrink-0 text-right font-mono tabular-nums text-fg">{format(m.sum)}</span>
                  </div>
                ))}
              </div>

              <ul className="flex max-h-[28rem] flex-col overflow-y-auto">
                {[...active.list].sort((a, b) => b.date.localeCompare(a.date)).map((tx) => (
                  <li key={tx.id} className="flex items-center justify-between gap-3 border-b border-edge/50 py-2 text-sm last:border-0">
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate text-fg" title={tx.description}>{tx.description}</span>
                      <span className="text-xs text-fg-muted">{dateLabel(tx.date)} · {tx.accountDescription ?? '—'}</span>
                    </div>
                    <span className="shrink-0 font-mono tabular-nums text-fg">{format(tx.amount)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </main>
  )
}
