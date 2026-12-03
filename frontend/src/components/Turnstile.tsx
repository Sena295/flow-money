import { useEffect, useRef } from 'react'

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, options: { sitekey: string; callback: (token: string) => void; theme?: string; language?: string }) => string
      reset: (widgetId?: string) => void
      remove: (widgetId?: string) => void
    }
  }
}

let scriptPromise: Promise<void> | null = null

/** Carrega o script do Turnstile (CAPTCHA da Cloudflare) uma única vez. */
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve()
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('Não foi possível carregar o CAPTCHA.'))
    document.head.appendChild(s)
  })
  return scriptPromise
}

/** CAPTCHA Turnstile; `resetKey` muda quando é preciso um token novo (ex.: depois de uma tentativa de login). */
export function Turnstile({ siteKey, onToken, resetKey }: { siteKey: string; onToken: (token: string) => void; resetKey: number }) {
  const box = useRef<HTMLDivElement>(null)
  const widget = useRef<string | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    void loadScript().then(() => {
      if (cancelled || !box.current || !window.turnstile) return
      if (widget.current) window.turnstile.remove(widget.current)
      widget.current = window.turnstile.render(box.current, { sitekey: siteKey, callback: onToken, theme: 'dark', language: 'pt-br' })
    }).catch(() => undefined)
    return () => {
      cancelled = true
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current)
      widget.current = undefined
    }
  }, [siteKey, resetKey, onToken])

  return <div ref={box} className="flex justify-center" />
}
