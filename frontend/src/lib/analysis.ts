import type { Transaction } from './types'

/** Categoria usada para estornos/reembolsos: reduz o gasto em vez de contar como renda. */
export const REFUND_CATEGORY = 'Estorno'

export type Kind = 'income' | 'refund' | 'expense' | 'transfer'

export const KIND_LABEL: Record<Kind, string> = {
  income: 'Entrada',
  refund: 'Estorno',
  expense: 'Saída',
  transfer: 'Transferência',
}

/**
 * Como cada lançamento entra nas contas:
 * - income: renda de verdade (conta como entrada);
 * - refund: estorno/reembolso (abate dos gastos);
 * - expense: gasto;
 * - transfer: dinheiro movido entre contas suas (não é gasto nem renda).
 */
export function kindOf(tx: Transaction): Kind {
  if (tx.operationType === 'TRANSFER') return 'transfer'
  if (tx.operationType === 'INCOME') {
    return tx.categoryDescription === REFUND_CATEGORY ? 'refund' : 'income'
  }
  return 'expense'
}

export interface Totals {
  income: number
  refunds: number
  expenses: number
  transfers: number
  /** Gastos já abatidos os estornos. */
  netExpenses: number
  /** Renda − gastos líquidos: quanto sobrou (ou faltou). */
  balance: number
  count: number
}

export function totalsOf(list: Transaction[]): Totals {
  let income = 0
  let refunds = 0
  let expenses = 0
  let transfers = 0
  for (const tx of list) {
    const value = Number(tx.amount)
    switch (kindOf(tx)) {
      case 'income':
        income += value
        break
      case 'refund':
        refunds += value
        break
      case 'expense':
        expenses += value
        break
      case 'transfer':
        transfers += value
        break
    }
  }
  const netExpenses = expenses - refunds
  return { income, refunds, expenses, transfers, netExpenses, balance: income - netExpenses, count: list.length }
}

export function groupBy<T, K extends string>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>()
  for (const item of items) {
    const k = key(item)
    const bucket = map.get(k)
    if (bucket) bucket.push(item)
    else map.set(k, [item])
  }
  return map
}

export const monthOf = (tx: Transaction): string => tx.date.slice(0, 7)

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** '2026-05' → 'mai/2026' */
export function monthLabel(month: string): string {
  const [year, m] = month.split('-')
  return `${MONTHS[Number(m) - 1] ?? m}/${year}`
}

/** '2026-05-09' → '09/05/2026' (sem passar por Date, para não deslocar o fuso). */
export function dateLabel(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

export function percent(part: number, whole: number): string {
  if (!whole) return '0%'
  return `${((part / whole) * 100).toFixed(1).replace('.', ',')}%`
}

/** Baixa as linhas como CSV (separador ';' e vírgula decimal, para abrir direto no Excel pt-BR). */
export function downloadCsv(filename: string, rows: (string | number)[][]): void {
  const cell = (value: string | number) => {
    const text = typeof value === 'number' ? String(value).replace('.', ',') : value
    return /[;"\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const csv = '﻿' + rows.map((row) => row.map(cell).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
