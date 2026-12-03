// Paleta dos gráficos derivada dos tokens do tema (index.css).
// Mantém contraste no fundo escuro e reaproveita a identidade do projeto.

/** Papéis semânticos — batem com --color-data / --color-negative / --color-brand. */
export const CHART = {
  income: '#f1f2f4', // --color-data (branco)
  expense: '#f26d6d', // --color-negative (vermelho)
  brand: '#c9ced6', // --color-brand (vermelho)
  grid: '#303136', // --color-edge
  axis: '#858a92', // --color-fg-muted
  surface: '#1d1d21', // --color-surface (tooltip bg)
} as const

/**
 * Sequência de cores pro donut de categorias. Deriva dos tokens principais +
 * tons intermediários, alternando quente/frio pra distinguir fatias no escuro.
 */
export const CATEGORY_PALETTE = [
  '#c9ced6', // prata (acento do Yuno)
  '#f26d6d', // vermelho
  '#4bc98e', // verde
  '#eeaa42', // âmbar
  '#8c949f', // cinza azulado
  '#eceef2', // prata claro
  '#9ea4ae', // prata escuro
  '#54585f', // cinza (overflow/"outros")
] as const

/** Cor da fatia por índice, com wrap-around. */
export function categoryColor(index: number): string {
  return CATEGORY_PALETTE[index % CATEGORY_PALETTE.length]
}
