import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { CalendarClock, Check, CreditCard, ListOrdered, PieChart, Settings2, Store, Wallet } from 'lucide-react'
import { ApiError, cardsApi, invoicesApi, type CardConfig, type Invoice, type InvoicesData } from '@/lib/api'
import type { Account } from '@/lib/types'
import { useCurrency } from '@/contexts/CurrencyContext'
import { cn } from '@/lib/utils'
import { Bars, Empty, ErrorBox, PageHeader, Panel, Stat, dateBr, dayMonth, inputClass, pageClass } from '@/components/ui'

const STATUS: Record<Invoice['status'], { label: string; cls: string }> = {
  aberta: { label: 'Aberta', cls: 'border-edge bg-surface-raised text-fg' },
  fechada: { label: 'Fechada · a pagar', cls: 'border-amber-500/50 bg-amber-500/10 text-amber-300' },
  paga: { label: 'Paga', cls: 'border-edge bg-surface-raised text-fg-muted' },
  atrasada: { label: 'Atrasada', cls: 'border-negative/50 bg-negative/10 text-negative' },
  futura: { label: 'Futura · parcelas', cls: 'border-dashed border-edge text-fg-muted' },
}

/** Faturas do cartão: quanto custa cada fatura, o que mais pesa, quando fecha e vence, e pagamento. */
export function Invoices() {
  const { format } = useCurrency()
  const [data, setData] = useState<InvoicesData | null>(null)
  const [contas, setContas] = useState<Account[]>([])
  const [cardId, setCardId] = useState<number | undefined>(undefined)
  const [selected, setSelected] = useState<string | null>(null)
  const [showConfig, setShowConfig] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async (id?: number) => {
    try {
      const [d, c] = await Promise.all([invoicesApi.get(id), cardsApi.get()])
      setData(d); setContas(c.contas); setError(null)
      if (d.faturas?.length) {
        setSelected((cur) => cur && d.faturas!.some((f) => f.id === cur) ? cur
          : (d.resumo?.aPagar[0]?.id ?? d.resumo?.atual?.id ?? d.faturas![d.faturas!.length - 1].id))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar as faturas')
    }
  }, [])
  useEffect(() => { void load(cardId) }, [load, cardId])

  async function saveCards(cartoes: Partial<CardConfig>[]) {
    try {
      await cardsApi.save(cartoes)
      setShowConfig(false); setNotice('Cartão salvo.')
      await load(cardId)
    } catch (e) {
      setError(e instanceof ApiError && e.detail ? e.detail : 'Não foi possível salvar o cartão.')
    }
  }

  const invoice = useMemo(() => data?.faturas?.find((f) => f.id === selected) ?? null, [data, selected])

  if (!data) {
    return <main className={pageClass}><Header />{error ? <ErrorBox>{error}</ErrorBox> : <p className="text-sm text-fg-muted">Carregando as faturas…</p>}</main>
  }

  /* sem cartão marcado: escolher a conta */
  if (data.motivo === 'sem_cartao') {
    return (
      <main className={pageClass}>
        <Header />
        {error && <ErrorBox>{error}</ErrorBox>}
        <Panel icon={CreditCard} eyebrow="Começar" title="Qual conta é o cartão de crédito?">
          <p className="mb-3 text-sm text-fg-muted">As compras no cartão ficam numa conta própria (o saldo negativo é o que você deve). Pagar a fatura vira transferência da conta corrente para o cartão, sem contar o gasto duas vezes.</p>
          <MarkCard contas={contas} onSave={(accountId, nome) => saveCards([...data.cartoes, { accountId, nome }])} />
        </Panel>
      </main>
    )
  }

  const card = data.cartao!
  const others = data.cartoes.filter((c) => c.accountId !== card.accountId)
  const config = (
    <CardForm card={card} contas={contas} onCancel={data.configurado ? () => setShowConfig(false) : undefined}
      onSave={(c) => saveCards(data.cartoes.map((x) => x.accountId === card.accountId ? c : x))} />
  )

  return (
    <main className={pageClass}>
      <Header />
      {error && <ErrorBox>{error}</ErrorBox>}
      {notice && <div className="mb-4 rounded-xl border border-edge bg-surface-raised px-4 py-3 text-sm text-fg">{notice}</div>}

      {data.cartoes.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {data.cartoes.map((c) => (
            <button key={c.accountId} type="button" onClick={() => { setCardId(c.accountId); setSelected(null) }}
              className={cn('rounded-xl border px-3 py-1.5 text-sm', c.accountId === card.accountId ? 'border-brand text-fg' : 'border-edge text-fg-muted hover:text-fg')}>{c.nome}</button>
          ))}
        </div>
      )}

      {!data.configurado ? (
        <Panel icon={Settings2} eyebrow={card.nome} title="Quando a fatura fecha e vence?">
          <p className="mb-3 text-sm text-fg-muted">Com esses dois dias o Flux separa cada compra na fatura certa. No app do Nubank: Cartão › Fatura atual mostra “fecha em” e “vence em”.</p>
          {config}
        </Panel>
      ) : (
        <>
          <Kpis data={data} format={format} />

          <Panel className="mt-4" icon={ListOrdered} eyebrow={card.nome} title="Faturas mês a mês"
            action={<button type="button" onClick={() => setShowConfig((v) => !v)} className="rounded-lg border border-edge px-2.5 py-1 text-xs text-fg-muted hover:text-fg">Ajustar cartão</button>}>
            {showConfig && <div className="mb-5 rounded-xl border border-edge bg-surface-raised p-3">{config}</div>}
            <Timeline faturas={data.faturas!} selected={selected} onSelect={setSelected} format={format} />
          </Panel>

          {invoice && (
            <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3 xl:gap-6">
              <InvoiceDetail className="xl:col-span-2" invoice={invoice} card={card} contas={contas} format={format}
                onPaid={async (msg) => { setNotice(msg); await load(cardId) }} onError={setError} />
              <div className="flex min-w-0 flex-col gap-4 xl:gap-6">
                <Panel icon={PieChart} eyebrow="Nesta fatura" title="O que mais pesa">
                  <Bars format={format} items={invoice.categorias.map((c) => ({ label: c.categoria, value: c.total, note: `${c.percentual}%` }))} />
                </Panel>
                <Panel icon={Store} eyebrow="Nesta fatura" title="Onde mais gastou">
                  <Bars format={format} items={invoice.lojas.map((l) => ({ label: l.nome, value: l.total, note: `${l.vezes}x` }))} />
                </Panel>
              </div>
            </div>
          )}

          <Panel className="mt-4" icon={PieChart} eyebrow="Últimas 3 faturas" title="Para onde vai o cartão">
            <Bars format={format} items={(data.resumo?.pesoUltimas3 ?? []).map((c) => ({ label: c.categoria, value: c.total, note: `${c.percentual}%` }))} />
          </Panel>
        </>
      )}

      {others.length === 0 && data.configurado && (
        <p className="mt-4 text-xs text-fg-muted">Tem outro cartão? Crie uma conta para ele (pelo Telegram: /add NomeDoCartao 0) e marque em “Ajustar cartão” › outro cartão.</p>
      )}
    </main>
  )
}

