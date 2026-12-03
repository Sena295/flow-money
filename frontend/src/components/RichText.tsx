import { Fragment, type ReactNode } from 'react'
import { useCurrency } from '@/contexts/CurrencyContext'
import { maskMoney } from '@/lib/utils'

/** Renderiza o texto simples da IA: **negrito**, quebras de linha e marcadores, sem HTML cru. */
export function RichText({ text, className }: { text: string; className?: string }) {
  const { valuesVisible } = useCurrency()
  const lines = maskMoney(text, !valuesVisible).replace(/\r/g, '').split('\n')
  return (
    <div className={className}>
      {lines.map((line, i) => (
        <p key={i} className={line.trim() === '' ? 'h-2' : undefined}>
          {inline(line)}
        </p>
      ))}
    </div>
  )
}

function inline(line: string): ReactNode {
  // Marcadores "* item" / "- item" viram "•"; "**x**" vira negrito.
  const clean = line.replace(/^\s*[*-]\s+/, '• ')
  return clean.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : (
      <Fragment key={i}>{part.replace(/\*\*/g, '')}</Fragment>
    ),
  )
}
