/* Base da API do Flux na Vercel: Supabase (REST + funções), cache/contadores, datas e dinheiro.
   Substitui o JdbcTemplate/JPA, o Redis e o BigDecimal do backend Java. */
const crypto = require('node:crypto');

const SUPA_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPA_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const ZONA = 'America/Sao_Paulo';

class ErroHttp extends Error {
  constructor(status, corpo) { super(typeof corpo === 'string' ? corpo : corpo?.message || 'erro'); this.status = status; this.corpo = typeof corpo === 'string' ? { message: corpo } : corpo; }
}

/* ---------- Supabase ---------- */
async function supa(caminho, opcoes = {}) {
  if (!SUPA_URL || !SUPA_KEY) throw new Error('SUPABASE_URL/SUPABASE_SERVICE_KEY ausentes');
  const r = await fetch(`${SUPA_URL}/rest/v1/${caminho}`, {
    ...opcoes,
    signal: AbortSignal.timeout(20000),
    headers: { apikey: SUPA_KEY, ...(SUPA_KEY.startsWith('eyJ') ? { authorization: `Bearer ${SUPA_KEY}` } : {}), 'content-type': 'application/json', ...(opcoes.headers || {}) }
  });
  const texto = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${texto.slice(0, 300)}`);
  return texto ? JSON.parse(texto) : null;
}
const rpc = (funcao, args = {}) => supa(`rpc/${funcao}`, { method: 'POST', body: JSON.stringify(args) });
const enc = encodeURIComponent;

/* ---------- cache e contadores (antes: Redis) ---------- */
const cache = {
  ler: chave => rpc('flux_kv_ler', { p_chave: chave }),
  gravar: (chave, valor, ttlSeg = null) => rpc('flux_kv_gravar', { p_chave: chave, p_valor: String(valor), p_ttl: ttlSeg }),
  apagar: chave => rpc('flux_kv_remover', { p_chave: chave }),
  apagarPrefixo: prefixo => rpc('flux_kv_apagar', { p_prefixo: prefixo }),
  incr: (chave, ttlSeg) => rpc('flux_incr', { p_chave: chave, p_ttl: ttlSeg }).then(Number),
  async contar(chave) { const v = await cache.ler(chave); return v == null ? 0 : Number(v) || 0; },
  async lerJson(chave) { const v = await cache.ler(chave); try { return v == null ? null : JSON.parse(v); } catch { return null; } },
  gravarJson: (chave, valor, ttlSeg = null) => cache.gravar(chave, JSON.stringify(valor), ttlSeg)
};

/* ---------- datas (sempre no fuso de São Paulo, como o ZONE do Java) ---------- */
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const agoraSP = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return { data: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour), minuto: Number(p.minute), iso: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}-03:00` };
};
const utc = iso => { const [a, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d)); };
const isoDe = dt => dt.toISOString().slice(0, 10);
const maisDias = (iso, n) => { const d = utc(iso); d.setUTCDate(d.getUTCDate() + n); return isoDe(d); };
/* como o plusMonths do Java: dia além do fim do mês cai no último dia */
const maisMeses = (iso, n) => {
  const [a, m, d] = iso.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimo));
  return isoDe(alvo);
};
const inicioDoMes = iso => iso.slice(0, 8) + '01';
const diasNoMes = iso => { const [a, m] = iso.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).getUTCDate(); };
const diaDaSemana = iso => utc(iso).getUTCDay(); // 0 domingo ... 6 sábado
const diasEntre = (de, ate) => Math.round((utc(ate) - utc(de)) / 86400000);
const mesesEntre = (de, ate) => { const [a1, m1] = de.split('-').map(Number); const [a2, m2] = ate.split('-').map(Number); return (a2 - a1) * 12 + (m2 - m1); };
const dataValida = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && isoDe(utc(s)) === s;
function exigirData(s, nome = 'data') {
  if (!dataValida(s)) throw new ErroHttp(400, `Data inválida (${nome}).`);
  return s;
}

/* ---------- dinheiro em centavos (equivale ao BigDecimal com 2 casas) ---------- */
const cent = v => Math.round(Number(v || 0) * 100);
const real = c => Math.round(c) / 100;
/* divisão em centavos com os arredondamentos do Java */
const divDown = (c, n) => n <= 0 ? null : Math.trunc(c / n);
const divHalfUp = (c, n) => { const q = c / n; return q >= 0 ? Math.floor(q + 0.5) : -Math.floor(-q + 0.5); };
const divUp = (c, n) => { const q = c / n; return q >= 0 ? Math.ceil(q) : -Math.ceil(-q); };
const brl = v => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* MoneyFormat.format do Java: "12,50", "12.50", "1.250,00", "1,250.00", "1250" -> "1234.50" */
function formatarValor(valor) {
  const s = String(valor ?? '').trim().replace('R$', '').replace(/ /g, '');
  const virgula = s.lastIndexOf(','), ponto = s.lastIndexOf('.');
  if (virgula >= 0 && ponto >= 0) {
    const decimal = virgula > ponto ? ',' : '.', milhar = decimal === ',' ? '.' : ',';
    return s.split(milhar).join('').replace(decimal, '.');
  }
  if (virgula >= 0) return s.split('.').join('').replace(',', '.');
  if (ponto >= 0) {
    const unico = s.indexOf('.') === ponto, casas = s.length - ponto - 1;
    if (unico && casas >= 1 && casas <= 2) return s;
    return s.split('.').join('');
  }
  return s;
}
function valorParaNumero(valor) {
  const t = formatarValor(valor);
  if (!/^-?\d+(\.\d+)?$/.test(t)) throw new ErroHttp(400, 'Valor inválido.');
  return Number(t);
}

/* ---------- texto ---------- */
const semAcento = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '');
const norm = s => semAcento(s).toLowerCase().trim();
const capitalizar = s => { const t = String(s || ''); return t ? t[0].toUpperCase() + t.slice(1) : t; };
const sha256 = t => crypto.createHash('sha256').update(String(t), 'utf8').digest('hex');
const iguaisSeguro = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const tirarCercas = t => String(t || '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
const lerJsonIa = t => { const s = tirarCercas(t); const i = s.indexOf('{'), f = s.lastIndexOf('}'); return JSON.parse(i >= 0 && f > i ? s.slice(i, f + 1) : s); };

module.exports = {
  ErroHttp, supa, rpc, enc, cache, ZONA,
  hoje, agoraSP, maisDias, maisMeses, inicioDoMes, diasNoMes, diaDaSemana, diasEntre, mesesEntre, dataValida, exigirData,
  cent, real, divDown, divHalfUp, divUp, brl, formatarValor, valorParaNumero,
  semAcento, norm, capitalizar, sha256, iguaisSeguro, tirarCercas, lerJsonIa
};
