import { useMemo, useState } from 'react'
import { Download, Search } from 'lucide-react'
import { AnalysisHeader } from '@/components/AnalysisHeader'
import { useCurrency } from '@/contexts/CurrencyContext'
import { useAnalysis } from '@/hooks/useAnalysis'
import { KIND_LABEL, dateLabel, downloadCsv, kindOf, totalsOf, type Kind } from '@/lib/analysis'
import { cn } from '@/lib/utils'

const PAGE = 100
const KIND_STYLE: Record<Kind, string> = {
  income: 'bg-data/10 text-data',
  refund: 'bg-data/10 text-data',
  expense: 'bg-negative/10 text-negative',
  transfer: 'bg-surface-raised text-fg-muted',
}

const selectClass = 'rounded-xl border border-edge bg-surface px-3 py-2 text-sm text-fg outline-none [color-scheme:dark]'

/** Todos os lançamentos do período, com busca e filtros, e como cada um entra nas contas. */
export function Movements() {
  const { range, setRange, accountId, setAccountId, accounts, transactions } = useAnalysis()
  const { format } = useCurrency()
  const [kind, setKind] = useState<Kind | ''>('')
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(PAGE)

  const categories = useMemo(
    () => [...new Set(transactions.data.map((tx) => tx.categoryDescription))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [transactions.data],
  )

  const rows = useMemo(() => {
    const text = query.trim().toLowerCase()
    return transactions.data
      .filter((tx) => (kind ? kindOf(tx) === kind : true))
      .filter((tx) => (category ? tx.categoryDescription === category : true))
      .filter((tx) => (text ? `${tx.description} ${tx.categoryDescription} ${tx.accountDescription ?? ''}`.toLowerCase().includes(text) : true))
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
  }, [transactions.data, kind, category, query])

  const totals = useMemo(() => totalsOf(rows), [rows])

  function exportCsv() {
    downloadCsv(`movimentacoes-${range.startDate}-a-${range.endDate}.csv`, [
      ['Data', 'Descrição', 'Conta', 'Categoria', 'Tipo', 'Valor'],
      ...rows.map((tx) => [tx.date, tx.description, tx.accountDescription ?? '', tx.categoryDescription, KIND_LABEL[kindOf(tx)], Number(tx.amount)]),
    ])
  }

  return (
    <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      <AnalysisHeader
        eyebrow="Detalhes"
        title="Movimentações"
        subtitle="Todos os lançamentos, um por um, e como cada um entra nas contas."
        range={range}
        onRange={(r) => { setRange(r); setShown(PAGE) }}
        accounts={accounts}
        accountId={accountId}
        onAccount={setAccountId}
        actions={
          <button type="button" onClick={exportCsv} disabled={rows.length === 0} title="Baixar CSV"
            className="flex items-center gap-2 rounded-xl border border-edge bg-surface px-3 py-2 text-sm text-fg-muted transition-colors hover:text-fg disabled:opacity-50">
            <Download className="size-4" strokeWidth={1.8} /> CSV
          </button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex min-w-48 flex-1 items-center gap-2 rounded-xl border border-edge bg-surface px-3 py-2">
          <Search className="size-4 text-fg-muted" strokeWidth={1.8} />
          <input
            aria-label="Buscar lançamento"
            placeholder="Buscar lançamento"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setShown(PAGE) }}
            className="w-full bg-transparent text-sm text-fg outline-none placeholder:text-fg-muted"
          />
        </div>
        <select aria-label="Tipo" value={kind} onChange={(e) => { setKind(e.target.value as Kind | ''); setShown(PAGE) }} className={selectClass}>
          <option value="">Todos os tipos</option>
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        <select aria-label="Categoria" value={category} onChange={(e) => { setCategory(e.target.value); setShown(PAGE) }} className={selectClass}>
          <option value="">Todas as categorias</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ['Lançamentos', String(totals.count), 'text-fg'],
          ['Entradas', format(totals.income), 'text-data'],
          ['Estornos', format(totals.refunds), 'text-data'],
          ['Saídas', format(totals.expenses), 'text-negative'],
          ['Transferências', format(totals.transfers), 'text-fg-muted'],
        ].map(([label, value, tone]) => (
          <div key={label} className="min-w-0 rounded-xl border border-edge bg-surface px-3 py-3 sm:px-4">
            <div className="eyebrow text-fg-muted">{label}</div>
            <div className={cn('whitespace-nowrap font-mono text-base tabular-nums sm:text-lg', tone)}>{value}</div>
          </div>
        ))}
      </div>

      {transactions.error && (
        <div className="mb-4 rounded-xl border border-negative/40 bg-negative/10 px-4 py-3 text-sm text-negative">
          Não foi possível carregar os lançamentos: {transactions.error}
        </div>
      )}

      {/* Celular: um cartão por lançamento (tabela larga demais) */}
      <ul className="space-y-2 md:hidden">
        {rows.length === 0 ? (
          <li className="rounded-2xl border border-edge bg-surface px-4 py-8 text-center text-sm text-fg-muted">
            {transactions.loading ? 'Carregando…' : 'Nenhum lançamento com esses filtros.'}
          </li>
        ) : (
          rows.slice(0, shown).map((tx) => {
            const k = kindOf(tx)
            return (
              <li key={tx.id} className="flex items-start justify-between gap-3 rounded-2xl border border-edge bg-surface px-4 py-3">
                <div className="min-w-0">
                  <div className="truncate text-sm text-fg">{tx.description}</div>
                  <div className="mt-0.5 text-xs text-fg-muted">
                    {dateLabel(tx.date)} · {tx.accountDescription ?? '—'} · {tx.categoryDescription}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={cn('whitespace-nowrap font-mono text-sm tabular-nums', k === 'income' || k === 'refund' ? 'text-data' : k === 'transfer' ? 'text-fg-muted' : 'text-fg')}>
                    {k === 'income' || k === 'refund' ? '+' : k === 'expense' ? '−' : ''}{format(tx.amount)}
                  </div>
                  <span className={cn('mt-1 inline-block rounded-md px-1.5 py-0.5 text-[10px]', KIND_STYLE[k])}>{KIND_LABEL[k]}</span>
                </div>
              </li>
            )
          })
        )}
      </ul>

      <div className="hidden overflow-x-auto rounded-2xl border border-edge bg-surface md:block">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead>
            <tr className="border-b border-edge text-fg-muted">
              <th className="eyebrow px-4 py-3 font-normal">Data</th>
              <th className="eyebrow px-4 py-3 font-normal">Descrição</th>
              <th className="eyebrow px-4 py-3 font-normal">Conta</th>
              <th className="eyebrow px-4 py-3 font-normal">Categoria</th>
              <th className="eyebrow px-4 py-3 font-normal">Tipo</th>
              <th className="eyebrow px-4 py-3 text-right font-normal">Valor</th>
            </tr>
          </thead>
          <tbody>
            {transactions.loading && rows.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-fg-muted">Carregando…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-fg-muted">Nenhum lançamento com esses filtros.</td></tr>
            ) : (
              rows.slice(0, shown).map((tx) => {
                const k = kindOf(tx)
                return (
                  <tr key={tx.id} className="border-b border-edge/50 last:border-0 hover:bg-surface-raised">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-fg-muted">{dateLabel(tx.date)}</td>
                    <td className="max-w-[28rem] truncate px-4 py-2.5 text-fg" title={tx.description}>{tx.description}</td>
                    <td className="px-4 py-2.5 text-fg-muted">{tx.accountDescription ?? '—'}</td>
                    <td className="px-4 py-2.5 text-fg-muted">{tx.categoryDescription}</td>
                    <td className="px-4 py-2.5"><span className={cn('rounded-md px-2 py-0.5 text-xs', KIND_STYLE[k])}>{KIND_LABEL[k]}</span></td>
                    <td className={cn('whitespace-nowrap px-4 py-2.5 text-right font-mono tabular-nums', k === 'income' || k === 'refund' ? 'text-data' : k === 'transfer' ? 'text-fg-muted' : 'text-fg')}>
                      {k === 'income' || k === 'refund' ? '+' : k === 'expense' ? '−' : ''}{format(tx.amount)}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {rows.length > shown && (
        <div className="mt-4 flex justify-center">
          <button type="button" onClick={() => setShown((n) => n + PAGE)}
            className="rounded-xl border border-edge bg-surface px-4 py-2 text-sm text-fg transition-colors hover:border-brand">
            Mostrar mais ({rows.length - shown} restantes)
          </button>
        </div>
      )}
    </main>
  )
}
