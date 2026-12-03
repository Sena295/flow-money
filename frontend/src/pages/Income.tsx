import { useMemo } from 'react'
import { AnalysisHeader } from '@/components/AnalysisHeader'
import { useCurrency } from '@/contexts/CurrencyContext'
import { useAnalysis } from '@/hooks/useAnalysis'
import { dateLabel, groupBy, kindOf, monthLabel, monthOf, percent } from '@/lib/analysis'
import { cn } from '@/lib/utils'

const NOTE: Record<string, string> = {
  Renda: 'Dinheiro que entrou das suas outras contas (Santander, Itaú, Mercado Pago). É onde o salário cai antes de vir para cá.',
  'Entradas de terceiros': 'Pix recebidos de outras pessoas.',
  Estorno: 'Devoluções e reembolsos: abatem os gastos, não são renda.',
}

/** De onde veio o dinheiro: entradas por origem, por mês e uma a uma. */
export function Income() {
  const { range, setRange, accountId, setAccountId, accounts, transactions } = useAnalysis()
  const { format } = useCurrency()

  const incoming = useMemo(
    () => transactions.data.filter((tx) => ['income', 'refund'].includes(kindOf(tx))),
    [transactions.data],
  )
  const realIncome = useMemo(() => incoming.filter((tx) => kindOf(tx) === 'income'), [incoming])
  const total = realIncome.reduce((sum, tx) => sum + Number(tx.amount), 0)

  const sources = useMemo(
    () => [...groupBy(incoming, (tx) => tx.categoryDescription).entries()]
      .map(([name, list]) => ({ name, list, sum: list.reduce((s, tx) => s + Number(tx.amount), 0) }))
      .sort((a, b) => b.sum - a.sum),
    [incoming],
  )

  const monthly = useMemo(
    () => [...groupBy(realIncome, monthOf).entries()]
      .map(([month, list]) => ({ month, sum: list.reduce((s, tx) => s + Number(tx.amount), 0) }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    [realIncome],
  )
  const monthlyMax = Math.max(1, ...monthly.map((m) => m.sum))

  return (
    <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      <AnalysisHeader
        eyebrow="Detalhes"
        title="Entradas"
        subtitle="De onde veio o dinheiro, mês a mês e lançamento a lançamento."
        range={range}
        onRange={setRange}
        accounts={accounts}
        accountId={accountId}
        onAccount={setAccountId}
      />

      <div className="mb-6 rounded-xl border border-edge bg-surface px-4 py-3 text-sm text-fg-muted">
        Renda no período: <strong className="font-mono text-data">{format(total)}</strong>
        {' '}· dinheiro que você só moveu entre Nubank e Revolut não conta como renda.
      </div>

      {transactions.error && (
        <div className="mb-4 rounded-xl border border-negative/40 bg-negative/10 px-4 py-3 text-sm text-negative">
          Não foi possível carregar os lançamentos: {transactions.error}
        </div>
      )}

      <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-edge bg-surface p-5">
          <h2 className="mb-4 font-serif text-xl font-semibold text-fg">Por origem</h2>
          {sources.length === 0 ? (
            <p className="py-6 text-center text-sm text-fg-muted">{transactions.loading ? 'Carregando…' : 'Nenhuma entrada neste período.'}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {sources.map((s) => (
                <li key={s.name} className="rounded-xl border border-edge px-3 py-2.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium text-fg">{s.name} <span className="text-xs font-normal text-fg-muted">({s.list.length})</span></span>
                    <span className="font-mono text-sm tabular-nums text-data">{format(s.sum)}</span>
                  </div>
                  {s.name !== 'Estorno' && <div className="text-xs text-fg-muted">{percent(s.sum, total)} da renda</div>}
                  {NOTE[s.name] && <p className="mt-1 text-xs text-fg-muted">{NOTE[s.name]}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-edge bg-surface p-5">
          <h2 className="mb-4 font-serif text-xl font-semibold text-fg">Renda por mês</h2>
          {monthly.length === 0 ? (
            <p className="py-6 text-center text-sm text-fg-muted">Sem renda no período.</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {monthly.map((m) => (
                <div key={m.month} className="flex items-center gap-3 text-xs">
                  <span className="w-16 shrink-0 text-fg-muted">{monthLabel(m.month)}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-raised">
                    <div className="h-full rounded-full bg-data" style={{ width: `${(m.sum / monthlyMax) * 100}%` }} />
                  </div>
                  <span className="w-24 shrink-0 text-right font-mono tabular-nums text-fg">{format(m.sum)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="rounded-2xl border border-edge bg-surface p-5">
        <h2 className="mb-4 font-serif text-xl font-semibold text-fg">Todas as entradas</h2>
        <ul className="flex max-h-[32rem] flex-col overflow-y-auto">
          {[...incoming].sort((a, b) => b.date.localeCompare(a.date)).map((tx) => (
            <li key={tx.id} className="flex items-center justify-between gap-3 border-b border-edge/50 py-2 text-sm last:border-0">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-fg" title={tx.description}>{tx.description}</span>
                <span className="text-xs text-fg-muted">{dateLabel(tx.date)} · {tx.accountDescription ?? '—'} · {tx.categoryDescription}</span>
              </div>
              <span className={cn('shrink-0 font-mono tabular-nums', kindOf(tx) === 'refund' ? 'text-fg-muted' : 'text-data')}>+{format(tx.amount)}</span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  )
}
