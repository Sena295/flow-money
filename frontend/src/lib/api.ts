import type {
  Account,
  Profile,
  AmountAndCategory,
  DateRange,
  MonthlyIncomeExpense,
  TimeSeriesPoint,
  TotalAmount,
  Transaction,
} from './types'
import { clearToken, getToken } from './auth'

// Keep one build usable locally and through the public domain. Vite values are
// baked into the bundle, so a localhost URL would otherwise make an online
// browser call its own computer instead of the deployed API.
const configuredBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim()
const isLocalBrowser = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
const BASE_URL = configuredBaseUrl && (isLocalBrowser || !configuredBaseUrl.includes('localhost'))
  ? configuredBaseUrl
  : `${window.location.origin}/api`

/** Disparado quando qualquer chamada recebe 401 (token ausente/expirado). */
export const UNAUTHORIZED_EVENT = 'auth:unauthorized'

function authHeaders(): HeadersInit {
  const token = getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/** Erro de API que guarda a mensagem em português devolvida pelo backend, quando houver. */
export class ApiError extends Error {
  readonly detail: string | null
  constructor(message: string, detail: string | null) {
    super(message)
    this.detail = detail
  }
}

async function handleResponse<T>(res: Response, path: string): Promise<T> {
  if (res.status === 401) {
    clearToken()
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  }
  if (!res.ok) {
    let detail: string | null = null
    try {
      const body = (await res.json()) as { message?: unknown }
      if (typeof body.message === 'string') detail = body.message
    } catch {
      /* corpo vazio ou não-JSON */
    }
    throw new ApiError(`${res.status} ${res.statusText} — ${path}`, detail)
  }
  return res.json() as Promise<T>
}

async function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`, window.location.origin)
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }
  let res: Response
  try {
    res = await fetch(url, {
      cache: 'no-store',
      headers: { Accept: 'application/json', ...authHeaders() },
    })
  } catch {
    if (getToken()) {
      clearToken()
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
    }
    throw new Error(`Network error — ${path}`)
  }
  return handleResponse<T>(res, path)
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`, window.location.origin)
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...authHeaders(),
    },
    body: JSON.stringify(body),
  })
  return handleResponse<T>(res, path)
}

async function put<T>(path: string, body: unknown): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`, window.location.origin)
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...authHeaders(),
    },
    body: JSON.stringify(body),
  })
  return handleResponse<T>(res, path)
}

async function requestDelete<T>(path: string): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`, window.location.origin)
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { Accept: 'application/json', ...authHeaders() },
  })
  return handleResponse<T>(res, path)
}

/**
 * Monta os query params das queries de agregação. `accountId` é opcional e só
 * entra no querystring quando presente.
 */
function reportParams(range: DateRange, accountId?: number): Record<string, string> {
  const params: Record<string, string> = { ...range }
  if (accountId != null) params.accountId = String(accountId)
  return params
}

export const reportsApi = {
  totalSpent: (range: DateRange, accountId?: number) =>
    get<TotalAmount>('/transactions/total-spent-by-time', reportParams(range, accountId)),

  totalIncome: (range: DateRange, accountId?: number) =>
    get<TotalAmount>('/transactions/total-income-by-time', reportParams(range, accountId)),

  totalRecurring: (range: DateRange, accountId?: number) =>
    get<TotalAmount>('/transactions/total-recurring-by-time', reportParams(range, accountId)),

  spentRankedByCategory: (range: DateRange, accountId?: number) =>
    get<AmountAndCategory[]>(
      '/transactions/total-spent-ranked-by-category',
      reportParams(range, accountId),
    ),

  incomeExpenseMonthly: (range: DateRange, accountId?: number) =>
    get<MonthlyIncomeExpense[]>(
      '/transactions/income-expense-monthly',
      reportParams(range, accountId),
    ),

  balanceHistory: async (range: DateRange, accountId?: number) => {
    const raw = await get<Record<string, unknown>[]>(
      '/transactions/history-balance',
      reportParams(range, accountId),
    )
    return raw.map((r) => ({
      date: String(r.date ?? r.day),
      income: Number(r.income),
      expense: Number(r.expense),
      net: Number(r.net),
    })) as TimeSeriesPoint[]
  },
}

export const transactionsApi = {
  list: (range: DateRange, accountId?: number) =>
    get<Transaction[]>('/transactions', reportParams(range, accountId)),
}

export const accountsApi = {
  getAll: () => get<Account[]>('/accounts'),
  remove: (accountId: number) => requestDelete<string>(`/accounts/${accountId}`),
  setBalance: (accountId: number, balance: number) =>
    put<{ message: string }>(`/accounts/${accountId}/balance`, { balance }),
}

