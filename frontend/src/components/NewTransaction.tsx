import { useEffect, useState } from 'react'
import { Camera, Plus, X } from 'lucide-react'
import { ApiError, aiApi, categoriesApi, transactionsCreateApi } from '@/lib/api'
import { useAccounts } from '@/hooks/useAccounts'
import { Segmented } from '@/lib/chartUi'
import { cn } from '@/lib/utils'

const inputClass =
  'w-full rounded-xl border border-edge bg-surface px-3 py-2.5 text-sm text-fg outline-none [color-scheme:dark] focus:border-brand'

function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Reduz a foto (lado maior 1600 px, JPEG) para enviar rápido pelo celular; devolve só o base64. */
async function shrinkImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.82).split(',')[1]
}

/** Botão flutuante + formulário para lançar gasto/entrada pelo site (antes só pelo Telegram). */
export function NewTransaction({ onSaved }: { onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const accounts = useAccounts()
  const [categories, setCategories] = useState<string[]>([])
  const [type, setType] = useState<'EXPENSE' | 'INCOME' | 'TRANSFER'>('EXPENSE')
  const [toAccountId, setToAccountId] = useState('')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState('')
  const [accountId, setAccountId] = useState('')
  const [date, setDate] = useState(today())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)

  useEffect(() => {
    if (open && categories.length === 0) categoriesApi.list().then(setCategories).catch(() => undefined)
  }, [open, categories.length])

  function reset() {
    setAmount(''); setDescription(''); setDate(today()); setError(null)
  }

  async function readReceipt(file: File | undefined) {
    if (!file) return
    setReading(true); setError(null)
    try {
      const r = await aiApi.receipt(await shrinkImage(file), 'image/jpeg')
      if (r.erro || !r.valor) { setError(r.erro ?? 'Não consegui ler o comprovante.'); return }
      setAmount(r.valor.toFixed(2).replace('.', ','))
      if (r.estabelecimento) setDescription(r.estabelecimento)
      if (r.categoria && categories.includes(r.categoria)) setCategory(r.categoria)
      if (r.data) setDate(r.data)
      setType(r.tipo === 'INCOME' ? 'INCOME' : 'EXPENSE')
    } catch (err) {
      setError(err instanceof ApiError && err.detail ? err.detail : 'Não consegui ler o comprovante agora.')
    } finally {
      setReading(false)
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      if (type === 'TRANSFER') {
        await transactionsCreateApi.transfer({ fromAccountId: Number(accountId), toAccountId: Number(toAccountId), amount, date, note: description })
      } else {
        await transactionsCreateApi.create({ type, category, accountId: Number(accountId), amount, description, date })
      }
      reset(); setOpen(false); onSaved()
    } catch (err) {
      setError(err instanceof ApiError && err.detail ? err.detail : 'Não foi possível registrar.')
    } finally {
      setBusy(false)
    }
  }

  const valid = Number(amount.replace(',', '.')) > 0 && accountId &&
    (type === 'TRANSFER' ? toAccountId && toAccountId !== accountId : description.trim() && category)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Novo lançamento"
        title="Novo lançamento"
        className="fixed bottom-[calc(env(safe-area-inset-bottom)+78px)] right-4 z-30 flex size-12 items-center justify-center rounded-full bg-brand text-background shadow-lg shadow-black/50 transition-transform hover:scale-105 active:scale-95 md:right-[max(1.5rem,calc(50%-250px-4rem))]"
      >
        <Plus className="size-6" />
      </button>

      {open && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onClick={() => setOpen(false)}>
          <form
            onSubmit={submit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3 rounded-t-2xl border border-edge bg-surface-raised p-5 sm:rounded-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-xl font-semibold text-fg">Novo lançamento</h2>
              <button type="button" aria-label="Fechar" onClick={() => setOpen(false)} className="text-fg-muted hover:text-fg"><X className="size-5" /></button>
            </div>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-edge px-3 py-2.5 text-sm text-fg-muted transition-colors hover:text-fg">
              <Camera className="size-4" />
              {reading ? 'Lendo o comprovante…' : 'Ler comprovante (foto ou imagem)'}
              <input type="file" accept="image/*" className="hidden" disabled={reading} onChange={(e) => { void readReceipt(e.target.files?.[0]); e.target.value = '' }} />
            </label>
            <Segmented value={type} onChange={setType} options={[{ value: 'EXPENSE', label: 'Gasto' }, { value: 'INCOME', label: 'Entrada' }, { value: 'TRANSFER', label: 'Mover' }]} />
            <input aria-label="Valor" inputMode="decimal" placeholder="Valor (ex.: 25,90)" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
            <input aria-label="Descrição" placeholder={type === 'TRANSFER' ? 'Observação (opcional)' : 'Descrição (ex.: Almoço)'} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
            {type === 'TRANSFER' ? (
              <div className="grid grid-cols-2 gap-3">
                <select aria-label="Sai da conta" value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputClass}>
                  <option value="">Sai de…</option>
                  {accounts.data.map((a) => <option key={a.accountId} value={a.accountId}>{a.description}</option>)}
                </select>
                <select aria-label="Vai para a conta" value={toAccountId} onChange={(e) => setToAccountId(e.target.value)} className={inputClass}>
                  <option value="">Vai para…</option>
                  {accounts.data.filter((a) => String(a.accountId) !== accountId).map((a) => <option key={a.accountId} value={a.accountId}>{a.description}</option>)}
                </select>
              </div>
            ) : (
            <div className="grid grid-cols-2 gap-3">
              <select aria-label="Categoria" value={category} onChange={(e) => setCategory(e.target.value)} className={inputClass}>
                <option value="">Categoria…</option>
                {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select aria-label="Conta" value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputClass}>
                <option value="">Conta…</option>
                {accounts.data.map((a) => <option key={a.accountId} value={a.accountId}>{a.description}</option>)}
              </select>
            </div>
            )}
            <input aria-label="Data" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className={inputClass} />
            {error && <p className="text-sm text-negative">{error}</p>}
            <button type="submit" disabled={!valid || busy} className={cn('w-full rounded-xl bg-brand py-2.5 text-sm font-medium text-background', (!valid || busy) && 'opacity-50')}>
              {busy ? 'Salvando…' : 'Registrar'}
            </button>
          </form>
        </div>
      )}
    </>
  )
}
