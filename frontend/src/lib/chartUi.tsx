import type { ReactNode } from 'react'
import { CHART } from '@/lib/chartColors'

/** Texto dos eixos: mono (algarismos tabulares) e discreto, igual em todos os gráficos. */
export const AXIS_TICK = {
  fontFamily: 'var(--font-mono)',
  fontSize: 10,
  fill: CHART.axis,
} as const

export const AXIS_PROPS = {
  stroke: CHART.axis,
  tickLine: false,
  axisLine: false,
} as const

/** Valores ocultos (olho do painel): o contexto de moeda liga isto; eixos de gráfico e telas fora do contexto respeitam. */
let valuesHidden = true
export function setValuesHidden(hidden: boolean) { valuesHidden = hidden }
export function isValuesHidden(): boolean { return valuesHidden }

/** Eixo Y compacto: 0 / 1k / 2,5k. */
export function compactMoney(v: number): string {
  if (valuesHidden) return '•••'
  const abs = Math.abs(v)
  if (abs >= 1000) return `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k`
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** "2026-11-01" ou "2026-11" -> "nov/26". */
export function shortMonth(value: string): string {
  const [y, m] = value.split('-')
  return `${MONTHS[Number(m) - 1] ?? m}/${y.slice(2)}`
}

/** "2026-11-03" -> "03/11". */
export function shortDay(value: string): string {
  const [, m, d] = value.split('-')
  return `${d}/${m}`
}

/** Cartão do tooltip: título + linhas (marcador colorido, rótulo, valor em mono). */
export function TipCard({
  title,
  rows,
}: {
  title: string
  rows: { color?: string; label: string; value: ReactNode }[]
}) {
  return (
    <div className="rounded-xl border border-edge bg-surface px-3 py-2 text-xs shadow-xl">
      <div className="mb-1 font-medium text-fg">{title}</div>
      <ul className="space-y-0.5">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-fg-muted">
              {r.color && <span className="size-2 rounded-full" style={{ background: r.color }} />}
              {r.label}
            </span>
            <span className="font-mono tabular-nums text-fg">{r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Controle segmentado (2-3 opções) usado nos cabeçalhos dos gráficos. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
}) {
  return (
    <div className="inline-flex rounded-lg border border-edge bg-surface-raised p-0.5 text-xs">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={`rounded-md px-2.5 py-1 transition-colors ${
            value === o.value ? 'bg-surface text-fg' : 'text-fg-muted hover:text-fg'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Resumo em números acima do gráfico (início, fim, variação). */
export function StatStrip({ items }: { items: { label: string; value: string; tone?: 'pos' | 'neg' }[] }) {
  return (
    <dl className="grid grid-cols-3 gap-3">
      {items.map((i) => (
        <div key={i.label} className="min-w-0">
          <dt className="eyebrow text-fg-muted">{i.label}</dt>
          <dd
            className={`whitespace-nowrap font-rounded text-base font-bold tabular-nums sm:text-lg ${
              i.tone === 'neg' ? 'text-negative' : 'text-fg'
            }`}
          >
            {i.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
