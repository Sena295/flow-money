import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, CalendarClock, Check, Plus, Repeat, Target, Trash2, TrendingDown, Wallet } from 'lucide-react'
import { ApiError, categoriesApi, radarApi, settingsApi, type AppSettings, type RadarData } from '@/lib/api'
import { useCurrency } from '@/contexts/CurrencyContext'
import { cn } from '@/lib/utils'

const inputClass =
  'min-w-0 rounded-xl border border-edge bg-surface px-3 py-2 text-sm text-fg outline-none [color-scheme:dark] focus:border-brand'

function dateBr(iso: string): string {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

/** Central de monitoramento: previsão, orçamentos, fixos, anomalias, metas e agenda. */
export function Radar() {
  const { format } = useCurrency()
  const [radar, setRadar] = useState<RadarData | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [categories, setCategories] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [r, s, c] = await Promise.all([radarApi.get(), settingsApi.get(), categoriesApi.list()])
      setRadar(r); setSettings(s); setCategories(c); setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar a central')
    }
  }, [])

  useEffect(() => { void load() }, [load])

  async function save(patch: Partial<AppSettings>) {
    try {
      setSettings(await settingsApi.update(patch))
      setRadar(await radarApi.get())
      setError(null)
    } catch (e) {
      setError(e instanceof ApiError && e.detail ? e.detail : 'Não foi possível salvar.')
    }
  }

  if (!radar || !settings) {
    return (
      <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8 lg:py-8">
        <Header />
        {error ? <p className="text-sm text-negative">{error}</p> : <p className="text-sm text-fg-muted">Carregando a central…</p>}
      </main>
    )
  }

  const p = radar.previsao
  const withIncome = p.saldo_livre_previsto_fim_do_mes_com_renda_media
  const without = p.saldo_livre_previsto_fim_do_mes_sem_novas_entradas

  return (
    <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      <Header />
      {error && <div className="mb-4 rounded-xl border border-negative/40 bg-negative/10 px-4 py-3 text-sm text-negative">{error}</div>}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3 xl:gap-6">
        {/* Previsão */}
        <Card className="xl:col-span-2" icon={TrendingDown} eyebrow="Previsão" title="Como o mês deve fechar">
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 lg:grid-cols-4">
            <Num label="Saldo livre hoje" value={format(p.saldo_livre)} />
            <Num label="Ritmo de gasto" value={`${format(p.ritmo_diario_30d)}/dia`} hint="média dos últimos 30 dias" />
            <Num label="Renda média" value={format(p.renda_media_mensal_3m)} hint="3 últimos meses" />
            <Num label="Entrou no mês" value={format(p.entrada_no_mes)} hint={`gasto no mês ${format(p.gasto_no_mes)}`} />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Scenario label="Sem novas entradas" value={format(without)} bad={without < 0}
              note={p.data_prevista_zerar ? `Saldo livre acaba em ${dateBr(p.data_prevista_zerar)} no ritmo atual.` : 'Sem gasto recente para projetar.'} />
            <Scenario label="Com a renda média chegando" value={format(withIncome)} bad={withIncome < 0}
              note={`Fim do mês em ${p.dias_restantes_no_mes} dias. Considera o que ainda falta da renda média.`} />
          </div>
        </Card>

        {/* Agenda */}
        <Card icon={CalendarClock} eyebrow="Próximos 14 dias" title="Agenda">
          {radar.agenda.length === 0 ? (
            <Empty>Nada previsto nos próximos 14 dias.</Empty>
          ) : (
            <ul className="space-y-2">
              {radar.agenda.map((e, i) => (
                <li key={i} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    <span className="mr-2 font-mono text-xs text-fg-muted">{dateBr(e.data).slice(0, 5)}</span>
                    <span className="text-fg">{e.titulo.replace(/^PIX QR Code payment to /, '')}</span>
                  </span>
                  {e.valor != null && <span className="whitespace-nowrap font-mono text-sm tabular-nums text-fg-muted">{format(e.valor)}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Orçamentos */}
        <Card className="xl:col-span-2" icon={Wallet} eyebrow="Orçamentos" title="Limite por categoria no mês">
          {radar.orcamentos.length === 0 && <Empty>Nenhum orçamento ainda. Defina um limite abaixo ou peça à IA.</Empty>}
          <ul className="space-y-4">
            {radar.orcamentos.map((b) => (
              <li key={b.categoria}>
                <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                  <span className="text-fg">{b.categoria}</span>
                  <span className="flex items-center gap-2 whitespace-nowrap font-mono text-xs tabular-nums text-fg-muted">
                    {format(b.gasto)} de {format(b.limite)}
                    <button type="button" aria-label={`Remover orçamento de ${b.categoria}`} title="Remover"
                      onClick={() => { const next = { ...settings.budgets }; delete next[b.categoria]; void save({ budgets: next }) }}
                      className="text-fg-muted transition-colors hover:text-negative"><Trash2 className="size-3.5" /></button>
                  </span>
                </div>
                <Meter percent={b.percentual} status={b.situacao} />
                <p className="mt-1 text-xs text-fg-muted">
                  {b.situacao === 'estourado' ? `Estourou em ${format(b.gasto - b.limite)}.`
                    : b.situacao === 'vai_estourar' ? `No ritmo atual fecha em ${format(b.previsto_no_mes)}, acima do limite.`
                    : `Restam ${format(b.restante)}.`}
                </p>
              </li>
            ))}
          </ul>
          <BudgetForm categories={categories} onAdd={(cat, limit) => void save({ budgets: { ...settings.budgets, [cat]: limit } })} />
        </Card>

        {/* VR */}
        <Card icon={Wallet} eyebrow="Vale-refeição" title="Crédito do VR">
          <p className="mb-3 text-sm text-fg-muted">Quanto cai todo dia 1. Com isso o gasto diário sugerido e a IA calculam qualquer prazo corretamente.</p>
          <VrForm current={settings.vrCredit} onSave={(v) => void save({ vrCredit: v })} />
        </Card>

        {/* Assinaturas */}
        <Card className="xl:col-span-2" icon={Repeat} eyebrow="Fixos detectados" title="Assinaturas e contas recorrentes">
          {radar.assinaturas.length === 0 ? (
            <Empty>Nenhum gasto fixo detectado nos últimos 6 meses.</Empty>
          ) : (
            <>
              <ul className="divide-y divide-edge/60">
                {radar.assinaturas.map((s) => (
                  <li key={s.nome} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate text-fg">{s.nome.replace(/^PIX QR Code payment to |^Transferência enviada pelo Pix /, '')}</span>
                      <span className="text-xs text-fg-muted">
                        {s.categoria} · {s.meses_com_cobranca} meses · próxima ~{dateBr(s.proxima_prevista).slice(0, 5)}
                        {s.atrasada && <span className="ml-2 text-amber-400">sem cobrança recente</span>}
                      </span>
                    </span>
                    <span className="whitespace-nowrap font-mono tabular-nums text-fg">{format(s.valor)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-fg-muted">Compromisso mensal estimado: <strong className="font-mono text-fg">{format(radar.compromissos_mensais)}</strong></p>
            </>
          )}
        </Card>

        {/* Maiores gastos */}
        <Card icon={TrendingDown} eyebrow="Últimos 30 dias" title="Para onde foi">
          <RankedBars items={radar.maiores_gastos_30d.map((m) => ({ label: m.nome.replace(/^PIX QR Code payment to /, ''), value: m.total, note: `${m.vezes}x` }))} format={format} />
        </Card>

        {/* Fora do padrão */}
        <Card className="xl:col-span-2" icon={AlertTriangle} eyebrow="Atenção" title="Fora do padrão (30 dias)">
          {radar.fora_do_padrao.length === 0 ? (
            <Empty>Nada estranho: nenhum valor muito acima do normal e nenhuma cobrança duplicada.</Empty>
          ) : (
            <ul className="space-y-2">
              {radar.fora_do_padrao.map((a, i) => (
                <li key={i} className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate text-fg">{a.descricao.replace(/^PIX QR Code payment to /, '')}</span>
                    <span className="whitespace-nowrap font-mono tabular-nums text-fg">{format(a.valor)}</span>
                  </div>
                  <p className="text-xs text-amber-300">{dateBr(a.data).slice(0, 5)} · {a.categoria} · {a.motivo}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Metas */}
        <Card icon={Target} eyebrow="Metas" title="O que você quer juntar">
          {radar.metas.length === 0 && <Empty>Nenhuma meta. Crie a primeira abaixo.</Empty>}
          <ul className="space-y-4">
            {radar.metas.map((m) => (
              <li key={m.id}>
                <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate text-fg">{m.nome}</span>
                  <span className="flex items-center gap-2 whitespace-nowrap font-mono text-xs tabular-nums text-fg-muted">
                    {format(m.guardado)} / {format(m.alvo)}
                    <button type="button" aria-label={`Remover meta ${m.nome}`} title="Remover"
                      onClick={() => void save({ goals: settings.goals.filter((g) => g.id !== m.id) })}
                      className="hover:text-negative"><Trash2 className="size-3.5" /></button>
                  </span>
                </div>
                <Meter percent={m.percentual} status="ok" />
                <div className="mt-1.5 flex items-center justify-between gap-3 text-xs text-fg-muted">
                  <span>{m.prazo ? `até ${dateBr(m.prazo)} · guardar ${format(m.guardar_por_mes ?? 0)}/mês` : `${m.percentual}%`}</span>
                  <SavedEditor value={m.guardado} onSave={(v) => void save({ goals: settings.goals.map((g) => (g.id === m.id ? { ...g, saved: v } : g)) })} />
                </div>
              </li>
            ))}
          </ul>
          <GoalForm onAdd={(g) => void save({ goals: [...settings.goals, { id: '', ...g }] })} />
        </Card>
      </div>
    </main>
  )
}

function Header() {
  return (
    <header className="mb-6 flex flex-col gap-1">
      <span className="eyebrow text-brand">Monitoramento</span>
      <h1 className="font-serif text-3xl font-semibold tracking-tight text-fg sm:text-4xl">Central</h1>
      <p className="text-sm text-fg-muted">Previsão, orçamentos, gastos fixos, alertas, metas e agenda num lugar só.</p>
    </header>
  )
}

function Card({ icon: Icon, eyebrow, title, children, className }: {
  icon: typeof Wallet; eyebrow: string; title: string; children: ReactNode; className?: string
}) {
  return (
    <section className={cn('rounded-2xl border border-edge bg-surface p-4 sm:p-6', className)}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="eyebrow text-brand">{eyebrow}</span>
          <h2 className="font-serif text-xl font-semibold tracking-tight text-fg sm:text-2xl">{title}</h2>
        </div>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-raised text-fg-muted"><Icon className="size-4" strokeWidth={1.8} /></span>
      </div>
      {children}
    </section>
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

function Scenario({ label, value, note, bad }: { label: string; value: string; note: string; bad: boolean }) {
  return (
    <div className={cn('rounded-xl border px-4 py-3', bad ? 'border-negative/40 bg-negative/10' : 'border-edge bg-surface-raised')}>
      <div className="text-xs text-fg-muted">{label}</div>
      <div className={cn('whitespace-nowrap font-rounded text-xl font-bold tabular-nums', bad ? 'text-negative' : 'text-fg')}>{value}</div>
      <p className="mt-1 text-xs text-fg-muted">{note}</p>
    </div>
  )
}

const STATUS_FILL = { ok: 'bg-data', atencao: 'bg-amber-400', vai_estourar: 'bg-amber-500', estourado: 'bg-negative' } as const

/** Medidor: faixa clara do mesmo tom; a cor do preenchimento carrega a gravidade. */
function Meter({ percent, status }: { percent: number; status: keyof typeof STATUS_FILL }) {
  return (
    <div className="h-2 rounded-full bg-surface-raised" role="progressbar" aria-valuenow={Math.min(percent, 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn('h-full rounded-full', STATUS_FILL[status])} style={{ width: `${Math.min(Math.max(percent, percent > 0 ? 2 : 0), 100)}%` }} />
    </div>
  )
}

function RankedBars({ items, format }: { items: { label: string; value: number; note: string }[]; format: (v: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  if (items.length === 0) return <Empty>Sem gastos nos últimos 30 dias.</Empty>
  return (
    <ul className="space-y-3">
      {items.map((i) => (
        <li key={i.label}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-fg">{i.label}</span>
            <span className="whitespace-nowrap font-mono text-xs tabular-nums text-fg-muted">{format(i.value)} · {i.note}</span>
          </div>
          <div className="h-1.5 rounded-full bg-surface-raised"><div className="h-full rounded-full bg-data" style={{ width: `${(i.value / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-edge px-4 py-6 text-center text-sm text-fg-muted">{children}</p>
}

function BudgetForm({ categories, onAdd }: { categories: string[]; onAdd: (cat: string, limit: number) => void }) {
  const [cat, setCat] = useState('')
  const [limit, setLimit] = useState('')
  const value = Number(limit.replace(',', '.'))
  return (
    <form className="mt-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (cat && value > 0) { onAdd(cat, value); setCat(''); setLimit('') } }}>
      <select aria-label="Categoria" value={cat} onChange={(e) => setCat(e.target.value)} className={cn(inputClass, 'flex-1')}>
        <option value="">Categoria…</option>
        {categories.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <input aria-label="Limite mensal" inputMode="decimal" placeholder="Limite R$" value={limit} onChange={(e) => setLimit(e.target.value)} className={cn(inputClass, 'w-28')} />
      <button type="submit" disabled={!cat || !(value > 0)} className="flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-sm font-medium text-background disabled:opacity-50"><Plus className="size-4" /> Definir</button>
    </form>
  )
}

function VrForm({ current, onSave }: { current: number | null; onSave: (v: number | null) => void }) {
  const [v, setV] = useState(current != null ? String(current).replace('.', ',') : '')
  const value = Number(v.replace(',', '.'))
  return (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); onSave(v.trim() === '' ? null : value) }}>
      <input aria-label="Crédito mensal do VR" inputMode="decimal" placeholder="Ex.: 600,00" value={v} onChange={(e) => setV(e.target.value)} className={cn(inputClass, 'flex-1')} />
      <button type="submit" disabled={v.trim() !== '' && !(value > 0)} className="flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-sm font-medium text-background disabled:opacity-50"><Check className="size-4" /> Salvar</button>
    </form>
  )
}

function SavedEditor({ value, onSave }: { value: number; onSave: (v: number) => void }) {
  const [v, setV] = useState('')
  const n = Number(v.replace(',', '.'))
  return (
    <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); if (v !== '' && n >= 0) { onSave(n); setV('') } }}>
      <input aria-label="Novo valor guardado" inputMode="decimal" placeholder={`Guardado: ${value}`} value={v} onChange={(e) => setV(e.target.value)} className="w-28 rounded-lg border border-edge bg-surface px-2 py-1 text-xs text-fg outline-none focus:border-brand" />
      <button type="submit" aria-label="Atualizar valor guardado" className="rounded-lg border border-edge px-2 py-1 text-xs hover:text-fg"><Check className="size-3.5" /></button>
    </form>
  )
}

function GoalForm({ onAdd }: { onAdd: (g: { name: string; target: number; saved: number; deadline?: string }) => void }) {
  const [name, setName] = useState('')
  const [target, setTarget] = useState('')
  const [deadline, setDeadline] = useState('')
  const t = Number(target.replace(',', '.'))
  return (
    <form className="mt-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim() && t > 0) { onAdd({ name: name.trim(), target: t, saved: 0, deadline: deadline || undefined }); setName(''); setTarget(''); setDeadline('') } }}>
      <input aria-label="Nome da meta" placeholder="Nome (ex.: Reserva)" value={name} onChange={(e) => setName(e.target.value)} className={cn(inputClass, 'flex-1 basis-40')} />
      <input aria-label="Valor da meta" inputMode="decimal" placeholder="Alvo R$" value={target} onChange={(e) => setTarget(e.target.value)} className={cn(inputClass, 'w-28')} />
      <input aria-label="Prazo da meta" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={cn(inputClass, 'w-40')} />
      <button type="submit" disabled={!name.trim() || !(t > 0)} className="flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-sm font-medium text-background disabled:opacity-50"><Plus className="size-4" /> Criar meta</button>
    </form>
  )
}
