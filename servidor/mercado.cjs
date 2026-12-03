/* Dados de mercado para a IA pesquisar antes de comentar investimentos (MarketService):
   câmbio e cripto (AwesomeAPI), juros e inflação (Banco Central), ativos (Yahoo Finance) e manchetes (Google Notícias). */
const { cache, agoraSP } = require('./base.cjs');

const ATIVOS = ['^BVSP', 'IVVB11.SA', 'BOVA11.SA', 'PETR4.SA', 'VALE3.SA', 'ITUB4.SA', 'BTC-USD', 'ETH-USD', 'GC=F'];
const arred = v => Math.round(v * 100) / 100;
async function pegar(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function ativo(simbolo) {
  const out = { ativo: simbolo };
  try {
    const raiz = await pegar(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(simbolo)}?range=6mo&interval=1d`);
    const res = raiz?.chart?.result?.[0];
    if (!res) { out.erro = 'ativo não encontrado'; return out; }
    const fech = (res.indicators?.quote?.[0]?.close || []).filter(c => typeof c === 'number');
    const meta = res.meta || {};
    const preco = typeof meta.regularMarketPrice === 'number' ? meta.regularMarketPrice : (fech.at(-1) || 0);
    out.nome = meta.longName || meta.shortName || simbolo;
    out.preco = arred(preco);
    out.moeda = meta.currency || '';
    if (fech.length > 22) out.variacao_30d_pct = arred((preco / fech[fech.length - 22] - 1) * 100);
    if (fech.length > 2) out.variacao_6m_pct = arred((preco / fech[0] - 1) * 100);
    if (fech.length) { out.minima_6m = arred(Math.min(...fech)); out.maxima_6m = arred(Math.max(...fech)); }
  } catch { out.erro = 'sem resposta agora'; }
  return out;
}
async function cambio() {
  const out = {};
  try {
    const raiz = await pegar('https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,BTC-BRL,ETH-BRL');
    for (const [k, v] of Object.entries(raiz)) out[k] = { compra: String(v.bid ?? ''), variacao_dia_pct: String(v.pctChange ?? ''), maxima_dia: String(v.high ?? ''), minima_dia: String(v.low ?? '') };
  } catch { out.erro = 'sem resposta agora'; }
  return out;
}
const bcb = async serie => String((await pegar(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${serie}/dados/ultimos/1?formato=json`))?.[0]?.valor ?? '');
async function juros() {
  const out = {};
  try {
    out.selic_meta_ao_ano_pct = await bcb(432);
    const cdi = Number(await bcb(12));
    out.cdi_ao_ano_pct_aprox = arred((Math.pow(1 + cdi / 100, 252) - 1) * 100);
    out.ipca_12_meses_pct = await bcb(13522);
  } catch { out.erro = 'sem resposta agora'; }
  return out;
}

async function visaoGeral() {
  const c = await cache.lerJson('market:overview');
  if (c) return c;
  const [fx, taxas, ativos] = await Promise.all([cambio(), juros(), Promise.all(ATIVOS.map(ativo))]);
  const out = {
    consultado_em: agoraSP().iso, cambio_e_cripto_em_reais: fx, juros_e_inflacao_brasil: taxas, ativos,
    aviso: 'Dados públicos com possível atraso de minutos. Rentabilidade passada não garante resultado futuro.'
  };
  try { await cache.gravarJson('market:overview', out, 300); } catch { }
  return out;
}

const tag = (xml, nome) => {
  const m = xml.match(new RegExp(`<${nome}[^>]*>([\\s\\S]*?)</${nome}>`));
  return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : '';
};
async function noticias(tema, limite = 8) {
  const q = tema && String(tema).trim() ? String(tema).trim() : 'mercado financeiro';
  const chave = `market:news:${q.toLowerCase()}`;
  try {
    const c = await cache.lerJson(chave);
    if (c) return c;
    const r = await fetch(`https://news.google.com/rss/search?hl=pt-BR&gl=BR&ceid=BR:pt-419&q=${encodeURIComponent(q + ' when:7d')}`,
      { signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'Mozilla/5.0' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const xml = await r.text();
    const itens = xml.split('<item>').slice(1).slice(0, Math.max(1, Math.min(Number(limite) || 8, 12)));
    const out = itens.map(i => ({ titulo: tag(i, 'title'), veiculo: tag(i, 'source'), publicado: tag(i, 'pubDate') }));
    await cache.gravarJson(chave, out, 900);
    return out;
  } catch { return [{ erro: 'sem notícias agora' }]; }
}

/* CDI ao ano (aprox.), com cache de 12 h, para as projeções dos investimentos */
async function cdiAnual() {
  const c = await cache.ler('market:cdi').catch(() => null);
  if (c) return Number(c);
  const j = await juros();
  if (typeof j.cdi_ao_ano_pct_aprox !== 'number') return null;
  await cache.gravar('market:cdi', j.cdi_ao_ano_pct_aprox, 43200).catch(() => { });
  return j.cdi_ao_ano_pct_aprox;
}

module.exports = { visaoGeral, ativo, noticias, cdiAnual };
