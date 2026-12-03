import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as L from 'leaflet'
import { HeatLayer } from 'leaflet.heat'
import 'leaflet/dist/leaflet.css'
import { Flame, Globe2, MapPin, Sparkles, Wifi, Users } from 'lucide-react'
import { heatmapApi, type HeatCity, type HeatmapData, type HeatScope } from '@/lib/api'
import { useCurrency } from '@/contexts/CurrencyContext'
import { cn, presetRange } from '@/lib/utils'
import { Bars, ErrorBox, PageHeader, Panel, Stat, pageClass } from '@/components/ui'

type Periodo = 'mes' | 'tri' | 'ano' | 'tudo'
type Camada = 'calor' | 'bolhas' | 'ambos'

const PERIODOS: { key: Periodo; label: string }[] = [
  { key: 'mes', label: 'Este mês' }, { key: 'tri', label: '3 meses' }, { key: 'ano', label: 'Este ano' }, { key: 'tudo', label: 'Tudo' },
]
const ESCOPOS: { key: HeatScope; label: string }[] = [
  { key: 'tudo', label: 'Tudo' }, { key: 'sem_vr', label: 'Sem VR' }, { key: 'vr', label: 'Só VR' }, { key: 'cartao', label: 'Cartão' },
]
const CAMADAS: { key: Camada; label: string }[] = [{ key: 'ambos', label: 'Calor + bolhas' }, { key: 'calor', label: 'Calor' }, { key: 'bolhas', label: 'Bolhas' }]

/* calor no tom do Flux: grafite → vinho → vermelho → âmbar → quase branco */
const GRADIENTE = { 0.15: '#2a1a1f', 0.35: '#6e2430', 0.55: '#c2414a', 0.72: '#f26d6d', 0.88: '#eeaa42', 1: '#fff3d6' }

function intervalo(p: Periodo) {
  if (p === 'tri') {
    const fim = presetRange('month').endDate
    const d = new Date(); const ini = new Date(d.getFullYear(), d.getMonth() - 2, 1)
    return { startDate: ini.toISOString().slice(0, 10), endDate: fim }
  }
  return presetRange(p === 'mes' ? 'month' : p === 'ano' ? 'year' : 'all')
}

/* espalha os gastos em volta do centro da cidade (determinístico) para o calor ter textura */
function pontosDaCidade(c: HeatCity): [number, number, number][] {
  if (c.pontos.length >= c.vezes) return c.pontos
  const n = Math.min(c.vezes, 60), peso = c.total / n, out: [number, number, number][] = [...c.pontos]
  let s = Math.abs(Math.round(c.lat * 1e4) ^ Math.round(c.lon * 1e4)) || 1
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  for (let i = out.length; i < n; i++) {
    const r = 0.018 * Math.sqrt(rnd()), a = rnd() * Math.PI * 2
    out.push([c.lat + r * Math.sin(a), c.lon + (r * Math.cos(a)) / Math.cos((c.lat * Math.PI) / 180), peso])
  }
  return out
}

