import {
  ArrowLeftRight,
  CalendarRange,
  LayoutGrid,
  PieChart,
  Settings,
  LogOut,
  TrendingUp,
  Sparkles,
  Radar,
  CreditCard,
  PiggyBank,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { View } from '@/lib/types'

const NAV: { icon: typeof LayoutGrid; label: string; view: View }[] = [
  { icon: LayoutGrid, label: 'Dashboard', view: 'dashboard' },
  { icon: ArrowLeftRight, label: 'Movimentações', view: 'movements' },
  { icon: PieChart, label: 'Categorias', view: 'categories' },
  { icon: TrendingUp, label: 'Entradas', view: 'income' },
  { icon: CalendarRange, label: 'Resumo', view: 'summary' },
  { icon: Radar, label: 'Central', view: 'radar' },
  { icon: CreditCard, label: 'Faturas', view: 'invoices' },
  { icon: PiggyBank, label: 'Investimentos', view: 'investments' },
  { icon: Sparkles, label: 'Assistente', view: 'assistant' },
]

interface SidebarProps {
  active: View
  onNavigate: (view: View) => void
  onLogout: () => void
}

const itemClass = (on: boolean) =>
  cn(
    'flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors md:size-10',
    on ? 'bg-surface-raised text-data' : 'text-fg-muted hover:bg-surface-raised hover:text-fg',
  )

/** Celular: barra de abas embaixo. Tablet/PC (md+): trilho vertical à esquerda. */
export function Sidebar({ active, onNavigate, onLogout }: SidebarProps) {
  return (
    <aside className="flex h-16 shrink-0 flex-row items-center justify-around gap-1 border-t border-edge bg-surface/95 px-2 pb-[env(safe-area-inset-bottom)] md:h-auto md:w-16 md:flex-col md:justify-start md:gap-8 md:border-r md:border-t-0 md:bg-surface/40 md:px-0 md:py-6 md:pb-6">
      <div className="hidden size-10 items-center justify-center rounded-xl bg-brand-soft md:flex">
        <img src="/sena-identity.jpg" alt="Sena" className="size-7 rounded-lg object-cover" />
      </div>

      <nav className="flex min-w-0 flex-1 flex-row items-center justify-between gap-1 overflow-x-auto [scrollbar-width:none] md:flex-col md:justify-start md:gap-2 md:overflow-visible">
        {NAV.map(({ icon: Icon, label, view }) => (
          <button
            key={label}
            title={label}
            aria-label={label}
            onClick={() => onNavigate(view)}
            className={itemClass(active === view)}
          >
            <Icon className="size-5" strokeWidth={1.8} />
          </button>
        ))}
      </nav>

      <button
        title="Configurações"
        aria-label="Configurações"
        onClick={() => onNavigate('settings')}
        className={itemClass(active === 'settings')}
      >
        <Settings className="size-5" strokeWidth={1.8} />
      </button>

      <button
        title="Sair"
        aria-label="Sair"
        onClick={onLogout}
        className="flex size-9 shrink-0 items-center justify-center rounded-xl text-fg-muted transition-colors hover:bg-negative/10 hover:text-negative md:size-10"
      >
        <LogOut className="size-5" strokeWidth={1.8} />
      </button>
    </aside>
  )
}
