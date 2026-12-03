import { useEffect, useRef, useState } from 'react'
import { History, Mic, RotateCcw, Send, Sparkles, Square, Trash2, X } from 'lucide-react'
import { ApiError, aiApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { RichText } from '@/components/RichText'
import { InsightsPanel } from '@/components/InsightsPanel'

interface Message {
  role: 'user' | 'ai'
  text: string
  error?: boolean
}

const SUGGESTIONS = [
  'Faça um estudo completo das minhas finanças',
  'Quanto posso gastar por dia até 12/12?',
  'Quanto gastei por mês neste ano?',
  'Quais categorias mais pesam nos meus gastos?',
  'Em quais meses a entrada não cobriu o gasto?',
  'Quanto sobrou até agora?',
]

/** Conversa com o Gemini sobre os lançamentos (o backend monta o contexto e guarda a chave). */
export function Assistant() {
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [conversation, setConversation] = useState<number | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [past, setPast] = useState<{ id: number; titulo: string; atualizada: string; mensagens: number }[]>([])
  const endRef = useRef<HTMLDivElement>(null)
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const canRecord = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'

  /** Toque para gravar, toque de novo para parar: o Whisper do servidor transcreve e a pergunta já vai para o assistente. */
  async function toggleRecording() {
    if (recording) { recorder.current?.stop(); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t))
      const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
      chunks.current = []
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.current.push(e.data) }
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        setRecording(false)
        const blob = new Blob(chunks.current, { type: rec.mimeType || 'audio/webm' })
        setTranscribing(true)
        aiApi.transcribe(blob)
          .then(({ texto }) => {
            if (texto.trim()) void send(texto)
            else setMessages((m) => [...m, { role: 'ai', text: 'Não consegui ouvir nada. Chegue mais perto do microfone e tente de novo.', error: true }])
          })
          .catch((e) => setMessages((m) => [...m, { role: 'ai', text: e instanceof ApiError && e.detail ? e.detail : 'Não consegui transcrever o áudio agora.', error: true }]))
          .finally(() => setTranscribing(false))
      }
      recorder.current = rec
      rec.start()
      setRecording(true)
    } catch {
      setMessages((m) => [...m, { role: 'ai', text: 'Sem acesso ao microfone. Libere o microfone para o Flux nas permissões do navegador/iPhone.', error: true }])
    }
  }

  function loadConversation(id: number) {
    aiApi.conversation(id).then((r) => {
      setConversation(id)
      setMessages(r.mensagens.map((m) => ({ role: m.role, text: m.text })))
      setShowHistory(false)
    }).catch(() => undefined)
  }

  function refreshHistory() {
    aiApi.conversations().then((r) => setPast(r.conversas)).catch(() => undefined)
  }

  // Ao abrir a aba, retoma a última conversa em vez de começar do zero.
  useEffect(() => {
    aiApi.conversations().then((r) => {
      setPast(r.conversas)
      if (r.conversas[0]) loadConversation(r.conversas[0].id)
    }).catch(() => undefined)
  }, [])

  useEffect(() => {
    aiApi
      .status()
      .then((s) => setConfigured(s.configured))
      .catch(() => setConfigured(false))
  }, [])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, busy])

  async function send(question: string) {
    const q = question.trim()
    if (!q || busy) return
    setInput('')
    setBusy(true)
    setMessages((m) => [...m, { role: 'user', text: q }])
    try {
      const { answer, conversation: id } = await aiApi.chat(q, conversation)
      setConversation(id)
      setMessages((m) => [...m, { role: 'ai', text: answer || 'Sem resposta.' }])
      refreshHistory()
    } catch (e) {
      const text = e instanceof ApiError
        ? (e.detail ?? `Não foi possível falar com a IA (${e.message}). Tente de novo.`)
        : 'Sem conexão com o Flux. Verifique a internet e tente de novo.'
      setMessages((m) => [...m, { role: 'ai', text, error: true }])
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 md:overflow-hidden lg:px-8 lg:py-8">
      <header className="mb-4 flex flex-col gap-1">
        <span className="eyebrow text-brand">Flux</span>
        <h1 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
          <Sparkles className="size-7 text-brand" strokeWidth={1.8} /> Assistente
        </h1>
        <p className="text-sm text-fg-muted">
          Pergunte sobre seus gastos e entradas. Transferências entre suas contas não contam como gasto.
        </p>
      </header>

      <InsightsPanel className="mb-4" />

      {configured === false && (
        <div className="mb-4 rounded-xl border border-negative/40 bg-negative/10 px-4 py-3 text-sm text-negative">
          IA não configurada: coloque GEMINI_API_KEY no .env e recrie o backend.
        </div>
      )}

      <div className="min-h-[55dvh] flex-1 space-y-3 overflow-y-auto rounded-xl border border-edge bg-surface/40 p-4 md:min-h-0">
        {messages.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => send(s)}
                className="rounded-full border border-edge px-3 py-1.5 text-sm text-fg-muted transition-colors hover:bg-surface-raised hover:text-fg"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={cn('flex', m.role === 'user' && 'justify-end')}>
            <div
              className={cn(
                'max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm',
                m.role === 'user' ? 'bg-brand-soft text-fg' : 'bg-surface-raised text-fg',
                m.error && 'border border-negative/40 text-negative',
              )}
            >
              {m.role === 'ai' && !m.error ? <RichText text={m.text} className="space-y-1" /> : m.text}
            </div>
          </div>
        ))}
        {busy && <p className="text-sm text-fg-muted">Pensando…</p>}
        <div ref={endRef} />
      </div>

      <form
        className="sticky bottom-0 mt-3 flex gap-2 bg-background pb-1 pt-2"
        onSubmit={(e) => {
          e.preventDefault()
          void send(input)
        }}
      >
        <button
          type="button"
          title="Nova conversa"
          aria-label="Nova conversa"
          onClick={() => { setMessages([]); setConversation(null) }}
          className="flex shrink-0 items-center justify-center rounded-xl border border-edge px-3 text-fg-muted transition-colors hover:text-fg"
        >
          <RotateCcw className="size-4" />
        </button>
        <button
          type="button"
          title="Histórico de conversas"
          aria-label="Histórico de conversas"
          onClick={() => { refreshHistory(); setShowHistory(true) }}
          className="flex shrink-0 items-center justify-center rounded-xl border border-edge px-3 text-fg-muted transition-colors hover:text-fg"
        >
          <History className="size-4" />
        </button>
        {canRecord && (
          <button
            type="button"
            title={recording ? 'Parar e enviar' : 'Falar com o assistente'}
            aria-label={recording ? 'Parar e enviar' : 'Falar com o assistente'}
            onClick={() => void toggleRecording()}
            disabled={busy || transcribing}
            className={cn(
              'flex shrink-0 items-center justify-center rounded-xl border px-3 transition-colors disabled:opacity-50',
              recording ? 'animate-pulse border-negative bg-negative/10 text-negative' : 'border-edge text-fg-muted hover:text-fg',
            )}
          >
            {recording ? <Square className="size-4" /> : <Mic className="size-4" />}
          </button>
        )}
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={recording ? 'Ouvindo… toque no quadrado para enviar' : transcribing ? 'Transcrevendo…' : 'Ex.: quanto gastei com mercado em outubro?'}
          className="min-w-0 flex-1 rounded-xl border border-edge bg-surface px-4 py-2.5 text-sm text-fg outline-none focus:border-brand"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-background disabled:opacity-50"
        >
          <Send className="size-4" /> Enviar
        </button>
      </form>
      {showHistory && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={() => setShowHistory(false)}>
          <div onClick={(e) => e.stopPropagation()} className="flex max-h-[80dvh] w-full max-w-md flex-col rounded-t-2xl border border-edge bg-surface-raised p-5 sm:rounded-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-serif text-xl font-semibold text-fg">Conversas</h2>
              <button type="button" aria-label="Fechar" onClick={() => setShowHistory(false)} className="text-fg-muted hover:text-fg"><X className="size-5" /></button>
            </div>
            <ul className="space-y-2 overflow-y-auto">
              {past.length === 0 && <li className="text-sm text-fg-muted">Nenhuma conversa salva ainda.</li>}
              {past.map((c) => (
                <li key={c.id} className={cn('flex items-center gap-2 rounded-xl border px-3 py-2', c.id === conversation ? 'border-brand' : 'border-edge')}>
                  <button type="button" onClick={() => loadConversation(c.id)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-sm text-fg">{c.titulo || 'Conversa'}</span>
                    <span className="text-xs text-fg-muted">{new Date(c.atualizada).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · {c.mensagens} mensagens</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Apagar conversa"
                    onClick={() => {
                      void aiApi.deleteConversation(c.id).then(() => {
                        if (c.id === conversation) { setMessages([]); setConversation(null) }
                        refreshHistory()
                      })
                    }}
                    className="text-fg-muted hover:text-negative"
                  ><Trash2 className="size-4" /></button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </main>
  )
}