export const authApi = {
  login: (email: string, password: string, captchaToken?: string) =>
    post<{ token: string }>('/auth/login', { email, password, captchaToken }),
  config: () => get<{ captcha: boolean; siteKey: string }>('/auth/config'),
  requestPasswordReset: (email: string) =>
    post<{ message: string }>('/auth/forgot-password', { email }),
  resetPassword: (email: string, code: string, newPassword: string) =>
    post<{ message: string }>('/auth/reset-password', { email, code, newPassword }),
}

export const profileApi = {
  get: () => get<Profile>('/profile'),
  changePassword: (currentPassword: string, newPassword: string) =>
    post<{ message: string }>('/profile/password', { currentPassword, newPassword }),
}

export interface Insights {
  today: string
  nextBenefitDate: string
  vrBalance: number
  vrSpendingDaysLeft: number
  vrDailySuggested: number | null
  vrDailyNextDays: number | null
  vrSpentToday: number
  isSpendingDay: boolean
  freeBalance: number
  freeDailySuggested: number | null
  monthIncome: number
  monthExpense: number
  alerts: { level: 'info' | 'warn' | 'danger'; title: string; text: string }[]
  advice: string | null
}

export const aiApi = {
  insights: () => get<Insights>('/ai/insights'),
  status: () => get<{ configured: boolean; model: string }>('/ai/status'),
  chat: (question: string, conversation?: number | null) =>
    post<{ answer: string; conversation: number }>('/ai/chat', { question, conversation: conversation ?? null }),
  /** Voz para texto (Whisper no servidor): manda o áudio gravado e recebe o texto. */
  transcribe: async (audio: Blob) => {
    const res = await fetch(new URL(`${BASE_URL}/ai/transcribe`, window.location.origin), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Accept: 'application/json', ...authHeaders() },
      body: audio,
    })
    return handleResponse<{ texto: string }>(res, '/ai/transcribe')
  },
  conversations: () => get<{ conversas: { id: number; titulo: string; atualizada: string; mensagens: number }[] }>('/ai/history'),
  conversation: (id: number) => get<{ id: number; mensagens: { role: 'user' | 'ai'; text: string; em: string }[] }>(`/ai/history/${id}`),
  deleteConversation: (id: number) => requestDelete<{ ok: boolean }>(`/ai/history/${id}`),
  reset: () => post<{ ok: boolean }>('/ai/reset', {}),
  receipt: (image: string, mime: string) =>
    post<{ valor?: number; estabelecimento?: string; categoria?: string; tipo?: 'EXPENSE' | 'INCOME'; data?: string | null; erro?: string }>(
      '/ai/receipt', { image, mime }),
}

export interface RadarData {
  hoje: string
  previsao: {
    saldo_livre: number
    ritmo_diario_30d: number
    gasto_30d: number
    entrada_no_mes: number
    gasto_no_mes: number
    dias_restantes_no_mes: number
    renda_media_mensal_3m: number
    saldo_livre_previsto_fim_do_mes_sem_novas_entradas: number
    saldo_livre_previsto_fim_do_mes_com_renda_media: number
    dias_ate_zerar: number | null
    data_prevista_zerar: string | null
  }
  orcamentos: {
    categoria: string; limite: number; gasto: number; restante: number
    percentual: number; previsto_no_mes: number; situacao: 'ok' | 'atencao' | 'vai_estourar' | 'estourado'
  }[]
  assinaturas: {
    nome: string; categoria: string; valor: number; meses_com_cobranca: number
    ultima_cobranca: string; proxima_prevista: string; atrasada: boolean
  }[]
  compromissos_mensais: number
  fora_do_padrao: { tipo: string; data: string; descricao: string; categoria: string; valor: number; motivo: string }[]
  maiores_gastos_30d: { nome: string; total: number; vezes: number }[]
  metas: { id: string; nome: string; alvo: number; guardado: number; percentual: number; prazo?: string; guardar_por_mes?: number }[]
  agenda: { data: string; titulo: string; valor: number | null }[]
}

export interface AppSettings {
  vrCredit: number | null
  budgets: Record<string, number>
  goals: { id: string; name: string; target: number; saved: number; deadline?: string }[]
}

export const radarApi = { get: () => get<RadarData>('/radar') }

export const settingsApi = {
  get: () => get<AppSettings>('/settings'),
  update: (body: Partial<AppSettings>) => put<AppSettings>('/settings', body),
}

export const securityApi = {
  events: () => get<{ eventos: { quando: string; tipo: string; ip: string; detalhe: string }[]; captcha_ativo: boolean; redis_ativo: boolean }>('/security/events'),
}

export const shortcutsApi = {
  status: () => get<{ ativa: boolean; recentes: { id: number; data: string; descricao: string; valor: number; categoria: string; conta: string }[] }>('/shortcuts/key/status'),
  createKey: () => post<{ key: string }>('/shortcuts/key', {}),
  revokeKey: () => requestDelete<{ ok: boolean }>('/shortcuts/key'),
}

