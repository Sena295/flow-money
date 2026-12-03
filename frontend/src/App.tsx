import { lazy, Suspense, useState } from 'react'
import { Dock, TopBar } from '@/components/Dock'
import { Dashboard } from '@/pages/Dashboard'
import { Login } from '@/pages/Login'
import { Settings } from '@/pages/Settings'
import { Movements } from '@/pages/Movements'
import { Categories } from '@/pages/Categories'
import { Income } from '@/pages/Income'
import { Summary } from '@/pages/Summary'
import { Assistant } from '@/pages/Assistant'
import { Radar } from '@/pages/Radar'
import { Invoices } from '@/pages/Invoices'
import { Investments } from '@/pages/Investments'
import { NewTransaction } from '@/components/NewTransaction'
import { useAuth } from '@/hooks/useAuth'
import { CurrencyProvider } from '@/contexts/CurrencyContext'
import type { View } from '@/lib/types'

/* o mapa traz a biblioteca de mapas: só carrega quando abre a tela */
const Heatmap = lazy(() => import('@/pages/Heatmap').then((m) => ({ default: m.Heatmap })))

export default function App() {
  const [view, setView] = useState<View>('dashboard')
  // Muda depois de salvar um lançamento: remonta a tela atual e ela busca os dados de novo.
  const [revision, setRevision] = useState(0)
  const auth = useAuth()

  if (!auth.isAuthenticated) {
    return (
      <div className="flex h-dvh bg-background pt-[env(safe-area-inset-top)] text-fg">
        <Login auth={auth} />
      </div>
    )
  }

  return (
    <CurrencyProvider>
      <div className="flux-shell flex h-dvh flex-col bg-background text-fg">
        <TopBar view={view} />
        <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1">
        {view === 'dashboard' && <Dashboard key={revision} />}
        {view === 'movements' && <Movements key={revision} />}
        {view === 'categories' && <Categories key={revision} />}
        {view === 'income' && <Income key={revision} />}
        {view === 'summary' && <Summary key={revision} />}
        {view === 'radar' && <Radar key={revision} />}
        {view === 'invoices' && <Invoices key={revision} />}
        {view === 'investments' && <Investments key={revision} />}
        {view === 'heatmap' && <Suspense fallback={<main className="flex-1 px-4 py-5 text-sm text-fg-muted">Abrindo o mapa…</main>}><Heatmap key={revision} /></Suspense>}
        {view === 'assistant' && <Assistant />}
        {view === 'settings' && <Settings key={revision} />}
        </div>
        {view !== 'assistant' && <NewTransaction onSaved={() => setRevision((r) => r + 1)} />}
        <Dock view={view} onNavigate={setView} onLogout={auth.logout} />
      </div>
    </CurrencyProvider>
  )
}
