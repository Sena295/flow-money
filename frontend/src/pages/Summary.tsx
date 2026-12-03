import { useMemo } from 'react'
import { AnalysisHeader } from '@/components/AnalysisHeader'
import { useCurrency } from '@/contexts/CurrencyContext'
import { useAnalysis } from '@/hooks/useAnalysis'
import { downloadCsv, groupBy, monthLabel, monthOf, totalsOf } from '@/lib/analysis'
import { cn } from '@/lib/utils'
import { Download } from 'lucide-react'

/** Quanto entrou, quanto saiu e quanto sobrou, mês a mês e no período todo. */
export function Summary() {
  const { range, setRange, accountId, setAccountId, accounts, transactions } = useAnalysis()
  const { format } = useCurrency()

  const months = useMemo(() => {
    let running = 0
    return [...groupBy(transactions.data, monthOf).entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, list]) => {
        const t = totalsOf(list)
        running += t.balance
        return { month, ...t, running }
      })
  }, [transactions.data])

  const all = useMemo(() => totalsOf(transactions.data), [transactions.data])
  const maxBar = Math.max(1, ...months.map((m) => Math.max(m.income, m.netExpenses)))

  function exportCsv() {
    downloadCsv(`resumo-${range.startDate}-a-${range.endDate}.csv`, [
      ['Mês', 'Entradas', 'Estornos', 'Gastos', 'Gastos líquidos', 'Sobra', 'Transferências', 'Sobra acumulada'],
      ...months.map((m) => [m.month, m.income, m.refunds, m.expenses, m.netExpenses, m.balance, m.transfers, m.running]),
    ])
  }

  return (
    <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      <AnalysisHeader
        eyebrow="Detalhes"
        title="Resumo"
        subtitle="Quanto entrou, quanto saiu e quanto sobrou."
        range={range}
        onRange={setRange}
        accounts={accounts}
        accountId={accountId}
        onAccount={setAccountId}
        actions={
          <button type="button" onClick={exportCsv} disabled={months.length === 0} title="Baixar CSV"
            className="flex items-center gap-2 rounded-xl border border-edge bg-surface px-3 py-2 text-sm text-fg-muted transition-colors hover:text-fg disabled:opacity-50">
            <Download className="size-4" strokeWidth={1.8} /> CSV
          </button>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Renda', format(all.income), 'text-data'],
          ['Gastos (líquidos)', format(all.netExpenses), 'text-negative'],
          [all.balance >= 0 ? 'Sobrou' : 'Faltou', format(Math.abs(all.balance)), all.balance >= 0 ? 'text-data' : 'text-negative'],
          ['Movido entre contas', format(all.transfers), 'text-fg-muted'],
        ].map(([label, value, tone]) => (
          <div key={label} className="min-w-0 rounded-2xl border border-edge bg-surface px-4 py-3 sm:px-5 sm:py-4">
            <div className="eyebrow text-fg-muted">{label}</div>
            <div className={cn('mt-1 whitespace-nowrap font-mono text-lg tabular-nums sm:text-2xl', tone)}>{value}</div>
          </div>
        ))}
      </div>

      {transactions.error && (
        <div className="mb-4 rounded-xl border border-negative/40 bg-negative/10 px-4 py-3 text-sm text-negative">
          Não foi possível carregar os lançamentos: {transactions.error}
        </div>
      )}

      {/* Celular: um cartão por mês */}
      <ul className="space-y-2 md:hidden">
        {months.length === 0 ? (
          <li className="rounded-2xl border border-edge bg-surface px-4 py-8 text-center text-sm text-fg-muted">
            {transactions.loading ? 'Carregando…' : 'Nenhum lançamento no período.'}
          </li>
        ) : (
          months.map((m) => (
            <li key={m.month} className="rounded-2xl border border-edge bg-surface px-4 py-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-medium text-fg">{monthLabel(m.month)}</span>
                <span className={cn('whitespace-nowrap font-mono text-sm tabular-nums', m.balance >= 0 ? 'text-data' : 'text-negative')}>
                  {m.balance >= 0 ? 'Sobrou ' : 'Faltou '}{format(Math.abs(m.balance))}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                <div className="flex justify-between gap-2"><dt className="text-fg-muted">Entradas</dt><dd className="whitespace-nowrap font-mono text-data">{format(m.income)}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-fg-muted">Gastos</dt><dd className="whitespace-nowrap font-mono text-fg">{format(m.netExpenses)}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-fg-muted">Entre contas</dt><dd className="whitespace-nowrap font-mono text-fg-muted">{format(m.transfers)}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-fg-muted">Acumulado</dt><dd className={cn('whitespace-nowrap font-mono', m.running >= 0 ? 'text-data' : 'text-negative')}>{format(m.running)}</dd></div>
              </dl>
              <div className="mt-2 flex flex-col gap-1">
                <div className="h-1.5 rounded-full bg-surface-raised"><div className="h-full rounded-full bg-data" style={{ width: `${(m.income / maxBar) * 100}%` }} /></div>
                <div className="h-1.5 rounded-full bg-surface-raised"><div className="h-full rounded-full bg-negative" style={{ width: `${(m.netExpenses / maxBar) * 100}%` }} /></div>
              </div>
            </li>
          ))
        )}
      </ul>

      <div className="hidden overflow-x-auto rounded-2xl border border-edge bg-surface md:block">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead>
            <tr className="border-b border-edge text-fg-muted">
              <th className="eyebrow px-4 py-3 font-normal">Mês</th>
              <th className="eyebrow px-4 py-3 text-right font-normal">Entradas</th>
              <th className="eyebrow px-4 py-3 text-right font-normal">Gastos</th>
              <th className="eyebrow px-4 py-3 text-right font-normal">Estornos</th>
              <th className="eyebrow px-4 py-3 text-right font-normal">Sobra do mês</th>
              <th className="eyebrow px-4 py-3 text-right font-normal">Acumulado</th>
              <th className="eyebrow px-4 py-3 text-right font-normal">Entre contas</th>
              <th className="eyebrow w-40 px-4 py-3 font-normal">Entrou × saiu</th>
            </tr>
          </thead>
          <tbody>
            {months.length === 0 ? (
              <tr><td colSpan={8} className="px-4 py-8 text-center text-fg-muted">{transactions.loading ? 'Carregando…' : 'Nenhum lançamento no período.'}</td></tr>
            ) : (
              months.map((m) => (
                <tr key={m.month} className="border-b border-edge/50 hover:bg-surface-raised">
                  <td className="px-4 py-2.5 text-fg">{monthLabel(m.month)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-data">{format(m.income)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-fg">{format(m.expenses)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-fg-muted">{format(m.refunds)}</td>
                  <td className={cn('px-4 py-2.5 text-right font-mono tabular-nums', m.balance >= 0 ? 'text-data' : 'text-negative')}>{format(m.balance)}</td>
                  <td className={cn('px-4 py-2.5 text-right font-mono tabular-nums', m.running >= 0 ? 'text-data' : 'text-negative')}>{format(m.running)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-fg-muted">{format(m.transfers)}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-col gap-1">
                      <div className="h-1.5 rounded-full bg-surface-raised"><div className="h-full rounded-full bg-data" style={{ width: `${(m.income / maxBar) * 100}%` }} /></div>
                      <div className="h-1.5 rounded-full bg-surface-raised"><div className="h-full rounded-full bg-negative" style={{ width: `${(m.netExpenses / maxBar) * 100}%` }} /></div>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
          {months.length > 0 && (
            <tfoot>
              <tr className="font-medium">
                <td className="px-4 py-3 text-fg">Total</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-data">{format(all.income)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-fg">{format(all.expenses)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-fg-muted">{format(all.refunds)}</td>
                <td className={cn('px-4 py-3 text-right font-mono tabular-nums', all.balance >= 0 ? 'text-data' : 'text-negative')}>{format(all.balance)}</td>
                <td />
                <td className="px-4 py-3 text-right font-mono tabular-nums text-fg-muted">{format(all.transfers)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <p className="mt-4 text-xs text-fg-muted">
        Como é calculado: <strong>Entradas</strong> = dinheiro que entrou de fora (inclui o que vem das suas outras contas, onde cai o salário).
        <strong> Gastos</strong> = saídas reais, incluindo pagamento de fatura do cartão. <strong>Estornos</strong> abatem os gastos.
        <strong> Entre contas</strong> = dinheiro que você só moveu de um banco para outro (não é gasto nem renda). Sobra = entradas − (gastos − estornos).
      </p>
    </main>
  )
}
