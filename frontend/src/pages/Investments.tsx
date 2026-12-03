import { useCallback, useEffect, useState } from 'react'
import { Check, History, LineChart, PiggyBank, Plus, Sprout } from 'lucide-react'
import { ApiError, accountsApi, investmentsApi, type Investment, type InvestmentsData } from '@/lib/api'
import type { Account } from '@/lib/types'
import { useCurrency } from '@/contexts/CurrencyContext'
import { cn } from '@/lib/utils'
import { Empty, ErrorBox, PageHeader, Panel, Stat, dateBr, dayMonth, inputClass, pageClass } from '@/components/ui'

const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`

/** Investimentos: quanto tem aplicado, há quantos dias, quanto já rendeu e quanto rende se não mexer. */
export function Investments() {
  const { format } = useCurrency()
  const [data, setData] = useState<InvestmentsData | null>(null)
  const [contas, setContas] = useState<Account[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [d, c] = await Promise.all([investmentsApi.get(), accountsApi.getAll()])
      setData(d); setContas(c); setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar os investimentos')
    }
  }, [])
  useEffect(() => { void load() }, [load])

  async function save(lista: { accountId: number; pctCdi: number | null }[]) {
    try { setData(await investmentsApi.save(lista)); setContas(await accountsApi.getAll()); setError(null) }
    catch (e) { setError(e instanceof ApiError && e.detail ? e.detail : 'Não foi possível salvar.') }
  }

  const header = <PageHeader eyebrow="Patrimônio" title="Investimentos" subtitle="Quanto está aplicado, há quanto tempo, quanto já rendeu e quanto rende se você não mexer." />
  if (!data) return <main className={pageClass}>{header}{error ? <ErrorBox>{error}</ErrorBox> : <p className="text-sm text-fg-muted">Carregando…</p>}</main>

  const livres = contas.filter((c) => c.kind === 'conta')
  return (
    <main className={pageClass}>
      {header}
      {error && <ErrorBox>{error}</ErrorBox>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total investido" value={format(data.total.saldo)} />
        <Stat label="Já rendeu" value={format(data.total.rendimento)} hint="juros recebidos até hoje" tone="good" />
        <Stat label="Rende em 1 mês" value={`+${format(data.total.em1Mes)}`} hint="se não mexer" />
        <Stat label="Rende em 1 ano" value={`+${format(data.total.em1Ano)}`} hint={data.cdiAnualPct ? `CDI hoje ${pct(data.cdiAnualPct)} a.a.` : 'se não mexer'} />
      </div>

      {data.itens.length === 0 && (
        <div className="mt-4"><Empty>Nenhuma conta marcada como investimento ainda.</Empty></div>
      )}

      {data.itens.map((i) => (
        <InvestmentCard key={i.accountId} item={i} format={format}
          onRate={(v) => save(data.configs.map((c) => c.accountId === i.accountId ? { ...c, pctCdi: v } : c))}
          onUnmark={() => save(data.configs.filter((c) => c.accountId !== i.accountId))} />
      ))}

      <Panel className="mt-4" icon={Plus} eyebrow="Outra aplicação" title="Marcar conta como investimento">
        <p className="mb-3 text-sm text-fg-muted">Conta marcada como investimento sai do “dinheiro livre” do dia a dia. Aplicar e resgatar viram transferências (não são gasto nem renda); os juros entram como rendimento.</p>
        <MarkInvestment contas={livres} onSave={(id) => save([...data.configs, { accountId: id, pctCdi: null }])} />
      </Panel>
    </main>
  )
}

function InvestmentCard({ item: i, format, onRate, onUnmark }: { item: Investment; format: (v: number) => string; onRate: (v: number | null) => void; onUnmark: () => void }) {
  return (
    <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3 xl:gap-6">
      <Panel className="xl:col-span-2" icon={PiggyBank} eyebrow={i.desde ? `Aplicado desde ${dateBr(i.desde)} · há ${i.dias} dia${i.dias === 1 ? '' : 's'}` : 'Investimento'} title={i.nome}>
        <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-4">
          <Num label="Saldo hoje" value={format(i.saldo)} />
          <Num label="Você aplicou" value={format(i.aportes - i.resgates)} hint={i.resgates > 0 ? `resgatou ${format(i.resgates)}` : undefined} />
          <Num label="Já rendeu" value={format(i.rendimento)} hint={i.ultimoJuro ? `último: ${format(i.ultimoJuro.valor)} em ${dayMonth(i.ultimoJuro.data)}` : undefined} />
          <Num label="Rende por dia útil" value={i.taxa ? `≈ ${format(i.taxa.porDiaUtil)}` : '—'} />
        </div>

        <h3 className="mb-2 mt-5 text-xs font-medium uppercase tracking-wide text-fg-muted">Se você não mexer</h3>
        {i.projecoes.length === 0 ? <Empty>Sem taxa para projetar ainda.</Empty> : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {i.projecoes.map((p) => (
              <div key={p.rotulo} className="rounded-xl border border-edge bg-surface-raised px-3 py-2.5">
                <div className="text-xs text-fg-muted">Em {p.rotulo}</div>
                <div className="whitespace-nowrap font-rounded text-lg font-bold tabular-nums text-fg">{format(p.valor)}</div>
                <div className="text-xs tabular-nums text-data">+{format(p.ganho)}</div>
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs text-fg-muted">Projeção com juros compostos em dias úteis, supondo a mesma taxa e nenhum aporte ou resgate. Valores brutos, antes de imposto se houver.</p>
      </Panel>

      <div className="flex min-w-0 flex-col gap-4 xl:gap-6">
        <Panel icon={LineChart} eyebrow="Taxa" title={i.taxa ? `${pct(i.taxa.anualPct)} ao ano` : 'Sem taxa'}>
          {i.taxa && (
            <ul className="space-y-1.5 text-sm">
              <li className="flex justify-between gap-3"><span className="text-fg-muted">Ao mês</span><span className="tabular-nums text-fg">{pct(i.taxa.mensalPct)}</span></li>
              {i.taxa.pctCdi != null && <li className="flex justify-between gap-3"><span className="text-fg-muted">Equivale a</span><span className="tabular-nums text-fg">{pct(i.taxa.pctCdi)} do CDI</span></li>}
              <li className="flex justify-between gap-3"><span className="text-fg-muted">Calculada por</span><span className="text-right text-fg">{i.taxa.fonte}</span></li>
            </ul>
          )}
          <RateForm current={i.pctCdi} onSave={onRate} />
          <button type="button" onClick={() => { if (window.confirm(`Desmarcar “${i.nome}” como investimento? A conta volta a contar como dinheiro livre.`)) onUnmark() }}
            className="mt-3 text-xs text-fg-muted underline-offset-2 hover:text-fg hover:underline">Não é investimento</button>
        </Panel>
        <Panel icon={History} eyebrow="Movimentos" title="Histórico">
          {i.historico.length === 0 ? <Empty>Sem movimentos.</Empty> : (
            <ul className="space-y-1.5 text-sm">
              {i.historico.slice(0, 10).map((h, k) => (
                <li key={`${h.data}-${k}`} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-fg"><Sprout className={cn('size-3.5', h.tipo === 'juros' ? 'text-data' : 'text-fg-muted')} />{h.tipo === 'juros' ? 'Juros' : h.tipo === 'aporte' ? 'Aplicação' : 'Resgate'}<span className="text-xs text-fg-muted">{dayMonth(h.data)}</span></span>
                  <span className="whitespace-nowrap font-mono tabular-nums text-fg">{h.tipo === 'resgate' ? '−' : '+'}{format(h.valor)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  )
}

function Num({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="whitespace-nowrap font-rounded text-lg font-bold tabular-nums text-fg sm:text-xl">{value}</div>
      {hint && <div className="text-xs text-fg-muted">{hint}</div>}
    </div>
  )
}

function RateForm({ current, onSave }: { current: number | null; onSave: (v: number | null) => void }) {
  const [v, setV] = useState(current != null ? String(current) : '')
  const n = Number(v.replace(',', '.'))
  return (
    <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); onSave(v.trim() === '' ? null : n) }}>
      <input aria-label="Percentual do CDI" inputMode="decimal" placeholder="% do CDI (ex.: 100)" value={v} onChange={(e) => setV(e.target.value)} className={cn(inputClass, 'flex-1')} />
      <button type="submit" disabled={v.trim() !== '' && !(n > 0)} className="flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-sm font-medium text-background disabled:opacity-50"><Check className="size-4" /> Usar</button>
    </form>
  )
}

function MarkInvestment({ contas, onSave }: { contas: Account[]; onSave: (id: number) => void }) {
  const [id, setId] = useState<number>(0)
  return (
    <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (id) onSave(id) }}>
      <select aria-label="Conta de investimento" value={id} onChange={(e) => setId(Number(e.target.value))} className={cn(inputClass, 'flex-1')}>
        <option value={0}>Escolha a conta…</option>
        {contas.map((c) => <option key={c.accountId} value={c.accountId}>{c.description}</option>)}
      </select>
      <button type="submit" disabled={!id} className="rounded-xl bg-brand px-3 py-2 text-sm font-medium text-background disabled:opacity-50">É investimento</button>
    </form>
  )
}
