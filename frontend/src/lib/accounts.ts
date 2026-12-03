import type { Account } from './types'

/**
 * VR/VA é uma carteira de benefício. Ela continua disponível no seletor,
 * mas não compõe o agregado financeiro de "Todas".
 */
export function isBenefitAccount(account: Pick<Account, 'description'>): boolean {
  const normalized = String(account.description ?? '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  return normalized === 'vr'
    || normalized === 'va'
    || normalized.startsWith('vr ')
    || normalized.startsWith('vr-')
    || normalized.startsWith('vale refeicao')
    || normalized.startsWith('vale alimentacao')
    || normalized.startsWith('vale-refeicao')
    || normalized.startsWith('vale-alimentacao')
}

export function accountAmount(amount: Account['amount']): number {
  const parsed = typeof amount === 'number' ? amount : Number(amount)
  return Number.isFinite(parsed) ? parsed : 0
}