export const categoriesApi = { list: () => get<string[]>('/categories') }

export interface NewTransactionBody {
  type: 'EXPENSE' | 'INCOME'
  category: string
  accountId: number
  amount: string
  description: string
  date?: string
}

export const transactionsCreateApi = {
  create: (body: NewTransactionBody) => post<{ amount: number; newBalance: number }>('/transactions', body),
  /** Mover dinheiro entre contas suas (não é gasto nem entrada). */
  transfer: (body: { fromAccountId: number; toAccountId: number; amount: string; date?: string; note?: string }) =>
    post<{ mensagem: string }>('/transactions/transfer', body),
}

/* ---------- Cartões e faturas ---------- */
export interface CardConfig {
  accountId: number
  nome: string
  fechamento: number | null
  vencimento: number | null
  limite: number | null
  carteira: string[]
  pagaCom: number | null
  desde: string | null
}
export interface InvoiceItem { id: number; data: string; descricao: string; valor: number; tipo: 'compra' | 'estorno' | 'pix_credito'; categoria: string }
export interface Invoice {
  id: string
  mes: string
  inicio: string
  fechamento: string
  vencimento: string
  status: 'aberta' | 'fechada' | 'paga' | 'atrasada' | 'futura'
  total: number
  pago: number
  restante: number
  variacao: number | null
  diasParaFechar: number | null
  diasParaVencer: number
  categorias: { categoria: string; total: number; percentual: number }[]
  lojas: { nome: string; total: number; vezes: number }[]
  itens: InvoiceItem[]
}
export interface InvoicesData {
  configurado: boolean
  motivo?: 'sem_cartao' | 'sem_datas'
  cartoes: CardConfig[]
  cartao?: CardConfig & { saldo: number; divida: number }
  hoje?: string
  faturas?: Invoice[]
  pagamentos?: { id: number; data: string; valor: number; sobra: number }[]
  resumo?: {
    media: number | null
    atual: Invoice | null
    aPagar: Invoice[]
    limiteUsado: number | null
    pesoUltimas3: { categoria: string; total: number; percentual: number }[]
  }
}
export const cardsApi = {
  get: () => get<{ cartoes: CardConfig[]; contas: Account[] }>('/cards'),
  save: (cartoes: Partial<CardConfig>[]) => put<{ cartoes: CardConfig[] }>('/cards', { cartoes }),
}
export const invoicesApi = {
  get: (accountId?: number) => get<InvoicesData>('/invoices', accountId != null ? { accountId: String(accountId) } : {}),
  pay: (body: { cardId: number; fromAccountId: number; amount: string; date?: string }) => post<{ mensagem: string }>('/invoices/pay', body),
}

/* ---------- Investimentos ---------- */
export interface Investment {
  accountId: number
  nome: string
  saldo: number
  desde: string | null
  dias: number
  aportes: number
  resgates: number
  rendimento: number
  pagamentosDeJuros: number
  ultimoJuro: { data: string; valor: number } | null
  taxa: { anualPct: number; mensalPct: number; pctCdi: number | null; porDiaUtil: number; fonte: string } | null
  projecoes: { rotulo: string; diasUteis: number; valor: number; ganho: number }[]
  pctCdi: number | null
  historico: { data: string; tipo: 'aporte' | 'resgate' | 'juros'; valor: number }[]
}
export interface InvestmentsData {
  hoje: string
  cdiAnualPct: number | null
  itens: Investment[]
  configs: { accountId: number; pctCdi: number | null }[]
  total: { saldo: number; rendimento: number; em1Mes: number; em1Ano: number }
}
export const investmentsApi = {
  get: () => get<InvestmentsData>('/investments'),
  save: (investimentos: { accountId: number; pctCdi: number | null }[]) => put<InvestmentsData>('/investments', { investimentos }),
}

/* ---------- Mapa de calor ---------- */
export interface HeatCity {
  cidade: string
  uf: string | null
  pais: string
  lat: number
  lon: number
  total: number
  vezes: number
  percentual: number
  fontes: string[]
  pontos: [number, number, number][]
  lojas: { nome: string; total: number }[]
}
export interface HeatmapData {
  de: string
  ate: string
  escopo: string
  total: number
  mapeado: number
  foraDeCasa: number
  cidades: HeatCity[]
  estados: { uf: string; nome: string; total: number; percentual: number }[]
  paises: { pais: string; total: number }[]
  foraDoMapa: Record<'online' | 'pessoa' | 'desconhecido' | 'sem_local', { total: number; vezes: number }>
}
export type HeatScope = 'tudo' | 'sem_vr' | 'vr' | 'cartao'
export const heatmapApi = {
  get: (range: DateRange, escopo: HeatScope) => get<HeatmapData>('/heatmap', { ...range, escopo }),
  locate: () => post<{ descobertos: number; faltam: number | null; motivo?: string }>('/heatmap/locate', {}),
}
