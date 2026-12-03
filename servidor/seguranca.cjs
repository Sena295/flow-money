/* Login (JWT + BCrypt), limite de tentativas, CAPTCHA (Turnstile), escudo contra varredura e alertas de segurança.
   Equivale a AuthService, AttemptLimiter, JwtAuthenticationFilter, ShieldFilter, TurnstileService e SecurityAlertService. */
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { ErroHttp, supa, rpc, cache, sha256, iguaisSeguro } = require('./base.cjs');

/* ---------- JWT ----------
   O jjwt do Java escolhe o algoritmo pelo tamanho da chave (32 B = HS256, 48 B = HS384, 64 B = HS512).
   Mantemos o mesmo segredo e o mesmo algoritmo: tokens já emitidos continuam valendo. */
function chaveJwt() {
  const k = Buffer.from(process.env.JWT_SECRET || '', 'base64');
  if (k.length < 32) throw new Error('JWT_SECRET ausente ou curto demais (mínimo 32 bytes em Base64).');
  return k;
}
const algDaChave = k => k.length >= 64 ? 'HS512' : k.length >= 48 ? 'HS384' : 'HS256';
const hashDoAlg = { HS256: 'sha256', HS384: 'sha384', HS512: 'sha512' };
const b64u = b => Buffer.from(b).toString('base64url');
function gerarToken(donoId) {
  const k = chaveJwt(), alg = algDaChave(k);
  const agora = Math.floor(Date.now() / 1000);
  const expMs = Number(process.env.JWT_EXPIRATION) || 86400000;
  const cab = b64u(JSON.stringify({ alg })), corpo = b64u(JSON.stringify({ sub: String(donoId), iat: agora, exp: agora + Math.floor(expMs / 1000) }));
  const assinatura = crypto.createHmac(hashDoAlg[alg], k).update(`${cab}.${corpo}`).digest('base64url');
  return `${cab}.${corpo}.${assinatura}`;
}
function validarToken(token) {
  try {
    const [cab, corpo, assinatura] = String(token || '').split('.');
    if (!cab || !corpo || !assinatura) return null;
    const { alg } = JSON.parse(Buffer.from(cab, 'base64url').toString());
    if (!hashDoAlg[alg]) return null;
    const esperado = crypto.createHmac(hashDoAlg[alg], chaveJwt()).update(`${cab}.${corpo}`).digest('base64url');
    if (!iguaisSeguro(esperado, assinatura)) return null;
    const dados = JSON.parse(Buffer.from(corpo, 'base64url').toString());
    if (dados.exp && dados.exp * 1000 < Date.now()) return null;
    const id = Number(dados.sub);
    return Number.isInteger(id) ? id : null;
  } catch { return null; }
}
function donoDoPedido(req) {
  const h = String(req.headers.authorization || '');
  return h.startsWith('Bearer ') && h.length > 7 ? validarToken(h.slice(7).trim()) : null;
}

/* ---------- senha (BCrypt, como o BCryptPasswordEncoder do Spring) ---------- */
const conferirSenha = (senha, hash) => { try { return bcrypt.compareSync(String(senha ?? ''), String(hash || '').trim()); } catch { return false; } };
const hashSenha = senha => bcrypt.hashSync(String(senha), 10);

