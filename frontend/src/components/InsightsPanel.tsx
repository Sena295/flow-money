import { useEffect, useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronUp, Info, Sparkles, Siren } from 'lucide-react'
import { aiApi, type Insights } from '@/lib/api'
import { useCurrency } from '@/contexts/CurrencyContext'
import { cn, maskMoney } from '@/lib/utils'
import { RichText } from '@/components/RichText'

const LEVEL = {
  info: { icon: Info, cls: 'border-edge text-fg-muted' },
  warn: { icon: AlertTriangle, cls: 'border-amber-500/40 bg-amber-500/10 text-amber-400' },
  danger: { icon: Siren, cls: 'border-negative/40 bg-negative/10 text-negative' },
} as const

/** Gasto diário sugerido (VR cai dia 1, gasto seg–qui), alertas e dica da IA. */
export function InsightsPanel({ className }: { className?: string }) {
  const { format, valuesVisible } = useCurrency()
  const [data, setData] = useState<Insights | null>(null)
  const [failed, setFailed] = useState(false)
  // Recolhido ou aberto: lembra a escolha neste aparelho.
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem('flux.insights.open') === '1' } catch { return false }
  })
  function toggle() {
    setOpen((o) => {
      try { localStorage.setItem('flux.insights.open', o ? '0' : '1') } catch { /* sem armazenamento */ }
      return !o
    })
  }

  useEffect(() => {
    aiApi.insights().then(setData).catch(() => setFailed(true))
  }, [])

  if (failed) return null
  if (!data) return <div className={cn('rounded-xl border border-edge p-4 text-sm text-fg-muted', className)}>Calculando insights…</div>

  const money = (v: number | null) => (v == null ? '—' : format(v))
  return (
    <section className={cn('rounded-xl border border-edge bg-surface/40 p-4', className)}>
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-2 text-left text-sm font-medium text-fg">
        <Sparkles className="size-4 shrink-0 text-brand" /> Hoje
        {!open && (
          <span className="min-w-0 flex-1 truncate font-normal text-fg-muted">
            · {data.isSpendingDay ? `pode gastar ${money(data.vrDailySuggested)} (VR)` : `livre ≈ ${money(data.freeDailySuggested)}/dia`}
            {data.alerts.length > 0 && ` · ${data.alerts.length} alerta${data.alerts.length > 1 ? 's' : ''}`}
          </span>
        )}
        <span className="ml-auto text-fg-muted">{open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}</span>
      </button>
      {open && <div className="mt-3">
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 lg:grid-cols-4">
        <Stat
          label={data.isSpendingDay ? 'Pode gastar hoje (VR)' : 'Hoje não é dia de VR'}
          value={money(data.vrDailySuggested)}
          hint={`${data.vrSpendingDaysLeft} dias de gasto (seg–qui) até ${data.nextBenefitDate.split('-').reverse().join('/')} · dias seguintes: ${money(data.vrDailyNextDays)}`}
        />
        <Stat label="Saldo do VR" value={money(data.vrBalance)} hint={`gasto hoje ${money(data.vrSpentToday)}`} />
        <Stat label="Dinheiro livre" value={money(data.freeBalance)} hint={`≈ ${money(data.freeDailySuggested)} por dia`} />
        <Stat label="Mês até agora" value={money(data.monthIncome - data.monthExpense)} hint={`entrou ${money(data.monthIncome)} · saiu ${money(data.monthExpense)}`} />
      </div>
      {data.alerts.length > 0 && (
        <ul className="mt-3 space-y-2">
          {data.alerts.map((a) => {
            const L = LEVEL[a.level] ?? LEVEL.info
            return (
              <li key={a.title} className={cn('flex gap-2 rounded-lg border px-3 py-2 text-sm', L.cls)}>
                <L.icon className="mt-0.5 size-4 shrink-0" />
                <span><strong>{a.title}.</strong> {maskMoney(a.text, !valuesVisible)}</span>
              </li>
            )
          })}
        </ul>
      )}
      {data.advice && <RichText text={data.advice} className="mt-3 space-y-1 text-sm text-fg" />}
      </div>}
    </section>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div>
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="text-xl font-semibold text-fg">{value}</div>
      <div className="text-xs text-fg-muted">{hint}</div>
    </div>
  )
}
