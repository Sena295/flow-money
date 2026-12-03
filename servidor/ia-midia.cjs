/* Imagem e áudio com o Gemini: comprovante (ReceiptService) e voz para texto (antes: Whisper no PC). */
const { hoje, dataValida, lerJsonIa } = require('./base.cjs');
const D = require('./dados.cjs');
const ia = require('./ia.cjs');

async function lerComprovante(bytes, mime) {
  const cats = (await D.categorias()).map(c => c.categoryDescription).sort((a, b) => a.localeCompare(b)).join(', ');
  const sistema = `Você lê comprovantes, notas fiscais, cupons e telas de pagamento (Pix, cartão, maquininha, boleto) em português do Brasil.
Responda APENAS um JSON puro, sem markdown: {"valor": número em reais (ponto decimal), "estabelecimento": texto curto,
"data": "AAAA-MM-DD" ou null se não aparecer, "categoria": UMA da lista abaixo, "tipo": "EXPENSE" ou "INCOME"}.
Use o valor total pago. Se a imagem não for um comprovante legível, responda {"erro": "motivo curto"}.
Categorias: ${cats}`;
  const bruto = await ia.gerarDeMidia(sistema, bytes, mime);
  try {
    const n = lerJsonIa(bruto);
    if (n.erro != null) return { erro: String(n.erro || 'Não consegui ler o comprovante.') };
    const valor = Number(n.valor) || 0;
    if (valor <= 0) return { erro: 'Não encontrei o valor no comprovante.' };
    const data = dataValida(n.data) ? (n.data > hoje() ? null : n.data) : null;
    return { valor, estabelecimento: String(n.estabelecimento || '').trim(), categoria: String(n.categoria || '').trim(), tipo: n.tipo === 'INCOME' ? 'INCOME' : 'EXPENSE', data };
  } catch { return { erro: 'Não consegui ler o comprovante. Tente uma foto mais nítida.' }; }
}

/* tipo do áudio pelos primeiros bytes (o site manda application/octet-stream) */
function tipoDoAudio(b) {
  if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';
  if (b.slice(0, 4).toString() === 'OggS') return 'audio/ogg';
  if (b.slice(0, 4).toString() === 'RIFF') return 'audio/wav';
  if (b.slice(4, 8).toString() === 'ftyp') return 'audio/mp4';
  if (b.slice(0, 3).toString() === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  return 'audio/webm';
}
async function transcrever(bytes) {
  return (await ia.gerarDeMidia('Transcreva este áudio em português do Brasil, palavra por palavra, sem comentar nem resumir. Responda só com o texto falado; se não houver fala, responda vazio.',
    bytes, tipoDoAudio(bytes))).trim();
}

module.exports = { lerComprovante, transcrever };
