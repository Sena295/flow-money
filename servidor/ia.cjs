/* IA do Flux: Gemini (texto, imagem, áudio e chamada de ferramentas) e provedores de reserva.
   Equivale a GeminiService e LlmFallbackService. O esfriamento de modelos sem cota fica no cache do banco,
   porque na Vercel cada pedido pode cair numa instância diferente. */
const { cache } = require('./base.cjs');

const MAX_RODADAS = 6;
const GEMINI_KEY = () => process.env.GEMINI_API_KEY || '';
const MODELO = () => process.env.GEMINI_MODEL || 'gemini-3.5-flash';
const RESERVAS_GEMINI = () => (process.env.GEMINI_FALLBACK_MODELS || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.7-flash').split(',').map(s => s.trim()).filter(Boolean);
const BASE = () => (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
const espera = ms => new Promise(r => setTimeout(r, ms));

/* ---------- esfriamento (cota diária, modelo fora) ---------- */
const esfriando = async chave => !!(await cache.ler(`ia:frio:${chave}`).catch(() => null));
const esfriar = (chave, ms) => cache.gravar(`ia:frio:${chave}`, '1', Math.max(60, Math.round(ms / 1000))).catch(() => { });

/* ---------- provedores de reserva ---------- */
function provedores() {
  const out = [];
  const lista = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
  for (const nome of String(process.env.AI_PROVIDER_ORDER || 'openrouter,huggingface,anthropic').split(',').map(s => s.trim().toLowerCase())) {
    if (nome === 'openrouter' && process.env.OPENROUTER_API_KEY) out.push({ nome, tipo: 'openai', url: 'https://openrouter.ai/api/v1', chave: process.env.OPENROUTER_API_KEY, modelos: lista(process.env.OPENROUTER_MODELS || 'nvidia/nemotron-3-ultra-550b-a55b:free,openrouter/free,google/gemma-4-31b-it:free') });
    if (nome === 'huggingface' && process.env.HF_TOKEN) out.push({ nome, tipo: 'openai', url: 'https://router.huggingface.co/v1', chave: process.env.HF_TOKEN, modelos: lista(process.env.HF_MODELS || 'Qwen/Qwen2.5-72B-Instruct,Qwen/Qwen3-235B-A22B-Instruct-2507') });
    if (nome === 'anthropic' && process.env.ANTHROPIC_API_KEY) out.push({ nome, tipo: 'anthropic', url: 'https://api.anthropic.com/v1', chave: process.env.ANTHROPIC_API_KEY, modelos: lista(process.env.ANTHROPIC_MODELS || 'claude-haiku-5-5,claude-sonnet-5-5') });
    /* ollama ficava no próprio PC: não existe na nuvem */
  }
  return out.filter(p => p.modelos.length);
}
const configurada = () => !!GEMINI_KEY() || provedores().length > 0;
async function statusReservas() {
  const out = [];
  for (const p of provedores()) out.push({ provedor: p.nome, modelos: p.modelos, disponivel: !(await esfriando(p.nome)) });
  return out;
}

/* ---------- Gemini ---------- */
class TrocarModelo extends Error { constructor(m, ms) { super(m); this.ms = ms; } }

async function ordemModelos() {
  const todos = [...new Set([MODELO(), ...RESERVAS_GEMINI()])];
  const prontos = [];
  for (const m of todos) if (!(await esfriando(`gemini/${m}`))) prontos.push(m);
  return prontos.length ? prontos : todos;
}
async function postarGemini(corpo) {
  let ultimo = null;
  for (const m of await ordemModelos()) {
    try { return await postarModelo(m, corpo); }
    catch (e) {
      if (!(e instanceof TrocarModelo)) throw e;
      await esfriar(`gemini/${m}`, e.ms);
      ultimo = e;
    }
  }
  throw new Error(ultimo ? ultimo.message : 'Nenhum modelo de IA disponível.');
}
async function postarModelo(modelo, corpo) {
  let r = null, texto = '';
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    try {
      r = await fetch(`${BASE()}/models/${modelo}:generateContent`, {
        method: 'POST', signal: AbortSignal.timeout(25000),
        headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_KEY() }, body: JSON.stringify(corpo)
      });
      texto = await r.text();
    } catch (e) {
      if (tentativa === 3) throw new TrocarModelo('sem resposta', 60000);
      continue;
    }
    const s = r.status;
    if (s === 429 && /PerDay|per day/.test(texto)) {
      let ms = 3600000;
      const h = texto.match(/retry in (\d+)h(\d+)m/);
      if (h) ms = Math.min((Number(h[1]) * 60 + Number(h[2])) * 60000, 6 * 3600000);
      throw new TrocarModelo('cota diária esgotada', ms);
    }
    if (s === 404) throw new TrocarModelo('modelo indisponível', 3600000);
    const transitorio = [429, 500, 502, 503, 504].includes(s);
    if (s === 200 || !transitorio || tentativa === 3) break;
    let ms = tentativa * 1500;
    if (s === 429) { const m = texto.match(/"retryDelay"\s*:\s*"(\d+)/); if (m) ms = Math.min(Number(m[1]), 20) * 1000; }
    await espera(ms);
  }
  if (!r || r.status !== 200) {
    if (r && (r.status === 429 || r.status === 503)) throw new TrocarModelo(`HTTP ${r.status}`, 60000);
    throw new Error(`A IA não respondeu (erro ${r ? r.status : 0}). Tente de novo.`);
  }
  return JSON.parse(texto);
}
const conteudoUsuario = parte => ({ role: 'user', parts: [parte] });

async function conversarGemini(sistema, conteudos, ferramentas = [], executor = null) {
  if (!GEMINI_KEY()) throw new Error('GEMINI_API_KEY não configurada.');
  for (let rodada = 0; rodada <= MAX_RODADAS; rodada++) {
    const corpo = { contents: conteudos, generationConfig: { temperature: 0.2 } };
    if (sistema) corpo.system_instruction = { parts: [{ text: sistema }] };
    if (ferramentas.length && rodada < MAX_RODADAS) corpo.tools = [{ function_declarations: ferramentas.map(f => ({ name: f.name, description: f.description, parameters: f.parameters })) }];
    const conteudo = (await postarGemini(corpo)).candidates?.[0]?.content || {};
    const partes = conteudo.parts || [];
    const chamadas = partes.filter(p => p.functionCall).map(p => p.functionCall);
    const texto = partes.filter(p => !p.functionCall).map(p => p.text || '').join('');
    if (!chamadas.length || !executor) return texto.trim();
    conteudos.push(conteudo);   /* devolve como veio: preserva as assinaturas de raciocínio do Gemini 3 */
    const resposta = { role: 'user', parts: [] };
    for (const c of chamadas) {
      let resultado;
      try { resultado = await executor(c.name, c.args || {}); } catch (e) { resultado = { erro: String(e.message || e) }; }
      resposta.parts.push({ functionResponse: { name: c.name, response: { result: resultado } } });
    }
    conteudos.push(resposta);
  }
  throw new Error('A IA precisou de consultas demais para responder. Reformule a pergunta.');
}

/* ---------- reservas: protocolo OpenAI e Anthropic ---------- */
class Pular extends Error { constructor(m, ms) { super(m); this.ms = ms; } }
const minusculas = n => {
  if (Array.isArray(n)) return n.map(minusculas);
  if (n && typeof n === 'object') { const o = {}; for (const [k, v] of Object.entries(n)) o[k] = k === 'type' && typeof v === 'string' ? v.toLowerCase() : minusculas(v); return o; }
  return n;
};
async function enviar(p, caminho, corpo) {
  let r;
  try {
    r = await fetch(p.url + caminho, {
      method: 'POST', signal: AbortSignal.timeout(60000),
      headers: { 'content-type': 'application/json', ...(p.tipo === 'anthropic' ? { 'x-api-key': p.chave, 'anthropic-version': '2023-06-01' } : { authorization: `Bearer ${p.chave}` }) },
      body: JSON.stringify(corpo)
    });
  } catch { throw new Pular('sem conexão', 120000); }
  const s = r.status;
  if (s === 200) return r.json();
  if (s === 401 || s === 403) throw new Pular(`chave recusada (HTTP ${s})`, 6 * 3600000);
  if (s === 402) throw new Pular('sem crédito (HTTP 402)', 6 * 3600000);
  if (s === 429) throw new Pular('limite de uso (HTTP 429)', 600000);
  if (s === 404 || s === 400) throw new Pular(`modelo não aceito (HTTP ${s})`, 1800000);
  throw new Pular(`HTTP ${s}`, 120000);
}
async function viaOpenai(p, modelo, sistema, usuario, ferramentas, executor) {
  const mensagens = [];
  if (sistema) mensagens.push({ role: 'system', content: sistema });
  mensagens.push({ role: 'user', content: usuario });
  for (let rodada = 0; rodada <= MAX_RODADAS; rodada++) {
    const corpo = { model: modelo, temperature: 0.2, messages: mensagens };
    if (ferramentas.length && executor && rodada < MAX_RODADAS)
      corpo.tools = ferramentas.map(f => ({ type: 'function', function: { name: f.name, description: f.description, parameters: minusculas(f.parameters) } }));
    const msg = (await enviar(p, '/chat/completions', corpo)).choices?.[0]?.message || {};
    const chamadas = msg.tool_calls;
    if (!Array.isArray(chamadas) || !chamadas.length || !executor) {
      const texto = String(msg.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      if (!texto) throw new Pular('resposta vazia', 120000);
      return texto;
    }
    mensagens.push(msg);
    for (const c of chamadas) {
      let resultado;
      try { resultado = await executor(c.function?.name, JSON.parse(c.function?.arguments || '{}')); } catch (e) { resultado = { erro: String(e.message || e) }; }
      mensagens.push({ role: 'tool', tool_call_id: c.id || '', content: JSON.stringify(resultado) });
    }
  }
  throw new Error('A IA precisou de consultas demais para responder. Reformule a pergunta.');
}
async function viaAnthropic(p, modelo, sistema, usuario, ferramentas, executor) {
  const mensagens = [{ role: 'user', content: usuario }];
  for (let rodada = 0; rodada <= MAX_RODADAS; rodada++) {
    const corpo = { model: modelo, max_tokens: 2048, temperature: 0.2, messages: mensagens };
    if (sistema) corpo.system = sistema;
    if (ferramentas.length && executor && rodada < MAX_RODADAS) corpo.tools = ferramentas.map(f => ({ name: f.name, description: f.description, input_schema: minusculas(f.parameters) }));
    const conteudo = (await enviar(p, '/messages', corpo)).content || [];
    const usos = conteudo.filter(b => b.type === 'tool_use');
    const texto = conteudo.filter(b => b.type !== 'tool_use').map(b => b.text || '').join('');
    if (!usos.length || !executor) { if (!texto.trim()) throw new Pular('resposta vazia', 120000); return texto.trim(); }
    mensagens.push({ role: 'assistant', content: conteudo });
    const resultados = [];
    for (const u of usos) {
      let resultado;
      try { resultado = await executor(u.name, u.input || {}); } catch (e) { resultado = { erro: String(e.message || e) }; }
      resultados.push({ type: 'tool_result', tool_use_id: u.id || '', content: JSON.stringify(resultado) });
    }
    mensagens.push({ role: 'user', content: resultados });
  }
  throw new Error('A IA precisou de consultas demais para responder. Reformule a pergunta.');
}
async function conversarReserva(sistema, usuario, ferramentas, executor) {
  let ultima = null;
  for (const p of provedores()) {
    if (await esfriando(p.nome)) continue;
    for (const modelo of p.modelos) {
      const chave = `${p.nome}/${modelo}`;
      if (await esfriando(chave)) continue;
      try {
        return p.tipo === 'anthropic' ? await viaAnthropic(p, modelo, sistema, usuario, ferramentas, executor) : await viaOpenai(p, modelo, sistema, usuario, ferramentas, executor);
      } catch (e) {
        if (!(e instanceof Pular)) throw e;
        ultima = `${chave}: ${e.message}`;
        if (e.ms >= 3600000) { await esfriar(p.nome, e.ms); break; }
        await esfriar(chave, e.ms);
      }
    }
  }
  throw new Error(`Nenhuma IA disponível agora${ultima ? ` (${ultima})` : ''}.`);
}

/* ---------- API pública ---------- */
async function gerarComFerramentas(sistema, texto, ferramentas = [], executor = null) {
  const temReserva = provedores().length > 0;
  if (GEMINI_KEY()) {
    let geminiPronto = false;
    for (const m of [...new Set([MODELO(), ...RESERVAS_GEMINI()])]) if (!(await esfriando(`gemini/${m}`))) { geminiPronto = true; break; }
    if (geminiPronto || !temReserva) {
      try { return await conversarGemini(sistema, [conteudoUsuario({ text: texto })], ferramentas, executor); }
      catch (e) { if (!temReserva) throw e; }
    }
  }
  if (!temReserva) throw new Error('Nenhuma IA configurada.');
  return conversarReserva(sistema, texto, ferramentas, executor);
}
const gerar = (sistema, texto) => gerarComFerramentas(sistema, texto);
/* imagem, PDF ou áudio: só o Gemini lê */
async function gerarDeMidia(sistema, bytes, mime) {
  return conversarGemini(sistema, [conteudoUsuario({ inline_data: { mime_type: mime, data: Buffer.from(bytes).toString('base64') } })]);
}

module.exports = { configurada, gerar, gerarComFerramentas, gerarDeMidia, modelo: MODELO, statusReservas, temGemini: () => !!GEMINI_KEY() };