function Header() {
  return <PageHeader eyebrow="Cartão de crédito" title="Faturas" subtitle="Cada fatura com o total, o que mais pesa e quando fecha e vence. Pagar a fatura não conta como gasto de novo." />
}

function Kpis({ data, format }: { data: InvoicesData; format: (v: number) => string }) {
  const r = data.resumo!
  const atual = r.atual
  const aPagar = r.aPagar.reduce((s, f) => s + f.restante, 0)
  const proxima = r.aPagar[0]
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Fatura atual (aberta)" value={atual ? format(atual.total) : '—'}
        hint={atual ? `fecha em ${atual.diasParaFechar} dia${atual.diasParaFechar === 1 ? '' : 's'} · vence ${dayMonth(atual.vencimento)}` : undefined} />
      <Stat label="A pagar agora" value={format(aPagar)} tone={r.aPagar.some((f) => f.status === 'atrasada') ? 'bad' : undefined}
        hint={proxima ? `${proxima.status === 'atrasada' ? 'venceu' : 'vence'} ${dateBr(proxima.vencimento)}` : 'nenhuma fatura fechada em aberto'} />
      <Stat label="Média das faturas" value={r.media != null ? format(r.media) : '—'} hint="últimas 6 fechadas" />
      <Stat label="Dívida no cartão" value={format(data.cartao!.divida)}
        hint={r.limiteUsado != null ? `${r.limiteUsado}% do limite` : 'inclui parcelas futuras'} tone={r.limiteUsado != null && r.limiteUsado >= 80 ? 'bad' : undefined} />
    </div>
  )
}