/** Mapa de calor: onde o dinheiro sai, do mundo até a cidade. */
export function Heatmap() {
  const { format } = useCurrency()
  const [periodo, setPeriodo] = useState<Periodo>('ano')
  const [escopo, setEscopo] = useState<HeatScope>('tudo')
  const [camada, setCamada] = useState<Camada>('ambos')
  const [data, setData] = useState<HeatmapData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [descobrindo, setDescobrindo] = useState<string | null>(null)
  const caixa = useRef<HTMLDivElement>(null)
  const mapa = useRef<L.Map | null>(null)
  const camadas = useRef<L.Layer[]>([])

  const load = useCallback(async () => {
    try { setData(await heatmapApi.get(intervalo(periodo), escopo)); setError(null) }
    catch (e) { setError(e instanceof Error ? e.message : 'Erro ao carregar o mapa') }
  }, [periodo, escopo])
  useEffect(() => { void load() }, [load])

  /* cria o mapa uma vez (fundo escuro do CARTO, sem a barra de zoom padrão) */
  useEffect(() => {
    if (!caixa.current || mapa.current) return
    const m = L.map(caixa.current, { zoomControl: false, attributionControl: true, worldCopyJump: true, minZoom: 2, maxZoom: 16 })
      .setView([-15.8, -47.9], 4)
    /* fundo escuro da Esri (sem chave); rótulos numa camada por cima, acima do calor */
    const esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/'
    L.tileLayer(`${esri}World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 16, attribution: 'Esri, HERE, Garmin · © OpenStreetMap' }).addTo(m)
    m.createPane('rotulos'); m.getPane('rotulos')!.style.zIndex = '450'; m.getPane('rotulos')!.style.pointerEvents = 'none'
    L.tileLayer(`${esri}World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 16, pane: 'rotulos' }).addTo(m)
    L.control.zoom({ position: 'bottomright' }).addTo(m)
    mapa.current = m
    const ro = new ResizeObserver(() => m.invalidateSize())
    ro.observe(caixa.current)
    return () => { ro.disconnect(); m.remove(); mapa.current = null }
  }, [])

  /* desenha calor e bolhas a cada mudança de dados ou camada */
  useEffect(() => {
    const m = mapa.current
    if (!m || !data) return
    camadas.current.forEach((l) => m.removeLayer(l)); camadas.current = []
    if (!data.cidades.length) return
    const max = Math.max(...data.cidades.map((c) => c.total))
    if (camada !== 'bolhas') {
      const pts = data.cidades.flatMap(pontosDaCidade)
      const pmax = Math.max(...pts.map((p) => p[2]))
      const heat = new HeatLayer(pts.map(([a, b, v]) => [a, b, Math.max(0.12, Math.sqrt(v / pmax))] as [number, number, number]),
        { radius: 26, blur: 22, minOpacity: 0.32, max: 1, gradient: GRADIENTE }) as unknown as L.Layer   /* o plugin tipa para uma versão mais nova do Leaflet; em tempo de execução é a mesma camada */
      heat.addTo(m); camadas.current.push(heat)
    }
    if (camada !== 'calor') {
      for (const c of data.cidades) {
        const raio = 6 + 26 * Math.sqrt(c.total / max)
        const bolha = L.circleMarker([c.lat, c.lon], {
          radius: raio, color: '#c9ced6', weight: 1, opacity: 0.85, fillColor: '#f26d6d', fillOpacity: 0.28 + 0.4 * (c.total / max),
        })
        bolha.bindTooltip(
          `<div class="flux-tip-t">${c.cidade}${c.uf ? ` · ${c.uf}` : ` · ${c.pais}`}</div>`
          + `<div class="flux-tip-v">${format(c.total)}</div>`
          + `<div class="flux-tip-s">${c.vezes} gasto${c.vezes === 1 ? '' : 's'} · ${c.percentual}% do mapa</div>`
          + (c.lojas.length ? `<ul>${c.lojas.map((l) => `<li><span>${l.nome.replace(/</g, '&lt;').slice(0, 34)}</span><b>${format(l.total)}</b></li>`).join('')}</ul>` : ''),
          { className: 'flux-tip', direction: 'top', offset: [0, -raio], sticky: false },
        )
        bolha.addTo(m); camadas.current.push(bolha)
      }
    }
  }, [data, camada, format])

  /* enquadra todos os pontos quando os dados mudam */
  const enquadrar = useCallback((alvo?: 'mundo' | 'brasil' | 'sp' | 'cidade') => {
    const m = mapa.current
    if (!m || !data) return
    if (alvo === 'mundo') return void m.flyTo([5, -30], 2, { duration: 0.8 })
    if (alvo === 'brasil') return void m.flyToBounds([[-33.8, -74], [5.3, -34.7]], { duration: 0.8, padding: [12, 12] })
    if (alvo === 'sp') return void m.flyToBounds([[-25.4, -53.2], [-19.7, -44.1]], { duration: 0.8, padding: [12, 12] })
    if (alvo === 'cidade' && data.cidades[0]) return void m.flyTo([data.cidades[0].lat, data.cidades[0].lon], 11, { duration: 0.9 })
    if (data.cidades.length) m.fitBounds(L.latLngBounds(data.cidades.map((c) => [c.lat, c.lon] as [number, number])).pad(0.35), { maxZoom: 9 })
  }, [data])
  useEffect(() => { enquadrar() }, [enquadrar])

  async function descobrir() {
    setDescobrindo('Descobrindo os locais com a IA…')
    try {
      let r = await heatmapApi.locate()
      for (let i = 0; i < 4 && r.faltam && r.descobertos; i++) r = await heatmapApi.locate()
      setDescobrindo(r.motivo ? `Não deu agora: ${r.motivo}` : null)
      await load()
    } catch { setDescobrindo('Não consegui descobrir agora. Tente de novo.') }
  }

  const semLocal = data ? data.foraDoMapa.sem_local.vezes : 0
  const pctMapa = data && data.total > 0 ? Math.round((data.mapeado / data.total) * 100) : 0
  const ufs = useMemo(() => data?.estados ?? [], [data])

  return (
    <main className={pageClass}>
      <PageHeader eyebrow="Mapa de calor" title="Onde você gasta" subtitle="Cada gasto no lugar em que aconteceu: do mundo até a cidade. Toque numa bolha para ver as lojas." />
      {error && <ErrorBox>{error}</ErrorBox>}

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Pills items={PERIODOS} value={periodo} onChange={setPeriodo} />
        <Pills items={ESCOPOS} value={escopo} onChange={setEscopo} />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="No mapa" value={data ? format(data.mapeado) : '—'} hint={data ? `${pctMapa}% dos gastos do período` : undefined} />
        <Stat label="Fora de São Paulo" value={data ? format(data.foraDeCasa) : '—'} hint="viagens e outras cidades" />
        <Stat label="Cidades" value={data ? String(data.cidades.length) : '—'} hint={data ? `${ufs.length} estado${ufs.length === 1 ? '' : 's'}${data.paises.length > 1 ? ` · ${data.paises.length} países` : ''}` : undefined} />
        <Stat label="Onde mais pesa" value={data?.cidades[0] ? data.cidades[0].cidade : '—'} hint={data?.cidades[0] ? `${data.cidades[0].percentual}% · ${format(data.cidades[0].total)}` : undefined} />
      </div>

      <section className="relative mt-4 overflow-hidden rounded-2xl border border-edge bg-background">
        <div ref={caixa} className="flux-map h-[62dvh] min-h-[380px] w-full" />
        {/* controles sobre o mapa, em vidro */}
        <div className="pointer-events-none absolute inset-x-3 top-3 z-[500] flex flex-wrap items-start justify-between gap-2">
          <div className="glass pointer-events-auto flex gap-1 rounded-[14px] p-1">
            {([['mundo', 'Mundo'], ['brasil', 'Brasil'], ['sp', 'SP'], ['cidade', 'Cidade']] as const).map(([k, l]) => (
              <button key={k} type="button" onClick={() => enquadrar(k)} className="rounded-[10px] px-2.5 py-1 text-xs font-semibold text-data-strong hover:bg-white/10 hover:text-fg">{l}</button>
            ))}
          </div>
          <div className="pointer-events-auto"><Pills items={CAMADAS} value={camada} onChange={setCamada} glass /></div>
        </div>
        <div className="glass pointer-events-none absolute bottom-3 left-3 z-[500] rounded-[12px] px-3 py-2">
          <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-muted"><Flame className="size-3" /> Intensidade</div>
          <div className="h-1.5 w-32 rounded-full" style={{ background: 'linear-gradient(90deg,#2a1a1f,#6e2430,#c2414a,#f26d6d,#eeaa42,#fff3d6)' }} />
          <div className="mt-0.5 flex justify-between text-[10px] text-fg-muted"><span>menos</span><span>mais</span></div>
        </div>
        {data && data.cidades.length === 0 && (
          <div className="absolute inset-0 z-[400] flex items-center justify-center bg-background/60 p-6 text-center text-sm text-fg-muted">Nenhum gasto com local neste recorte.</div>
        )}
      </section>
      <p className="mt-2 text-xs text-fg-muted">Pontos no centro da cidade quando o local vem do extrato ou da IA; com a localização do atalho do Apple Pay, o ponto é exato.</p>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-6">
        <Panel icon={Globe2} eyebrow="Por estado" title="Estados">
          <Bars format={format} items={ufs.map((e) => ({ label: `${e.nome} · ${e.uf}`, value: e.total, note: `${e.percentual}%` }))} />
        </Panel>
        <Panel icon={MapPin} eyebrow="Por cidade" title="Cidades" className="lg:col-span-2">
          {data && data.cidades.length > 0 ? (
            <ul className="divide-y divide-edge">
              {data.cidades.slice(0, 15).map((c, i) => (
                <li key={`${c.cidade}-${c.uf}`}>
                  <button type="button" onClick={() => mapa.current?.flyTo([c.lat, c.lon], 12, { duration: 0.9 })}
                    className="flex w-full items-center gap-3 py-2.5 text-left hover:opacity-90">
                    <span className="w-5 text-right font-rounded text-sm font-bold tabular-nums text-fg-muted">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-fg">{c.cidade}<span className="font-normal text-fg-muted"> · {c.uf || c.pais}</span></span>
                      <span className="mt-1 block h-1 rounded-full bg-surface-raised"><span className="block h-full rounded-full bg-negative" style={{ width: `${Math.max(2, c.percentual)}%` }} /></span>
                    </span>
                    <span className="text-right">
                      <span className="block whitespace-nowrap font-rounded text-sm font-bold tabular-nums text-fg">{format(c.total)}</span>
                      <span className="block text-[11px] text-fg-muted">{c.vezes}x · {c.percentual}%</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <Bars format={format} items={[]} />}
        </Panel>
      </div>

      {data && (
        <Panel className="mt-4" icon={Sparkles} eyebrow="Fora do mapa" title="O que não tem lugar">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Fora icon={Wifi} label="Online e assinaturas" v={data.foraDoMapa.online} format={format} />
            <Fora icon={Users} label="Pix para pessoas" v={data.foraDoMapa.pessoa} format={format} />
            <Fora icon={MapPin} label="Sem local definido" v={{ total: data.foraDoMapa.desconhecido.total + data.foraDoMapa.sem_local.total, vezes: data.foraDoMapa.desconhecido.vezes + semLocal }} format={format} />
          </div>
          {semLocal > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={descobrir} disabled={!!descobrindo && descobrindo.endsWith('…')}
                className="flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-sm font-medium text-background disabled:opacity-50">
                <Sparkles className="size-4" /> Descobrir o local de {semLocal} gasto{semLocal === 1 ? '' : 's'} novo{semLocal === 1 ? '' : 's'}
              </button>
              {descobrindo && <span className="text-xs text-fg-muted">{descobrindo}</span>}
            </div>
          )}
        </Panel>
      )}
    </main>
  )
}

function Fora({ icon: Icon, label, v, format }: { icon: typeof Wifi; label: string; v: { total: number; vezes: number }; format: (n: number) => string }) {
  return (
    <div className="rounded-[14px] border border-edge bg-surface-raised px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-xs text-fg-muted"><Icon className="size-3.5" /> {label}</div>
      <div className="font-rounded text-lg font-bold tabular-nums text-fg">{format(v.total)}</div>
      <div className="text-[11px] text-fg-muted">{v.vezes} gasto{v.vezes === 1 ? '' : 's'}</div>
    </div>
  )
}

/** Pílula que desliza até a opção ativa (o "segmented" do Yuno). */
function Pills<K extends string>({ items, value, onChange, glass }: { items: { key: K; label: string }[]; value: K; onChange: (k: K) => void; glass?: boolean }) {
  const i = Math.max(0, items.findIndex((x) => x.key === value))
  return (
    <div role="tablist" className={cn('relative flex rounded-[12px] p-[3px]', glass ? 'glass' : 'bg-surface-raised')}>
      <span aria-hidden className="absolute inset-y-[3px] left-[3px] rounded-[9.5px] bg-surface shadow-[0_1px_4px_rgba(0,0,0,0.25)] transition-transform duration-[260ms] ease-[cubic-bezier(.22,.82,.24,1)]"
        style={{ width: `calc((100% - 6px) / ${items.length})`, transform: `translateX(${i * 100}%)` }} />
      {items.map((x) => (
        <button key={x.key} type="button" role="tab" aria-selected={x.key === value} onClick={() => onChange(x.key)}
          className={cn('relative z-10 h-8 flex-1 whitespace-nowrap px-3 text-[11.5px] font-semibold transition-colors', x.key === value ? 'text-fg' : 'text-fg-muted')}>{x.label}</button>
      ))}
    </div>
  )
}
