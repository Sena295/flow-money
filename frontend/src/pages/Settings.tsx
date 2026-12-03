import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Check, Copy, KeyRound, Landmark, Send, ShieldCheck, Smartphone, UserRound, Wallet } from 'lucide-react'
import { ApiError, accountsApi, profileApi, securityApi, shortcutsApi } from '@/lib/api'
import type { Account, Profile } from '@/lib/types'
import { isValuesHidden } from '@/lib/chartUi'
import { useAccounts } from '@/hooks/useAccounts'

const brlFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const brl = { format: (v: number) => (isValuesHidden() ? '••••••' : brlFormat.format(v)) }

/** Aceita "1.234,56", "1234,56" ou "1234.56". */
function parseMoney(text: string): number | null {
  const cleaned = text.trim().replace(/\s/g, '')
  if (!cleaned) return null
  const normalized = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.detail) return err.detail
  return fallback
}

type Feedback = { kind: 'ok' | 'error'; text: string } | null

function Message({ feedback }: { feedback: Feedback }) {
  if (!feedback) return null
  return (
    <p
      role="status"
      className={`text-sm ${feedback.kind === 'ok' ? 'text-data' : 'text-negative'}`}
    >
      {feedback.text}
    </p>
  )
}

/** O app já está instalado (aberto da tela inicial, sem barra do navegador)? */
function isInstalled(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

/** Texto para colar na Apple Intelligence/Siri e montar a automação do Apple Pay. A chave NÃO entra aqui. */
function applePrompt(origin: string): string {
  return `Crie uma automação pessoal no app Atalhos com o gatilho "Transação" (Carteira / Apple Pay), para todos os meus cartões e qualquer comerciante, configurada para "Executar Imediatamente" (sem perguntar antes). Use exatamente estas ações, nesta ordem:

1. "Escolher do Menu" com o prompt "Como documentar?" e três opções: "Rápido", "Digitar", "Falar".
   - Opção "Rápido": ação "Texto" vazia e "Definir Variável" chamada Contexto com esse texto vazio.
   - Opção "Digitar": "Pedir Entrada" do tipo Texto com a pergunta "O que foi?" e "Definir Variável" Contexto com a resposta.
   - Opção "Falar": "Ditar Texto" em Português (Brasil), parando após uma pausa, e "Definir Variável" Contexto com o texto ditado.

2. Depois do menu: "Obter Localização Atual" e, do resultado, "Obter Detalhes de Localizações" para Latitude, Longitude, Cidade e Estado (guarde em variáveis Lat, Lon, Cidade e Estado). Em seguida "Obter Conteúdo do URL" em ${origin}/api/shortcuts/payment com método POST, dois cabeçalhos (X-Flux-Key com o valor COLE_A_CHAVE_AQUI e Content-Type com o valor application/json) e corpo JSON com oito campos, todos do tipo Texto: merchant = o Comerciante da transação; amount = o Valor da transação; card = o Cartão ou Passe da transação; context = a variável Contexto; lat = Lat; lon = Lon; cidade = Cidade; estado = Estado. (A localização alimenta o mapa de calor do Flux; se o iPhone negar a localização, o gasto é registrado assim mesmo.)

3. "Obter Valor do Dicionário" do resultado, chave "mensagem", e "Definir Variável" Mensagem. Depois "Obter Valor do Dicionário" do mesmo resultado, chave "id", e "Definir Variável" Id.

4. "Escolher do Menu" cujo prompt é a variável Mensagem, com duas opções: "Está certo" (sem ações) e "Desfazer".
   - Em "Desfazer": "Obter Conteúdo do URL" em ${origin}/api/shortcuts/undo com método POST, os mesmos dois cabeçalhos e corpo JSON com um campo id (Texto) igual à variável Id; depois "Mostrar Notificação" com o texto "Gasto desfeito".

Não adicione nenhuma outra ação. Deixe o valor do cabeçalho X-Flux-Key exatamente como COLE_A_CHAVE_AQUI, eu colo a chave depois.`
}

/** Texto para a Apple Intelligence/Siri EDITAR os atalhos que já existem: só troca o endereço do servidor. A chave continua a mesma. */
function appleEditPrompt(origin: string): string {
  return `Edite os atalhos que já existem no meu app Atalhos. Não crie atalhos nem automações novas e não apague nada.

1. Na minha automação pessoal com o gatilho "Transação" (Carteira / Apple Pay), procure as ações "Obter Conteúdo do URL". Em cada uma, troque só o endereço do servidor (a parte antes de /api/...), que hoje é https://flow.example.com, por ${origin}. Os endereços devem ficar exatamente assim:
   - o que termina em /api/shortcuts/payment passa a ser ${origin}/api/shortcuts/payment
   - o que termina em /api/shortcuts/undo passa a ser ${origin}/api/shortcuts/undo

2. No atalho "Registrar no Flux", na ação "Obter Conteúdo do URL", troque o endereço para ${origin}/api/shortcuts/note.

3. Nos dois atalhos, logo antes do "Obter Conteúdo do URL" que envia o gasto (payment e note), adicione "Obter Localização Atual" e "Obter Detalhes de Localizações" para Latitude, Longitude, Cidade e Estado, e acrescente ao corpo JSON quatro campos do tipo Texto: lat = Latitude, lon = Longitude, cidade = Cidade, estado = Estado. Isso alimenta o mapa de calor do Flux; se a localização falhar, o gasto continua sendo registrado.

Fora isso, não mude nada: mantenha o método POST, os cabeçalhos X-Flux-Key e Content-Type com os mesmos valores de agora (não altere a chave), o corpo JSON com os mesmos campos e variáveis, os menus, as notificações e a opção "Executar Imediatamente".`
}

/** Chave do Atalho do iPhone (Apple Pay): gerada aqui, mostrada uma única vez e guardada só como hash. */
function ShortcutCard() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof shortcutsApi.status>> | null>(null)
  const [newKey, setNewKey] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const load = useCallback(() => { shortcutsApi.status().then(setStatus).catch(() => undefined) }, [])
  useEffect(load, [load])

  async function generate() {
    if (status?.ativa && !window.confirm('Gerar uma chave nova desliga a chave atual (o atalho do iPhone para de funcionar até você trocar a chave nele). Continuar?')) return
    setNewKey((await shortcutsApi.createKey()).key)
    setCopied(false)
    load()
  }
  async function revoke() {
    if (!window.confirm('Revogar a chave? O atalho do iPhone para de enviar gastos.')) return
    await shortcutsApi.revokeKey()
    setNewKey(null)
    load()
  }
  const [promptCopied, setPromptCopied] = useState(false)
  async function copyPrompt() {
    try { await navigator.clipboard.writeText(applePrompt(window.location.origin)); setPromptCopied(true) } catch { /* ver docs/APPLE-PAY-ATALHOS.md */ }
  }
  const [editCopied, setEditCopied] = useState(false)
  async function copyEditPrompt() {
    try { await navigator.clipboard.writeText(appleEditPrompt(window.location.origin)); setEditCopied(true) } catch { /* ver docs/APPLE-PAY-ATALHOS.md */ }
  }
  async function copy() {
    if (!newKey) return
    try { await navigator.clipboard.writeText(newKey); setCopied(true) } catch { /* o usuário copia à mão */ }
  }

  return (
    <Card icon={Wallet} eyebrow="Integração" title="Apple Pay (Atalhos)">
      <p className="text-sm text-fg-muted">
        Cada pagamento na Carteira vira um gasto aqui, com categoria sugerida pela IA. O passo a passo para montar o atalho está em <strong className="text-fg">docs/APPLE-PAY-ATALHOS.md</strong>.
      </p>
      <p className="font-mono text-xs text-fg-muted break-all">{window.location.origin}/api/shortcuts/payment</p>
      {newKey && (
        <div className="rounded-xl border border-brand/40 bg-brand/10 p-3 text-sm">
          <div className="mb-1 text-fg">Sua chave (aparece só agora; copie e cole no atalho):</div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg bg-surface px-2 py-1.5 font-mono text-xs text-fg">{newKey}</code>
            <button type="button" onClick={copy} className="flex shrink-0 items-center gap-1 rounded-lg border border-edge px-2 py-1.5 text-xs text-fg-muted hover:text-fg">
              <Copy className="size-3.5" /> {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        </div>
      )}
      <div className="rounded-xl border border-brand/40 p-3 text-sm text-fg-muted">
        <div className="mb-2">Já tem o atalho montado? Copie este texto e cole na Apple Intelligence / Siri / Atalhos: ele só troca o endereço antigo pelo deste site (<strong className="text-fg">{window.location.host}</strong>) e mantém a chave, os campos e os menus como estão.</div>
        <button type="button" onClick={copyEditPrompt} className="flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs text-fg hover:border-brand">
          <Copy className="size-3.5" /> {editCopied ? 'Prompt copiado' : 'Copiar prompt para editar o atalho existente'}
        </button>
      </div>
      <div className="rounded-xl border border-edge p-3 text-sm text-fg-muted">
        <div className="mb-2">Prefere que o iPhone monte o atalho do zero? Copie este texto e cole na Apple Intelligence / Siri / Atalhos (a chave <strong className="text-fg">não</strong> vai no texto: você cola depois).</div>
        <button type="button" onClick={copyPrompt} className="flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs text-fg hover:border-brand">
          <Copy className="size-3.5" /> {promptCopied ? 'Prompt copiado' : 'Copiar prompt para a Apple Intelligence'}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={generate} className="rounded-xl bg-brand px-3 py-2 text-sm font-medium text-background">
          {status?.ativa ? 'Gerar chave nova' : 'Gerar chave do atalho'}
        </button>
        {status?.ativa && (
          <button type="button" onClick={revoke} className="rounded-xl border border-edge px-3 py-2 text-sm text-fg-muted hover:text-negative">Revogar</button>
        )}
        <span className="text-xs text-fg-muted">{status?.ativa ? 'Chave ativa' : 'Sem chave'}</span>
      </div>
      {status && status.recentes.length > 0 && (
        <div>
          <div className="mb-2 text-xs text-fg-muted">Últimos registros pelo Apple Pay</div>
          <ul className="space-y-1.5">
            {status.recentes.slice(0, 5).map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 rounded-lg border border-edge px-3 py-2 text-xs">
                <span className="min-w-0 truncate text-fg">{r.descricao} <span className="text-fg-muted">· {r.categoria} · {r.conta}</span></span>
                <span className="whitespace-nowrap font-mono tabular-nums text-fg">{brl.format(r.valor)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}

/** Camadas de proteção e bloqueios recentes (o escudo do servidor bane IPs que fazem varredura ou força bruta). */
function SecurityCard() {
  const [data, setData] = useState<Awaited<ReturnType<typeof securityApi.events>> | null>(null)
  useEffect(() => { securityApi.events().then(setData).catch(() => undefined) }, [])
  const layers = [
    ['HTTPS e túnel criptografado (Cloudflare)', true],
    ['Limite de tentativas no nginx e no servidor', true],
    ['Escudo: bane IP que faz varredura ou inundação', true],
    ['Cache/contadores no Redis', data?.redis_ativo ?? false],
    ['CAPTCHA no login (após 3 erros)', data?.captcha_ativo ?? false],
  ] as const
  return (
    <Card icon={ShieldCheck} eyebrow="Proteção" title="Segurança">
      <ul className="space-y-1.5 text-sm">
        {layers.map(([label, on]) => (
          <li key={label} className="flex items-center justify-between gap-3">
            <span className="text-fg">{label}</span>
            <span className={`text-xs ${on ? 'text-data' : 'text-fg-muted'}`}>{on ? 'ativo' : 'desligado'}</span>
          </li>
        ))}
      </ul>
      <div>
        <div className="mb-2 text-xs text-fg-muted">Bloqueios recentes</div>
        {!data || data.eventos.length === 0 ? (
          <p className="rounded-xl border border-dashed border-edge px-3 py-4 text-center text-sm text-fg-muted">Nenhum bloqueio recente.</p>
        ) : (
          <ul className="space-y-1.5">
            {data.eventos.slice(0, 8).map((e, i) => (
              <li key={i} className="rounded-lg border border-edge px-3 py-2 text-xs">
                <div className="font-mono text-fg-muted">{new Date(e.quando).toLocaleString('pt-BR')} · {e.ip}</div>
                <div className="text-fg">{e.detalhe}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}

function Card({ icon: Icon, eyebrow, title, children }: {
  icon: typeof UserRound
  eyebrow: string
  title: string
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-edge bg-surface p-5">
      <div className="flex items-center justify-between">
        <div className="flex flex-col gap-1">
          <span className="eyebrow text-fg-muted">{eyebrow}</span>
          <h2 className="font-serif text-xl font-semibold tracking-tight text-fg">{title}</h2>
        </div>
        <span className="flex size-8 items-center justify-center rounded-lg bg-surface-raised text-fg-muted">
          <Icon className="size-4" strokeWidth={1.8} />
        </span>
      </div>
      {children}
    </section>
  )
}

const inputClass =
  'w-full rounded-xl border border-edge bg-background px-3 py-2 text-sm text-fg outline-none transition-colors focus:border-brand'
const buttonClass =
  'rounded-xl border border-edge bg-surface-raised px-4 py-2 text-sm text-fg transition-colors hover:border-brand disabled:cursor-not-allowed disabled:opacity-50'

function AccountRow({ account, onSaved }: { account: Account; onSaved: () => void }) {
  const [value, setValue] = useState(account.amount.toFixed(2).replace('.', ','))
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>(null)

  useEffect(() => {
    setValue(account.amount.toFixed(2).replace('.', ','))
  }, [account.amount])

  async function save(event: FormEvent) {
    event.preventDefault()
    const parsed = parseMoney(value)
    if (parsed === null) {
      setFeedback({ kind: 'error', text: 'Digite um valor válido, ex.: 1.234,56' })
      return
    }
    setSaving(true)
    setFeedback(null)
    try {
      await accountsApi.setBalance(account.accountId, parsed)
      setFeedback({ kind: 'ok', text: 'Saldo atualizado.' })
      onSaved()
    } catch (err) {
      setFeedback({ kind: 'error', text: errorText(err, 'Não foi possível salvar o saldo.') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-2 rounded-xl border border-edge p-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-fg">{account.description}</span>
        <span className="font-mono text-xs text-fg-muted">atual {brl.format(account.amount)}</span>
      </div>
      <div className="flex items-center gap-2">
        <input
          aria-label={`Saldo de ${account.description}`}
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className={inputClass}
        />
        <button type="submit" disabled={saving} className={buttonClass}>
          {saving ? 'Salvando…' : 'Salvar'}
        </button>
      </div>
      <Message feedback={feedback} />
    </form>
  )
}

function PasswordForm() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (next.length < 8) {
      setFeedback({ kind: 'error', text: 'A nova senha precisa ter pelo menos 8 caracteres.' })
      return
    }
    if (next !== confirm) {
      setFeedback({ kind: 'error', text: 'A confirmação não é igual à nova senha.' })
      return
    }
    setSaving(true)
    setFeedback(null)
    try {
      await profileApi.changePassword(current, next)
      setFeedback({ kind: 'ok', text: 'Senha atualizada.' })
      setCurrent('')
      setNext('')
      setConfirm('')
    } catch (err) {
      setFeedback({ kind: 'error', text: errorText(err, 'Não foi possível trocar a senha.') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm text-fg-muted">
        Senha atual
        <input type="password" autoComplete="current-password" value={current}
          onChange={(e) => setCurrent(e.target.value)} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-sm text-fg-muted">
        Nova senha (mínimo 8 caracteres)
        <input type="password" autoComplete="new-password" value={next}
          onChange={(e) => setNext(e.target.value)} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-sm text-fg-muted">
        Repita a nova senha
        <input type="password" autoComplete="new-password" value={confirm}
          onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
      </label>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={saving || !current || !next} className={buttonClass}>
          {saving ? 'Salvando…' : 'Trocar senha'}
        </button>
        <Message feedback={feedback} />
      </div>
    </form>
  )
}

export function Settings() {
  const accounts = useAccounts()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileError, setProfileError] = useState<string | null>(null)

  const loadProfile = useCallback(async () => {
    try {
      setProfile(await profileApi.get())
      setProfileError(null)
    } catch {
      setProfileError('Não foi possível carregar os dados da conta.')
    }
  }, [])

  useEffect(() => {
    void loadProfile()
    // O vínculo do Telegram acontece fora desta tela (/start no bot): revalida ao voltar para a janela.
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadProfile()
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [loadProfile])

  return (
    <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      <header className="mb-6 flex flex-col gap-1 sm:mb-8">
        <span className="eyebrow text-brand">Flux</span>
        <h1 className="font-serif text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
          Configurações
        </h1>
        <p className="text-sm text-fg-muted">Conta, Telegram, saldos e senha.</p>
      </header>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {!isInstalled() && (
          <Card icon={Smartphone} eyebrow="Aplicativo" title="Instalar no iPhone">
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-fg-muted">
              <li>Abra este endereço no <strong className="text-fg">Safari</strong> do iPhone.</li>
              <li>Toque em <strong className="text-fg">Compartilhar</strong> (quadrado com seta para cima).</li>
              <li>Escolha <strong className="text-fg">Adicionar à Tela de Início</strong> e confirme em Adicionar.</li>
              <li>Abra pelo ícone <strong className="text-fg">Flux</strong>: ele abre em tela cheia, como um aplicativo.</li>
            </ol>
          </Card>
        )}
        <ShortcutCard />
        <SecurityCard />
        <Card icon={UserRound} eyebrow="Conta" title="Seus dados">
          {profileError ? (
            <p className="text-sm text-negative">{profileError}</p>
          ) : profile ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-fg-muted">Nome</dt>
              <dd className="text-fg">{profile.name}</dd>
              <dt className="text-fg-muted">E-mail</dt>
              <dd className="text-fg">{profile.email}</dd>
            </dl>
          ) : (
            <div className="h-10 w-48 animate-pulse rounded-md bg-surface-raised" />
          )}
        </Card>

        <Card icon={Send} eyebrow="Integração" title="Telegram">
          {profile ? (
            <div className="flex flex-col gap-3 text-sm">
              <p className="flex items-center gap-2">
                {profile.telegramLinked ? (
                  <>
                    <Check className="size-4 text-data" strokeWidth={2} />
                    <span className="text-fg">Conta vinculada ao Telegram.</span>
                  </>
                ) : (
                  <span className="text-negative">Conta ainda não vinculada.</span>
                )}
              </p>
              {!profile.telegramLinked && (
                <p className="text-fg-muted">
                  Abra {profile.telegramBot ? <strong className="text-fg">@{profile.telegramBot}</strong> : 'o bot'} no
                  Telegram e envie <code className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-fg">/start</code>.
                  O vínculo é feito na hora e permite recuperar a senha por lá.
                </p>
              )}
              <p className="font-mono text-xs text-fg-muted">Bot: {profile.telegramStatus}</p>
            </div>
          ) : (
            <div className="h-10 w-48 animate-pulse rounded-md bg-surface-raised" />
          )}
        </Card>

        <Card icon={Landmark} eyebrow="Contas" title="Saldos cadastrados">
          {accounts.error ? (
            <p className="text-sm text-negative">Não foi possível carregar as contas.</p>
          ) : accounts.loading && accounts.data.length === 0 ? (
            <div className="h-10 w-48 animate-pulse rounded-md bg-surface-raised" />
          ) : (
            <div className="flex flex-col gap-3">
              {accounts.data.map((account) => (
                <AccountRow key={account.accountId} account={account} onSaved={() => void accounts.reload()} />
              ))}
              <p className="text-xs text-fg-muted">
                O saldo é só o valor cadastrado da conta; os lançamentos do histórico não o alteram.
              </p>
            </div>
          )}
        </Card>

        <Card icon={KeyRound} eyebrow="Segurança" title="Trocar senha">
          <PasswordForm />
        </Card>
      </div>
    </main>
  )
}