/** Barras verticais clicáveis, uma por fatura. */
function Timeline({ faturas, selected, onSelect, format }: { faturas: Invoice[]; selected: string | null; onSelect: (id: string) => void; format: (v: number) => string }) {
  if (faturas.length === 0) return <Empty>Ainda não há compras neste cartão.</Empty>
  const ultimas = faturas.slice(-12)
  const max = Math.max(1, ...ultimas.map((f) => f.total))
  return (
    <div className="overflow-x-auto pb-1">
      <div className="flex min-w-max items-end gap-2">
        {ultimas.map((f) => (
          <button key={f.id} type="button" onClick={() => onSelect(f.id)} title={`${f.mes}: ${format(f.total)}`}
            className={cn('flex w-16 flex-col items-center gap-1.5 rounded-xl px-1 pb-1.5 pt-2 transition-colors', f.id === selected ? 'bg-surface-raised' : 'hover:bg-surface-raised/60')}>
            <span className="whitespace-nowrap font-mono text-[10px] tabular-nums text-fg-muted">{format(f.total).replace('R$ ', '')}</span>
            <div className="flex h-28 w-8 items-end rounded-md bg-surface-raised">
              <div className={cn('w-full rounded-md', f.status === 'atrasada' ? 'bg-negative' : f.status === 'futura' ? 'bg-edge' : f.status === 'aberta' ? 'bg-brand' : 'bg-data')}
                style={{ height: `${Math.max(f.total > 0 ? 4 : 0, (f.total / max) * 100)}%` }} />
            </div>
            <span className="text-xs capitalize text-fg">{f.mes.slice(0, 3)}</span>
            <span className="text-[10px] text-fg-muted">{f.mes.slice(-4)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function InvoiceDetail({ invoice: f, card, contas, format, onPaid, onError, className }: {
  invoice: Invoice; card: CardConfig; contas: Account[]; format: (v: number) => string
  onPaid: (msg: string) => Promise<void>; onError: (m: string) => void; className?: string
}) {
  const pagaveis = contas.filter((c) => c.kind === 'conta')
  const [from, setFrom] = useState<number>(card.pagaCom ?? pagaveis[0]?.accountId ?? 0)
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setAmount(f.restante > 0 ? f.restante.toFixed(2).replace('.', ',') : '') }, [f.id, f.restante])
  const st = STATUS[f.status]

  async function pay() {
    setBusy(true)
    try {
      const r = await invoicesApi.pay({ cardId: card.accountId, fromAccountId: from, amount })
      await onPaid(`Pagamento registrado: ${r.mensagem}.`)
    } catch (e) {
      onError(e instanceof ApiError && e.detail ? e.detail : 'Não foi possível registrar o pagamento.')
    } finally { setBusy(false) }
  }

  return (
    <Panel className={className} icon={CalendarClock} eyebrow={`Fatura de ${f.mes}`} title={format(f.total)}
      action={<span className={cn('rounded-full border px-2.5 py-0.5 text-xs', st.cls)}>{st.label}</span>}>
      <div className="grid grid-cols-2 gap-x-3 gap-y-3 text-sm sm:grid-cols-4">
        <Info label="Compras de" value={`${dayMonth(f.inicio)} a ${dayMonth(f.fechamento)}`} />
        <Info label="Vence" value={dateBr(f.vencimento)} />
        <Info label="Pago" value={format(f.pago)} />
        <Info label="Falta pagar" value={format(f.restante)} strong={f.restante > 0} />
      </div>
      {f.variacao != null && (
        <p className="mt-3 text-xs text-fg-muted">{f.variacao > 0 ? `${f.variacao}% maior` : f.variacao < 0 ? `${Math.abs(f.variacao)}% menor` : 'igual'} que a fatura anterior.</p>
      )}

      {f.restante > 0 && f.status !== 'futura' && (
        <form className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-edge bg-surface-raised p-3"
          onSubmit={(e) => { e.preventDefault(); if (!busy) void pay() }}>
          <Wallet className="size-4 text-fg-muted" />
          <span className="text-sm text-fg">Paguei</span>
          <input aria-label="Valor pago" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={cn(inputClass, 'w-28')} />
          <span className="text-sm text-fg">da conta</span>
          <select aria-label="Conta de onde saiu o pagamento" value={from} onChange={(e) => setFrom(Number(e.target.value))} className={inputClass}>
            {pagaveis.map((c) => <option key={c.accountId} value={c.accountId}>{c.description}</option>)}
          </select>
          <button type="submit" disabled={busy || !amount.trim() || !from} className="flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-sm font-medium text-background disabled:opacity-50">
            <Check className="size-4" /> Registrar pagamento
          </button>
        </form>
      )}

      <h3 className="mb-2 mt-5 text-xs font-medium uppercase tracking-wide text-fg-muted">Lançamentos ({f.itens.length})</h3>
      {f.itens.length === 0 ? <Empty>Nenhuma compra nesta fatura ainda.</Empty> : (
        <ul className="divide-y divide-edge rounded-xl border border-edge">
          {f.itens.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <div className="min-w-0">
                <div className="truncate text-fg">{i.descricao}</div>
                <div className="text-xs text-fg-muted">{dayMonth(i.data)} · {i.categoria}{i.tipo === 'estorno' ? ' · estorno' : ''}</div>
              </div>
              <span className={cn('whitespace-nowrap font-mono text-sm tabular-nums', i.tipo === 'estorno' ? 'text-data' : 'text-fg')}>{i.tipo === 'estorno' ? '−' : ''}{format(i.valor)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function Info({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className={cn('whitespace-nowrap tabular-nums', strong ? 'font-semibold text-fg' : 'text-fg')}>{value}</div>
    </div>
  )
}

function MarkCard({ contas, onSave }: { contas: Account[]; onSave: (accountId: number, nome: string) => void }) {
  const opcoes = contas.filter((c) => c.kind === 'conta' || c.kind === 'cartao')
  const [id, setId] = useState<number>(opcoes[0]?.accountId ?? 0)
  return (
    <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); const c = contas.find((x) => x.accountId === id); if (c) onSave(c.accountId, c.description) }}>
      <select aria-label="Conta do cartão" value={id} onChange={(e) => setId(Number(e.target.value))} className={cn(inputClass, 'flex-1')}>
        {opcoes.map((c) => <option key={c.accountId} value={c.accountId}>{c.description}</option>)}
      </select>
      <button type="submit" disabled={!id} className="rounded-xl bg-brand px-3 py-2 text-sm font-medium text-background disabled:opacity-50">É o cartão</button>
    </form>
  )
}

function CardForm({ card, contas, onSave, onCancel }: { card: CardConfig; contas: Account[]; onSave: (c: Partial<CardConfig>) => void; onCancel?: () => void }) {
  const [fechamento, setFechamento] = useState(card.fechamento ? String(card.fechamento) : '')
  const [vencimento, setVencimento] = useState(card.vencimento ? String(card.vencimento) : '')
  const [limite, setLimite] = useState(card.limite ? String(card.limite).replace('.', ',') : '')
  const [carteira, setCarteira] = useState((card.carteira ?? []).join(', '))
  const [pagaCom, setPagaCom] = useState<number | ''>(card.pagaCom ?? '')
  const okDia = (v: string) => /^\d{1,2}$/.test(v) && Number(v) >= 1 && Number(v) <= 31
  const valid = okDia(fechamento) && okDia(vencimento) && (limite.trim() === '' || Number(limite.replace(/\./g, '').replace(',', '.')) > 0)
  return (
    <form className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" onSubmit={(e) => {
      e.preventDefault()
      if (!valid) return
      onSave({ ...card, fechamento: Number(fechamento), vencimento: Number(vencimento),
        limite: limite.trim() ? Number(limite.replace(/\./g, '').replace(',', '.')) : null,
        carteira: carteira.split(',').map((s) => s.trim()).filter(Boolean), pagaCom: pagaCom === '' ? null : pagaCom })
    }}>
      <Field label="Dia que fecha"><input inputMode="numeric" placeholder="ex.: 2" value={fechamento} onChange={(e) => setFechamento(e.target.value)} className={inputClass} /></Field>
      <Field label="Dia que vence"><input inputMode="numeric" placeholder="ex.: 9" value={vencimento} onChange={(e) => setVencimento(e.target.value)} className={inputClass} /></Field>
      <Field label="Limite (opcional)"><input inputMode="decimal" placeholder="R$" value={limite} onChange={(e) => setLimite(e.target.value)} className={inputClass} /></Field>
      <Field label="Paga com a conta">
        <select value={pagaCom} onChange={(e) => setPagaCom(e.target.value === '' ? '' : Number(e.target.value))} className={inputClass}>
          <option value="">—</option>
          {contas.filter((c) => c.kind === 'conta').map((c) => <option key={c.accountId} value={c.accountId}>{c.description}</option>)}
        </select>
      </Field>
      <Field label="Nome na Carteira (Apple Pay)"><input placeholder="nubank" value={carteira} onChange={(e) => setCarteira(e.target.value)} className={inputClass} /></Field>
      <div className="col-span-2 flex items-center gap-2 sm:col-span-3 lg:col-span-5">
        <button type="submit" disabled={!valid} className="flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-sm font-medium text-background disabled:opacity-50"><Check className="size-4" /> Salvar</button>
        {onCancel && <button type="button" onClick={onCancel} className="rounded-xl border border-edge px-3 py-2 text-sm text-fg-muted hover:text-fg">Cancelar</button>}
        <span className="text-xs text-fg-muted">Compras pelo Apple Pay com esse nome na Carteira entram direto no cartão.</span>
      </div>
    </form>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">{label}{children}</label>
}