async function autenticar(email, senha) {
  const l = await supa(`owner?select=owner_id,password_hash&email=eq.${encodeURIComponent(String(email || ''))}`);
  return l.length && conferirSenha(senha, l[0].password_hash) ? l[0].owner_id : null;
}
async function emitirRedefinicao(email) {
  if (!email || !String(email).trim()) return null;
  const l = await supa(`owner?select=owner_id,telegram_chat_id&email=eq.${encodeURIComponent(String(email).trim().toLowerCase())}`);
  if (!l.length || l[0].telegram_chat_id == null) return null;
  const codigo = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const expira = new Date(Date.now() + 15 * 60000).toISOString().slice(0, 19);
  await supa(`owner?owner_id=eq.${l[0].owner_id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ password_reset_code_hash: sha256(codigo), password_reset_expiration: expira }) });
  return { chat: l[0].telegram_chat_id, codigo };
}
async function redefinirSenha(email, codigo, nova) {
  if (!email || !codigo || !nova || String(nova).length < 8) return false;
  const l = await supa(`owner?select=owner_id,password_reset_code_hash,password_reset_expiration&email=eq.${encodeURIComponent(String(email).trim().toLowerCase())}`);
  if (!l.length) return false;
  const o = l[0];
  if (!o.password_reset_code_hash || !o.password_reset_expiration || new Date(o.password_reset_expiration + 'Z') < new Date()) return false;
  if (!iguaisSeguro(o.password_reset_code_hash, sha256(String(codigo).trim()))) return false;
  await supa(`owner?owner_id=eq.${o.owner_id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ password_hash: hashSenha(nova), password_reset_code_hash: null, password_reset_expiration: null }) });
  return true;
}
async function trocarSenha(donoId, atual, nova) {
  if (atual == null || nova == null) return 'Informe a senha atual e a nova.';
  if (String(nova).length < 8) return 'A nova senha precisa ter pelo menos 8 caracteres.';
  const l = await supa(`owner?select=password_hash&owner_id=eq.${Number(donoId)}`);
  if (!l.length) return 'Conta não encontrada.';
  if (!conferirSenha(atual, l[0].password_hash)) return 'A senha atual está incorreta.';
  await supa(`owner?owner_id=eq.${Number(donoId)}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ password_hash: hashSenha(nova) }) });
  return null;
}

/* ---------- tentativas (AttemptLimiter: 8 por IP, 20 por e-mail, janela de 15 min) ---------- */
const JANELA = 15 * 60, MAX_IP = 8, MAX_CHAVE = 20;
const chIp = (escopo, ip) => `att:${escopo}:ip:${ip}`;
const chMail = (escopo, k) => `att:${escopo}:key:${String(k).toLowerCase()}`;
const limitador = {
  async bloqueado(escopo, ip, chave) {
    return (await cache.contar(chIp(escopo, ip))) >= MAX_IP || (chave != null && (await cache.contar(chMail(escopo, chave))) >= MAX_CHAVE);
  },
  falhas: (escopo, ip) => cache.contar(chIp(escopo, ip)),
  async registrarFalha(escopo, ip, chave) { await cache.incr(chIp(escopo, ip), JANELA); if (chave != null) await cache.incr(chMail(escopo, chave), JANELA); },
  async limpar(escopo, ip, chave) { await cache.apagar(chIp(escopo, ip)); if (chave != null) await cache.apagar(chMail(escopo, chave)); }
};
/* limite simples por rota (o nginx fazia: login 6/min, IA 20/min, atalhos 30/min) */
async function limiteDeRota(nome, ip, porMinuto) {
  const n = await cache.incr(`rl:${nome}:${ip}:${Math.floor(Date.now() / 60000)}`, 120);
  if (n > porMinuto) throw new ErroHttp(429, 'Muitas requisições. Aguarde um minuto.');
}

/* ---------- IP real ---------- */
const ipDe = req => String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress || '').trim().slice(0, 80);

/* ---------- CAPTCHA (Turnstile) ---------- */
const turnstile = {
  configurado: () => !!(process.env.TURNSTILE_SECRET && process.env.TURNSTILE_SITE_KEY),
  chaveDoSite: () => process.env.TURNSTILE_SITE_KEY || '',
  async verificar(token, ip) {
    if (!token || String(token).length > 4096) return false;
    try {
      const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET, response: String(token), remoteip: ip })
      });
      return !!(await r.json()).success;
    } catch { return false; }
  }
};

/* ---------- alertas de segurança (SecurityAlertService) ---------- */
async function registrarEvento(tipo, ip, detalhe) { try { await rpc('flux_evento', { p_tipo: tipo, p_ip: ip, p_detalhe: detalhe }); } catch { } }
async function alertar(tipo, ip, detalhe) {
  await registrarEvento(tipo, ip, detalhe);
  try {
    if (await cache.incr(`secalert:ip:${ip}`, 1800) > 1) return;
    if (await cache.incr('secalert:hour', 3600) > 10) return;
    const { chatDoDono } = require('./dados.cjs');
    const chat = await chatDoDono();
    if (chat != null) await require('./telegram.cjs').enviar(chat, `🛡️ Segurança do Flux\n${detalhe}\nIP: ${ip}`);
  } catch { }
}
async function eventosRecentes() {
  return (await supa('flux_evento_seguranca?select=quando,tipo,ip,detalhe&order=id.desc&limit=100'));
}

/* ---------- escudo (ShieldFilter) ---------- */
async function escudoAntes(ip) {
  const r = await rpc('flux_guarda', { p_ip: ip });
  if (r === 'novo_ban') await alertar('ip_bloqueado', ip, 'IP bloqueado por 15 min: excesso de requisições (inundação)');
  return r === 'ok';
}
async function escudoDepois(ip, status) {
  if (![400, 401, 403, 404, 405, 429].includes(status)) return;
  const r = await rpc('flux_falha', { p_ip: ip });
  if (r === 'novo_ban') await alertar('ip_bloqueado', ip, 'IP bloqueado por 60 min: muitas respostas de erro seguidas (varredura/força bruta)');
}

module.exports = {
  gerarToken, validarToken, donoDoPedido, autenticar, emitirRedefinicao, redefinirSenha, trocarSenha, hashSenha,
  limitador, limiteDeRota, ipDe, turnstile, registrarEvento, alertar, eventosRecentes, escudoAntes, escudoDepois
};
