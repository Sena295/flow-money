import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/* Peças visuais compartilhadas pelas telas Faturas e Investimentos (mesmo estilo da Central). */

export const inputClass =
  'min-w-0 rounded-xl border border-edge bg-surface px-3 py-2 text-sm text-fg outline-none [color-scheme:dark] focus:border-brand'

export function dateBr(iso: string | null | undefined): string {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}
export const dayMonth = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

export function PageHeader({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle: string }) {
  return (
    <header className="mb-5 flex flex-col gap-1 sm:mb-6">
      <span className="eyebrow text-brand">{eyebrow}</span>
      <h1 className="font-serif text-3xl font-semibold tracking-tight text-fg sm:text-4xl">{title}</h1>
      <p className="text-sm text-fg-muted">{subtitle}</p>
    </header>
  )
}

export function Panel({ icon: Icon, eyebrow, title, children, className, action }: {
  icon: LucideIcon; eyebrow: string; title: string; children: ReactNode; className?: string; action?: ReactNode
}) {
  return (
    <section className={cn('min-w-0 rounded-2xl border border-edge bg-surface p-4 sm:p-6', className)}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="eyebrow text-brand">{eyebrow}</span>
          <h2 className="font-serif text-xl font-semibold tracking-tight text-fg sm:text-2xl">{title}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {action}
          <span className="flex size-8 items-center justify-center rounded-lg bg-surface-raised text-fg-muted"><Icon className="size-4" strokeWidth={1.8} /></span>
        </div>
      </div>
      {children}
    </section>
  )
}

export function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'bad' | 'good' }) {
  return (
    <div className="min-w-0 rounded-2xl border border-edge bg-surface px-4 py-3 sm:px-5 sm:py-4">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className={cn('whitespace-nowrap font-rounded text-xl font-bold tabular-nums sm:text-2xl',
        tone === 'bad' ? 'text-negative' : tone === 'good' ? 'text-data' : 'text-fg')}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-fg-muted">{hint}</div>}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-edge px-4 py-6 text-center text-sm text-fg-muted">{children}</p>
}

/** Barras horizontais ordenadas (categorias, lojas). */
export function Bars({ items, format }: { items: { label: string; value: number; note?: string }[]; format: (v: number) => string }) {
  if (items.length === 0) return <Empty>Nada por aqui ainda.</Empty>
  const max = Math.max(1, ...items.map((i) => i.value))
  return (
    <ul className="space-y-3">
      {items.map((i) => (
        <li key={i.label}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-fg">{i.label}</span>
            <span className="whitespace-nowrap font-mono text-xs tabular-nums text-fg-muted">{format(i.value)}{i.note ? ` · ${i.note}` : ''}</span>
          </div>
          <div className="h-1.5 rounded-full bg-surface-raised"><div className="h-full rounded-full bg-data" style={{ width: `${(i.value / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  )
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return <div className="mb-4 rounded-xl border border-negative/40 bg-negative/10 px-4 py-3 text-sm text-negative">{children}</div>
}

export const pageClass = 'min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8'
