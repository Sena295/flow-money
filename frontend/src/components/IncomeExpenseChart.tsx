import { useEffect, useMemo, useRef } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { MonthlyIncomeExpense } from '@/lib/types'
import { CHART } from '@/lib/chartColors'
import { useCurrency } from '@/contexts/CurrencyContext'
import { AXIS_PROPS, AXIS_TICK, TipCard, compactMoney, shortMonth } from '@/lib/chartUi'
import { WaitingBackend } from './BalanceHistoryChart'

interface IncomeExpenseChartProps {
  data?: MonthlyIncomeExpense[]
  loading?: boolean
}

/** Largura mínima por mês: com muitos meses o gráfico rola em vez de apertar as barras. */
const MONTH_WIDTH = 44
/** Até aqui, barras agrupadas viram um “placar” (poucas barras soltas parecem vazias). */
const SCOREBOARD_MAX = 2

export function IncomeExpenseChart({ data = [], loading = false }: IncomeExpenseChartProps) {
  const rows = useMemo(
    () => data.map((d) => ({ ...d, label: shortMonth(d.month), net: d.income - d.expense })),
    [data],
  )

  return (
    <section className="flex h-full flex-col gap-4 rounded-2xl border border-edge bg-surface p-4 sm:p-6">
      <div className="flex flex-col gap-1">
        <span className="eyebrow text-brand">Comparativo</span>
        <h2 className="font-serif text-2xl font-semibold tracking-tight text-fg">Renda e gastos</h2>
      </div>

      {rows.length === 0 ? (
        <WaitingBackend loading={loading} height="min-h-56 flex-1" />
      ) : rows.length <= SCOREBOARD_MAX ? (
        <Scoreboard rows={rows} />
      ) : (
        <MonthlyBars rows={rows} />
      )}
    </section>
  )
}

type Row = MonthlyIncomeExpense & { label: string; net: number }

/** Poucos meses: entrou × saiu lado a lado, quanto sobrou e quanto da entrada foi gasto. */
function Scoreboard({ rows }: { rows: Row[] }) {
  const { format } = useCurrency()
  const max = Math.max(1, ...rows.flatMap((r) => [r.income, r.expense]))
  return (
    <div className="flex flex-1 flex-col justify-center gap-6">
      {rows.map((r) => {
        const spent = r.income > 0 ? Math.round((r.expense / r.income) * 100) : null
        return (
          <div key={r.month} className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-serif text-lg text-fg">{r.label}</span>
              <span className={`whitespace-nowrap font-rounded text-xl font-bold tabular-nums ${r.net < 0 ? 'text-negative' : 'text-fg'}`}>
                {r.net < 0 ? 'Faltou ' : 'Sobrou '}
                {format(Math.abs(r.net))}
              </span>
            </div>
            <Bar2 label="Entrou" value={r.income} max={max} color={CHART.income} text={format(r.income)} />
            <Bar2 label="Saiu" value={r.expense} max={max} color={CHART.expense} text={format(r.expense)} />
            <p className="text-xs text-fg-muted">
              {spent === null
                ? r.expense > 0 ? 'Sem entrada neste mês.' : 'Sem movimentação neste mês.'
                : spent > 100
                  ? `Gastou ${spent}% da entrada: ${spent - 100}% acima do que entrou.`
                  : `Gastou ${spent}% da entrada.`}
            </p>
          </div>
        )
      })}
    </div>
  )
}

function Bar2({ label, value, max, color, text }: { label: string; value: number; max: number; color: string; text: string }) {
  const pct = Math.max(value > 0 ? 1.5 : 0, (value / max) * 100)
  return (
    <div className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-3">
      <span className="text-xs text-fg-muted">{label}</span>
      <div className="h-3 rounded-full bg-surface-raised">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="min-w-[5.5rem] whitespace-nowrap text-right font-mono text-sm tabular-nums text-fg">{text}</span>
    </div>
  )
}

/** Vários meses: barras finas (entrou/saiu) e a linha de sobra no mesmo eixo; rola se não couber. */
function MonthlyBars({ rows }: { rows: Row[] }) {
  const { format } = useCurrency()
  const scroller = useRef<HTMLDivElement>(null)
  const minWidth = rows.length * MONTH_WIDTH

  // Abre já no mês mais recente.
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [rows.length])

  return (
    <>
      <div ref={scroller} className="min-h-60 flex-1 overflow-x-auto">
        <div className="h-full min-h-60" style={{ minWidth }}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rows} margin={{ top: 12, right: 12, bottom: 0, left: 0 }} barGap={2} barCategoryGap="30%">
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis dataKey="label" {...AXIS_PROPS} tick={AXIS_TICK} tickMargin={8} interval={0} />
              <YAxis {...AXIS_PROPS} tick={AXIS_TICK} width={44} tickCount={5} tickFormatter={compactMoney} />
              <ReferenceLine y={0} stroke={CHART.axis} strokeOpacity={0.5} />
              <Tooltip
                cursor={{ fill: CHART.grid, opacity: 0.35 }}
                content={({ active, payload }) => {
                  const p = active ? (payload?.[0]?.payload as Row | undefined) : undefined
                  if (!p) return null
                  return (
                    <TipCard
                      title={p.label}
                      rows={[
                        { color: CHART.income, label: 'Entrou', value: format(p.income) },
                        { color: CHART.expense, label: 'Saiu', value: format(p.expense) },
                        { color: CHART.axis, label: p.net < 0 ? 'Faltou' : 'Sobrou', value: format(Math.abs(p.net)) },
                      ]}
                    />
                  )
                }}
              />
              <Bar dataKey="income" name="Entrou" fill={CHART.income} radius={[4, 4, 0, 0]} maxBarSize={16} isAnimationActive={false} />
              <Bar dataKey="expense" name="Saiu" fill={CHART.expense} radius={[4, 4, 0, 0]} maxBarSize={16} isAnimationActive={false} />
              <Line
                type="monotone"
                dataKey="net"
                name="Sobra"
                stroke={CHART.axis}
                strokeWidth={2}
                dot={{ r: 4, fill: CHART.axis, stroke: CHART.surface, strokeWidth: 2 }}
                activeDot={{ r: 5, fill: CHART.axis, stroke: CHART.surface, strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted">
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: CHART.income }} /> entrou</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: CHART.expense }} /> saiu</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded" style={{ background: CHART.axis }} /> sobra do mês</span>
        {rows.length * MONTH_WIDTH > 320 && <span>em telas pequenas, deslize para os meses anteriores</span>}
      </p>
    </>
  )
}
