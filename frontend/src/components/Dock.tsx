import { useEffect, useState } from 'react'
import {
  ArrowLeftRight, CalendarRange, CreditCard, Eye, EyeOff, LayoutGrid, LogOut, Map as MapIcon, MoreHorizontal,
  PieChart, PiggyBank, Radar, Settings, Sparkles, TrendingUp, type LucideIcon,
} from 'lucide-react'
import { useCurrency } from '@/contexts/CurrencyContext'
import { cn } from '@/lib/utils'
import type { View } from '@/lib/types'

/* Navegação no esquema do Yuno: barra de cima discreta, dock flutuante de vidro com a "lente"
   que desliza até a aba ativa, e a folha "Mais" com o resto das telas. */

const DOCK: { view: View | 'mais'; label: string; icon: LucideIcon }[] = [
  { view: 'dashboard', label: 'Início', icon: LayoutGrid },
  { view: 'movements', label: 'Movimentos', icon: ArrowLeftRight },
  { view: 'invoices', label: 'Faturas', icon: CreditCard },
  { view: 'investments', label: 'Investir', icon: PiggyBank },
  { view: 'mais', label: 'Mais', icon: MoreHorizontal },
]
const MAIS: { view: View; label: string; hint: string; icon: LucideIcon }[] = [
  { view: 'radar', label: 'Central', hint: 'previsão, orçamentos e metas', icon: Radar },
  { view: 'heatmap', label: 'Mapa de calor', hint: 'onde você mais gasta', icon: MapIcon },
  { view: 'categories', label: 'Categorias', hint: 'para onde vai o dinheiro', icon: PieChart },
  { view: 'income', label: 'Entradas', hint: 'tudo o que entrou', icon: TrendingUp },
  { view: 'summary', label: 'Resumo', hint: 'mês a mês', icon: CalendarRange },
  { view: 'assistant', label: 'Assistente', hint: 'pergunte à IA', icon: Sparkles },
  { view: 'settings', label: 'Ajustes', hint: 'conta, atalhos e segurança', icon: Settings },
]
const TITULO: Partial<Record<View, string>> = Object.fromEntries([...DOCK, ...MAIS].map((i) => [i.view, i.label]))

export function TopBar({ view }: { view: View }) {
  const { valuesVisible, toggleValuesVisible } = useCurrency()
  return (
    <header className="sticky top-0 z-20 shrink-0 border-b border-edge/70 bg-[#151518]/95 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+8px)] backdrop-blur">
      <div className="mx-auto flex h-[30px] max-w-6xl items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="flex size-[26px] items-center justify-center rounded-[9px] border border-edge bg-surface font-serif text-sm font-extrabold text-brand">F</span>
          <span className="font-serif text-[15px] font-bold tracking-tight text-fg">Flux</span>
          {TITULO[view] && view !== 'dashboard' && <span className="text-sm text-fg-muted">· {TITULO[view]}</span>}
        </div>
        <button type="button" onClick={toggleValuesVisible} aria-label={valuesVisible ? 'Ocultar valores' : 'Mostrar valores'}
          className="flex size-[30px] items-center justify-center rounded-[10px] border border-edge bg-surface text-data-strong transition-transform active:scale-90">
          {valuesVisible ? <Eye className="size-4" strokeWidth={1.9} /> : <EyeOff className="size-4" strokeWidth={1.9} />}
        </button>
      </div>
    </header>
  )
}

export function Dock({ view, onNavigate, onLogout }: { view: View; onNavigate: (v: View) => void; onLogout: () => void }) {
  const [mais, setMais] = useState(false)
  const ativo = Math.max(0, DOCK.findIndex((d) => d.view === view))
  const indice = DOCK.some((d) => d.view === view) ? ativo : DOCK.length - 1
  useEffect(() => { if (!mais) return; const f = (e: KeyboardEvent) => e.key === 'Escape' && setMais(false); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f) }, [mais])

  return (
    <>
      {mais && (
        <div className="fixed inset-0 z-40 bg-black/50" onClick={() => setMais(false)}>
          <div onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Mais telas"
            className="glass absolute inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+76px)] mx-auto max-w-[500px] rounded-[18px] p-2 shadow-[0_8px_22px_rgba(0,0,0,0.48)] [animation:sheetUp_.3s_cubic-bezier(.22,.82,.24,1)]">
            <ul className="grid grid-cols-2 gap-1.5">
              {MAIS.map(({ view: v, label, hint, icon: Icon }) => (
                <li key={v}>
                  <button type="button" onClick={() => { onNavigate(v); setMais(false) }}
                    className={cn('flex w-full items-center gap-3 rounded-[14px] border px-3 py-2.5 text-left transition-colors',
                      view === v ? 'border-brand/35 bg-brand/15' : 'border-transparent hover:bg-white/5')}>
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-surface-raised text-brand"><Icon className="size-4" strokeWidth={1.8} /></span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-fg">{label}</span>
                      <span className="block truncate text-[11px] text-fg-muted">{hint}</span>
                    </span>
                  </button>
                </li>
              ))}
              <li>
                <button type="button" onClick={onLogout} className="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left hover:bg-negative/10">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-surface-raised text-negative"><LogOut className="size-4" strokeWidth={1.8} /></span>
                  <span className="text-sm font-semibold text-negative">Sair</span>
                </button>
              </li>
            </ul>
          </div>
        </div>
      )}

      <nav aria-label="Navegação" className="pointer-events-none fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+9px)] z-40 mx-auto max-w-[500px]">
        <div role="tablist" className="glass pointer-events-auto relative flex h-14 items-center rounded-[18px] p-1 shadow-[0_8px_22px_rgba(0,0,0,0.48)]">
          {/* lente que desliza até a aba ativa */}
          <span aria-hidden className="absolute inset-y-1 left-1 rounded-[14px] border border-brand/35 bg-brand/15 transition-transform duration-300 ease-[cubic-bezier(.22,.82,.24,1)]"
            style={{ width: `calc((100% - 8px) / ${DOCK.length})`, transform: `translateX(${indice * 100}%)` }} />
          {DOCK.map(({ view: v, label, icon: Icon }, i) => {
            const on = i === indice
            return (
              <button key={v} type="button" role="tab" aria-selected={on} aria-label={label}
                onClick={() => (v === 'mais' ? setMais((m) => !m) : (setMais(false), onNavigate(v)))}
                className={cn('relative z-10 flex h-full flex-1 flex-col items-center justify-center gap-0.5 transition-colors active:scale-95', on ? 'text-brand' : 'text-fg-muted')}>
                <Icon className="size-5" strokeWidth={1.8} />
                <span className="text-[10px] font-semibold">{label}</span>
              </button>
            )
          })}
        </div>
      </nav>
    </>
  )
}
