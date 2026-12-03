import { useMemo, useState } from 'react'
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ReferenceDot, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { Clock } from 'lucide-react'
import type { DateRange, TimeSeriesPoint } from '@/lib/types'
import { CHART } from '@/lib/chartColors'
import { useCurrency } from '@/contexts/CurrencyContext'
import { AXIS_PROPS, AXIS_TICK, Segmented, StatStrip, TipCard, compactMoney, shortDay, shortMonth } from '@/lib/chartUi'

interface BalanceHistoryChartProps {
  data?: TimeSeriesPoint[]
  loading?: boolean
  range?: DateRange
  currentBalance?: number
}

interface DayPoint {
  date: string
  income: number
  expense: number
  balance: number
  moved: boolean
}

function ymd(d: Date): string {
  // Sem toISOString: em fusos negativos ele volta a data para o dia anterior.
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Um ponto por dia do período; o saldo parte de (saldo atual − movimento do período). */
function buildDays(data: TimeSeriesPoint[], range?: DateRange, currentBalance?: number): { start: number; days: DayPoint[] } {
  const totalNet = data.reduce((s, p) => s + p.net, 0)
  const start = currentBalance != null ? currentBalance - totalNet : 0
  const lookup = new Map(data.map((p) => [p.date, p]))
  const days: DayPoint[] = []
  let running = start
  if (!range) {
    for (const p of data) {
      running += p.net
      days.push({ date: p.date, income: p.income, expense: p.expense, balance: running, moved: p.income !== 0 || p.expense !== 0 })
    }
    return { start, days }
  }
  const cursor = new Date(`${range.startDate}T00:00:00`)
  const end = new Date(`${range.endDate}T00:00:00`)
  while (cursor <= end) {
    const key = ymd(cursor)
    const p = lookup.get(key)
    if (p) running += p.net
    days.push({ date: key, income: p?.income ?? 0, expense: p?.expense ?? 0, balance: running, moved: !!p && (p.income !== 0 || p.expense !== 0) })
    cursor.setDate(cursor.getDate() + 1)
  }
  return { start, days }
}

/** Começo, fim e poucos marcos no meio: o eixo nunca vira um borrão de datas. */
function pickTicks(days: DayPoint[], max: number): string[] {
  if (days.length <= max) return days.map((d) => d.date)
  const last = days.length - 1
  return Array.from({ length: max }, (_, i) => days[Math.round((i * last) / (max - 1))].date)
    .filter((d, i, all) => all.indexOf(d) === i)
}

/** Eixo Y justo ao que existe, com limites em números redondos (sem começar do zero e achatar a linha). */
function paddedDomain(values: number[]): [number, number] {
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(max - min, Math.abs(max) * 0.1, 1)
  const raw = (span * 1.25) / 3
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag
  return [Math.floor((min - span * 0.08) / step) * step, Math.ceil((max + span * 0.08) / step) * step]
}

/** Períodos longos: um ponto por semana (saldo do fim da semana), senão a linha vira serrilhado. */
function weekly(days: DayPoint[]): DayPoint[] {
  const out: DayPoint[] = []
  for (let i = 0; i < days.length; i += 7) {
    const week = days.slice(i, i + 7)
    const last = week[week.length - 1]
    out.push({
      date: last.date,
      income: week.reduce((s, d) => s + d.income, 0),
      expense: week.reduce((s, d) => s + d.expense, 0),
      balance: last.balance,
      moved: week.some((d) => d.moved),
    })
  }
  return out
}

function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00`)
  d.setDate(d.getDate() - 1)
  return ymd(d)
}

export function BalanceHistoryChart({ data = [], loading = false, range, currentBalance }: BalanceHistoryChartProps) {
  const { format } = useCurrency()
  const [view, setView] = useState<'saldo' | 'dia'>('saldo')
  const { start, days } = useMemo(() => buildDays(data, range, currentBalance), [data, range, currentBalance])

  const movedDays = useMemo(() => days.filter((d) => d.moved), [days])
  const end = days.length ? days[days.length - 1].balance : 0
  const delta = end - start
  // Linha do saldo: parte do saldo inicial (dia anterior) para o degrau da 1ª movimentação aparecer;
  // acima de ~4 meses vira um ponto por semana.
  const line = useMemo(() => {
    const base = days.length > 120 ? weekly(days) : days
    if (days.length === 0) return base
    return [{ date: dayBefore(days[0].date), income: 0, expense: 0, balance: start, moved: false }, ...base]
  }, [days, start])
  const showDots = line.filter((d) => d.moved).length <= 45
  const ticks = useMemo(() => pickTicks(line.slice(1), 5), [line])
  const domain = useMemo(() => paddedDomain([start, ...days.map((d) => d.balance)]), [start, days])

  return (
    <section className="flex h-full flex-col gap-4 rounded-2xl border border-edge bg-surface p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="eyebrow text-brand">Fluxo no tempo</span>
          <h2 className="font-serif text-2xl font-semibold tracking-tight text-fg">Histórico de saldo</h2>
        </div>
        <Segmented
          value={view}
          onChange={setView}
          options={[{ value: 'saldo', label: 'Saldo' }, { value: 'dia', label: 'Dia a dia' }]}
        />
      </div>

      {days.length === 0 ? (
        <WaitingBackend loading={loading} height="flex-1 min-h-32" />
      ) : (
        <>
          <StatStrip
            items={[
              { label: 'Início', value: format(start) },
              { label: 'Fim', value: format(end) },
              { label: 'Variação', value: `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${format(Math.abs(delta))}`, tone: delta < 0 ? 'neg' : undefined },
            ]}
          />

          <div className="relative min-h-52 flex-1">
            {movedDays.length === 0 && (
              <p className="pointer-events-none absolute inset-x-0 top-2 z-10 text-center text-xs text-fg-muted">
                Sem movimentações neste período: o saldo ficou parado.
              </p>
            )}

            {view === 'saldo' ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={line} margin={{ top: 14, right: 16, bottom: 0, left: 0 }}>
                  <defs>
                    <linearGradient id="bal-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={CHART.income} stopOpacity={0.16} />
                      <stop offset="100%" stopColor={CHART.income} stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={CHART.grid} vertical={false} />
                  <XAxis
                    dataKey="date"
                    ticks={ticks}
                    {...AXIS_PROPS}
                    tick={AXIS_TICK}
                    tickMargin={8}
                    minTickGap={28}
                    tickFormatter={days.length > 120 ? shortMonth : shortDay}
                  />
                  <YAxis
                    domain={domain}
                    {...AXIS_PROPS}
                    tick={AXIS_TICK}
                    width={44}
                    tickCount={4}
                    tickFormatter={compactMoney}
                  />
                  <ReferenceLine y={start} stroke={CHART.axis} strokeOpacity={0.35} strokeDasharray="2 4" />
                  {domain[0] < 0 && <ReferenceLine y={0} stroke={CHART.expense} strokeOpacity={0.5} />}
                  <Tooltip
                    cursor={{ stroke: CHART.axis, strokeOpacity: 0.4 }}
                    content={({ active, payload }) => {
                      const p = active ? (payload?.[0]?.payload as DayPoint | undefined) : undefined
                      if (!p) return null
                      if (p.date === line[0]?.date) return null
                      const title = new Date(`${p.date}T00:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })
                      return (
                        <TipCard
                          title={title}
                          rows={[
                            { color: CHART.income, label: 'Saldo', value: format(p.balance) },
                            ...(p.income ? [{ label: 'Entrou', value: `+${format(p.income)}` }] : []),
                            ...(p.expense ? [{ color: CHART.expense, label: 'Saiu', value: `−${format(p.expense)}` }] : []),
                          ]}
                        />
                      )
                    }}
                  />
                  <Area
                    type="stepAfter"
                    dataKey="balance"
                    stroke={CHART.income}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    fill="url(#bal-fill)"
                    isAnimationActive={false}
                    dot={(props: { cx?: number; cy?: number; payload?: DayPoint; index?: number }) =>
                      showDots && props.payload?.moved && props.cx != null && props.cy != null ? (
                        <circle key={props.index} cx={props.cx} cy={props.cy} r={4} fill={CHART.income} stroke={CHART.surface} strokeWidth={2} />
                      ) : (
                        <g key={props.index} />
                      )
                    }
                    activeDot={{ r: 5, fill: CHART.income, stroke: CHART.surface, strokeWidth: 2 }}
                  />
                  {days.length > 0 && (
                    <ReferenceDot
                      x={days[days.length - 1].date}
                      y={end}
                      r={5}
                      fill={CHART.brand}
                      stroke={CHART.surface}
                      strokeWidth={2}
                      ifOverflow="extendDomain"
                    />
                  )}
                </AreaChart>
              </ResponsiveContainer>
            ) : movedDays.length === 0 ? (
              <div className="flex h-full min-h-52 items-center justify-center rounded-xl border border-dashed border-edge text-sm text-fg-muted">
                Nenhum dia com movimento neste período.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={movedDays.map((d) => ({ ...d, outflow: -d.expense }))}
                  margin={{ top: 14, right: 16, bottom: 0, left: 0 }}
                  stackOffset="sign"
                >
                  <CartesianGrid stroke={CHART.grid} vertical={false} />
                  <XAxis dataKey="date" {...AXIS_PROPS} tick={AXIS_TICK} tickMargin={8} tickFormatter={shortDay} interval="preserveStartEnd" minTickGap={14} />
                  <YAxis {...AXIS_PROPS} tick={AXIS_TICK} width={44} tickCount={5} tickFormatter={compactMoney} />
                  <ReferenceLine y={0} stroke={CHART.axis} strokeOpacity={0.6} />
                  <Tooltip
                    cursor={{ fill: CHART.grid, opacity: 0.35 }}
                    content={({ active, payload }) => {
                      const p = active ? (payload?.[0]?.payload as DayPoint | undefined) : undefined
                      if (!p) return null
                      return (
                        <TipCard
                          title={new Date(`${p.date}T00:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' })}
                          rows={[
                            { color: CHART.income, label: 'Entrou', value: format(p.income) },
                            { color: CHART.expense, label: 'Saiu', value: format(p.expense) },
                            { label: 'Saldo no dia', value: format(p.balance) },
                          ]}
                        />
                      )
                    }}
                  />
                  <Bar dataKey="income" stackId="d" fill={CHART.income} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                  <Bar dataKey="outflow" stackId="d" fill={CHART.expense} radius={[0, 0, 4, 4]} maxBarSize={22} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted">
            {view === 'saldo' ? (
              <>
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-data" /> dia com movimento</span>
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-brand" /> saldo atual</span>
                <span>linha pontilhada: saldo no início do período</span>
              </>
            ) : (
              <>
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-data" /> entrou</span>
                <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-negative" /> saiu</span>
                <span>só os dias que tiveram movimento</span>
              </>
            )}
          </p>
        </>
      )}
    </section>
  )
}

export function WaitingBackend({ loading, height }: { loading?: boolean; height: string }) {
  if (loading) {
    return <div className={`${height} animate-pulse rounded-xl bg-surface-raised`} />
  }
  return (
    <div className={`${height} flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-edge text-center`}>
      <Clock className="size-5 text-fg-muted" strokeWidth={1.6} />
      <p className="text-sm text-fg-muted">Sem dados neste período.</p>
    </div>
  )
}
