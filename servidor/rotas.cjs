/* Rotas da API do Flux (mesmos caminhos, corpos e respostas do backend Java). */
const { ErroHttp, supa, hoje, maisDias, exigirData, dataValida, cache } = require('./base.cjs');
const D = require('./dados.cjs');
const S = require('./seguranca.cjs');

let depoisDaResposta = p => p.catch(() => { });
try { const { waitUntil } = require('@vercel/functions'); depoisDaResposta = p => waitUntil(p.catch(e => console.error(e))); } catch { }

/* ---------- utilidades HTTP ---------- */
function lerCorpo(req, limite = 6 * 1024 * 1024) {
  return new Promise((ok, falha) => {
    const partes = []; let total = 0;
    req.on('data', p => { total += p.length; if (total > limite) { falha(new ErroHttp(413, 'Pedido grande demais.')); req.destroy(); } else partes.push(p); });
    req.on('end', () => ok(Buffer.concat(partes)));
    req.on('error', falha);
  });
}
async function lerJson(req, limite) {
  const b = await lerCorpo(req, limite);
  if (!b.length) return {};
  try { return JSON.parse(b.toString('utf8')); } catch { throw new ErroHttp(400, 'JSON inválido.'); }
}
function responder(res, status, corpo) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(corpo === undefined ? '' : JSON.stringify(corpo));
}
const intOuNull = v => v == null || v === '' ? null : (/^-?\d+$/.test(String(v)) ? Number(v) : (() => { throw new ErroHttp(400, 'Parâmetro inválido.'); })());
const periodo = q => ({ de: exigirData(q.get('startDate'), 'startDate'), ate: exigirData(q.get('endDate'), 'endDate'), conta: intOuNull(q.get('accountId')) });
const chaveAtalho = req => { const v = req.headers['x-flux-key']; return Array.isArray(v) ? v[0] : v; };

/* ---------- rotas públicas ---------- */
async function publicas(req, res, metodo, rota, ip) {
  if (rota === '/api/auth/config' && metodo === 'GET')
    return responder(res, 200, { captcha: S.turnstile.configurado(), siteKey: S.turnstile.configurado() ? S.turnstile.chaveDoSite() : '' }), true;

  if (rota.startsWith('/api/auth/')) await S.limiteDeRota('auth', ip, 6);

  if (rota === '/api/auth/login' && metodo === 'POST') {
    const { email, password, captchaToken } = await lerJson(req, 20000);
    if (await S.limitador.bloqueado('login', ip, email)) return responder(res, 429, { message: 'Muitas tentativas. Aguarde 15 minutos.' }), true;
    if (S.turnstile.configurado() && (await S.limitador.falhas('login', ip)) >= 3 && !(await S.turnstile.verificar(captchaToken, ip)))
      return responder(res, 403, { message: 'captcha_required' }), true;
    const id = await S.autenticar(email, password);
    if (id == null) {
      await S.limitador.registrarFalha('login', ip, email);
      return responder(res, 401, { message: 'Email ou senha inválidos.' }), true;
    }
    await S.limitador.limpar('login', ip, email);
    return responder(res, 200, { token: S.gerarToken(id) }), true;
  }
  /* cadastro aberto era uma brecha num app de um dono só: desativado */
  if (rota === '/api/auth/register') return responder(res, 404, { message: 'Not found' }), true;
  if (rota === '/api/auth/forgot-password' && metodo === 'POST') {
    const { email } = await lerJson(req, 20000);
    const r = await S.emitirRedefinicao(email);
    if (r) await require('./telegram.cjs').enviar(r.chat, `Código para redefinir a senha do Flux: ${r.codigo}\nValidade: 15 minutos.`);
    return responder(res, 200, { message: 'Se a conta estiver vinculada ao Telegram, o código será enviado por lá.' }), true;
  }
  if (rota === '/api/auth/reset-password' && metodo === 'POST') {
    const { email, code, newPassword } = await lerJson(req, 20000);
    if (await S.limitador.bloqueado('reset', ip, email)) return responder(res, 429, { message: 'Muitas tentativas. Aguarde 15 minutos.' }), true;
    if (!(await S.redefinirSenha(email, code, newPassword))) {
      await S.limitador.registrarFalha('reset', ip, email);
      return responder(res, 400, { message: 'Código inválido ou expirado. Solicite um novo código.' }), true;
    }
    return responder(res, 200, { message: 'Senha atualizada. Você já pode entrar no Flux.' }), true;
  }

  /* atalhos do iPhone: chave própria no cabeçalho X-Flux-Key */
  const A = require('./atalhos.cjs');
  const atalho = { 'GET /api/shortcuts/options': 1, 'POST /api/shortcuts/payment': 1, 'POST /api/shortcuts/note': 1, 'POST /api/shortcuts/undo': 1 };
  if (atalho[`${metodo} ${rota}`]) {
    await S.limiteDeRota('atalho', ip, 30);
    if (!(await A.chaveValida(chaveAtalho(req)))) return responder(res, 401, { message: 'Chave do atalho inválida.' }), true;
    if (rota.endsWith('/options')) return responder(res, 200, await A.opcoes()), true;
    const corpo = await lerJson(req, 50000);
    const textos = Object.fromEntries(Object.entries(corpo).map(([k, v]) => [k, v == null ? v : String(v)]));
    try {
      if (rota.endsWith('/payment')) return responder(res, 200, await A.registrarPagamento(textos)), true;
      if (rota.endsWith('/note')) return responder(res, 200, await A.registrarFrase(textos)), true;
      const id = String(textos.id ?? '').trim();
      if (!/^\d+$/.test(id)) return responder(res, 400, { message: 'id inválido' }), true;
      return responder(res, 200, await A.desfazer(Number(id))), true;
    } catch (e) {
      if (!(e instanceof ErroHttp) || e.status !== 400) throw e;
      return responder(res, 400, { message: rota.endsWith('/payment') ? `Não entendi o valor do pagamento (${e.message}).` : `Não consegui registrar: ${e.message}.` }), true;
    }
  }
  return false;
}

/* ---------- rotas com login ---------- */
async function protegidas(req, res, metodo, rota, q, donoId, ip) {
  const r = (codigo, corpo) => responder(res, codigo, corpo);
  let m;

  /* contas */
  if (rota === '/api/accounts' && metodo === 'GET') return r(200, await D.contas());
  if ((m = rota.match(/^\/api\/accounts\/(\d+)\/balance$/)) && metodo === 'PUT') {
    const { balance } = await lerJson(req, 10000);
    const n = Number(balance);
    if (balance == null || balance === '' || !Number.isFinite(n)) return r(400, { message: 'Saldo inválido.' });
    if (!(await D.definirSaldo(Number(m[1]), Math.round(n * 100) / 100))) return r(404, { message: 'Conta não encontrada.' });
    return r(200, { message: 'Saldo atualizado.' });
  }
  if ((m = rota.match(/^\/api\/accounts\/(\d+)$/)) && metodo === 'DELETE') return r(200, await D.apagarConta(Number(m[1])));

  /* lançamentos e relatórios */
  const R = D.relatorios;
  if (rota === '/api/transactions' && metodo === 'GET') { const p = periodo(q); return r(200, await R.lista(p.de, p.ate, p.conta)); }
  if (rota === '/api/transactions/total-spent-by-time') { const p = periodo(q); return r(200, { total: await R.gastoTotal(p.de, p.ate, p.conta) }); }
  if (rota === '/api/transactions/total-income-by-time') { const p = periodo(q); return r(200, { total: await R.entradaTotal(p.de, p.ate, p.conta) }); }
  if (rota === '/api/transactions/total-recurring-by-time') { const p = periodo(q); return r(200, { total: await R.recorrenteTotal(p.de, p.ate, p.conta) }); }
  if (rota === '/api/transactions/total-spent-by-category') {
    const p = periodo(q), cat = intOuNull(q.get('categoryId'));
    if (cat == null) throw new ErroHttp(400, 'categoryId obrigatório.');
    return r(200, { total: await R.gastoPorCategoria(p.de, p.ate, cat) });
  }
  if (rota === '/api/transactions/total-spent-ranked-by-category') { const p = periodo(q); return r(200, await R.ranking(p.de, p.ate, p.conta)); }
  if (rota === '/api/transactions/income-expense-monthly') { const p = periodo(q); return r(200, await R.mensal(p.de, p.ate, p.conta)); }
  if (rota === '/api/transactions/history-balance') { const p = periodo(q); return r(200, await R.diario(p.de, p.ate, p.conta)); }
  if ((m = rota.match(/^\/api\/transactions\/(\d+)$/)) && metodo === 'DELETE') {
    if (await D.desfazerTransferencia(Number(m[1]))) return r(200, 'Transferência desfeita');
    return r(200, await D.apagarLancamento(Number(m[1])));
  }
  if (rota === '/api/transactions/transfer' && metodo === 'POST') {
    const b = await lerJson(req, 20000);
    const data = b.date == null || String(b.date).trim() === '' ? null : String(b.date);
    if (data != null && !dataValida(data)) return r(400, { message: 'Data inválida.' });
    if (data != null && data > maisDias(hoje(), 1)) return r(400, { message: 'A data não pode ser futura.' });
    if (!/^\d+$/.test(String(b.fromAccountId)) || !/^\d+$/.test(String(b.toAccountId))) return r(400, { message: 'Conta não encontrada.' });
    return r(200, await D.transferir(Number(b.fromAccountId), Number(b.toAccountId), String(b.amount ?? ''), data, String(b.note ?? '')));
  }
  if (rota === '/api/transactions' && metodo === 'POST') {
    const b = await lerJson(req, 20000);
    try {
      const categoria = String(b.category ?? '').trim(), descricao = String(b.description ?? '').trim(), valor = String(b.amount ?? '').trim();
      const data = b.date == null || String(b.date).trim() === '' ? hoje() : String(b.date);
      if (!dataValida(data) || !/^\d+$/.test(String(b.accountId))) throw new Error('dados');
      if (!categoria || !descricao || !valor) return r(400, { message: 'Preencha categoria, descrição e valor.' });
      if (data > maisDias(hoje(), 1)) return r(400, { message: 'A data não pode ser futura.' });
      const res2 = await D.registrar(b.type === 'INCOME' ? 'INCOME' : 'EXPENSE', categoria, Number(b.accountId), valor, descricao, data);
      return r(200, { amount: res2.amount, newBalance: res2.newBalance });
    } catch { return r(400, { message: 'Não foi possível registrar: confira categoria, conta, valor e data.' }); }
  }

  /* cartões e faturas */
  if (rota === '/api/cards' && metodo === 'GET') return r(200, { cartoes: await require('./cartoes.cjs').configs(), contas: await D.contas() });
  if (rota === '/api/cards' && metodo === 'PUT') { const b = await lerJson(req, 50000); return r(200, { cartoes: await require('./cartoes.cjs').salvarConfigs(b.cartoes) }); }
  if (rota === '/api/invoices' && metodo === 'GET') return r(200, await require('./cartoes.cjs').faturas(intOuNull(q.get('accountId'))));
  if (rota === '/api/invoices/pay' && metodo === 'POST') return r(200, await require('./cartoes.cjs').pagar(await lerJson(req, 10000)));

  /* mapa de calor */
  if (rota === '/api/heatmap' && metodo === 'GET') {
    const p = { de: exigirData(q.get('startDate'), 'startDate'), ate: exigirData(q.get('endDate'), 'endDate') };
    const escopo = ['tudo', 'sem_vr', 'vr', 'cartao'].includes(q.get('escopo')) ? q.get('escopo') : 'tudo';
    return r(200, await require('./locais.cjs').mapa(p.de, p.ate, escopo));
  }
  if (rota === '/api/heatmap/locate' && metodo === 'POST') { await S.limiteDeRota('ia', ip, 20); return r(200, await require('./locais.cjs').descobrir(120)); }

  /* investimentos */
  if (rota === '/api/investments' && metodo === 'GET') return r(200, await require('./investimentos.cjs').resumo());
  if (rota === '/api/investments' && metodo === 'PUT') { const b = await lerJson(req, 20000); await require('./investimentos.cjs').salvarConfigs(b.investimentos); return r(200, await require('./investimentos.cjs').resumo()); }

  /* radar, categorias e configurações */
  if (rota === '/api/radar' && metodo === 'GET') return r(200, await require('./monitor.cjs').radar());
  if (rota === '/api/categories' && metodo === 'GET') return r(200, (await D.categorias()).map(c => c.categoryDescription).sort());
  if (rota === '/api/settings' && metodo === 'GET') return r(200, await D.todasConfigs());
  if (rota === '/api/settings' && metodo === 'PUT') {
    const b = await lerJson(req, 100000);
    try {
      if ('vrCredit' in b) await D.definirCreditoVr(b.vrCredit == null ? null : Number(b.vrCredit));
      if ('budgets' in b) await D.trocarOrcamentos(Object.fromEntries(Object.entries(b.budgets || {}).map(([k, v]) => [k, Number(v)])));
      if ('goals' in b) await D.trocarMetas(b.goals);
    } catch { return r(400, { message: 'Dados inválidos: confira valores e datas.' }); }
    return r(200, await D.todasConfigs());
  }

  /* perfil */
  if (rota === '/api/profile' && metodo === 'GET') {
    const o = await D.dono(donoId);
    if (!o) return r(401, { message: 'Unauthorized' });
    const tg = require('./telegram.cjs');
    return r(200, { name: o.name, email: o.email, telegramLinked: o.telegram_chat_id != null, telegramBot: await tg.nomeDoBot(), telegramStatus: await tg.statusDoBot() });
  }
  if (rota === '/api/profile/password' && metodo === 'POST') {
    const b = await lerJson(req, 10000);
    const erro = await S.trocarSenha(donoId, b.currentPassword, b.newPassword);
    return erro ? r(400, { message: erro }) : r(200, { message: 'Senha atualizada.' });
  }

  /* segurança */
  if (rota === '/api/security/events' && metodo === 'GET')
    return r(200, { eventos: await S.eventosRecentes(), captcha_ativo: S.turnstile.configurado(), redis_ativo: true });

  /* chave dos atalhos */
  if (rota.startsWith('/api/shortcuts/key')) {
    const A = require('./atalhos.cjs');
    if (rota === '/api/shortcuts/key/status' && metodo === 'GET') return r(200, { ativa: await A.temChave(), recentes: await A.recentes() });
    if (rota === '/api/shortcuts/key' && metodo === 'POST') return r(200, { key: await A.criarChave() });
    if (rota === '/api/shortcuts/key' && metodo === 'DELETE') { await A.revogarChave(); return r(200, { ok: true }); }
  }

  /* IA */
  if (rota.startsWith('/api/ai/')) {
    await S.limiteDeRota('ia', ip, 20);
    const ia = require('./ia.cjs');
    const AS = require('./assistente.cjs');
    if (rota === '/api/ai/status' && metodo === 'GET') return r(200, { configured: ia.configurada(), model: ia.modelo(), reserva: await ia.statusReservas() });
    if (rota === '/api/ai/insights' && metodo === 'GET') {
      const M = require('./monitor.cjs');
      return r(200, { ...(await M.insights()), advice: await M.conselho() });
    }
    if (rota === '/api/ai/briefing' && metodo === 'POST') return r(200, { sent: (await require('./rotinas.cjs').ROTINAS.resumo()).enviado });
    if (rota === '/api/ai/reset' && metodo === 'POST') { await AS.esquecer('web'); return r(200, { ok: true }); }
    if (rota === '/api/ai/receipt' && metodo === 'POST') {
      if (!ia.temGemini()) return r(503, { erro: 'IA não configurada.' });
      const b = await lerJson(req, 12 * 1024 * 1024);
      const mime = String(b.mime || 'image/jpeg');
      let bytes;
      try { bytes = Buffer.from(String(b.image || ''), 'base64'); } catch { return r(400, { erro: 'Imagem inválida.' }); }
      if (!bytes.length || bytes.length > 8000000 || !mime.startsWith('image/')) return r(400, { erro: 'Imagem inválida ou grande demais.' });
      try { return r(200, await require('./ia-midia.cjs').lerComprovante(bytes, mime)); }
      catch (e) { return r(424, { erro: String(e.message || e) }); }
    }
    if (rota === '/api/ai/chat' && metodo === 'POST') {
      const b = await lerJson(req, 50000);
      const pergunta = String(b.question ?? '').trim();
      if (!pergunta) return r(400, { message: 'Escreva uma pergunta.' });
      if (!ia.configurada()) return r(503, { message: 'IA não configurada: defina GEMINI_API_KEY nas variáveis da Vercel.' });
      let conversa = /^\d+$/.test(String(b.conversation ?? '')) ? Number(b.conversation) : null;
      if (conversa == null) {
        const ult = await supa('chat_message?select=conversation&order=conversation.desc&limit=1');
        conversa = (ult[0]?.conversation || 0) + 1;
      }
      const canal = `web-${conversa}`;
      const anteriores = await supa(`chat_message?select=role,content&conversation=eq.${conversa}&order=id.asc`);
      await AS.semearSeVazia(canal, anteriores.map(x => [x.role === 'user' ? 'Usuário' : 'Assistente', String(x.content)]));
      try {
        const resposta = await AS.conversar(canal, pergunta);
        await supa('chat_message', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify([{ conversation: conversa, role: 'user', content: pergunta }, { conversation: conversa, role: 'ai', content: resposta }]) });
        return r(200, { answer: resposta, conversation: conversa });
      } catch (e) { return r(424, { message: String(e.message || e) }); }
    }
    if (rota === '/api/ai/transcribe' && metodo === 'POST') {
      const audio = await lerCorpo(req, 12000000).catch(() => Buffer.alloc(0));
      if (audio.length < 800 || audio.length > 12000000) return r(400, { message: 'Não ouvi nada. Segure o botão e fale de novo.' });
      if (!ia.temGemini()) return r(503, { message: 'Serviço de voz indisponível agora.' });
      try { return r(200, { texto: await require('./ia-midia.cjs').transcrever(audio) }); }
      catch { return r(424, { message: 'Não consegui transcrever o áudio.' }); }
    }
    if (rota === '/api/ai/history' && metodo === 'GET') {
      const l = await require('./base.cjs').rpc('flux_conversas');
      return r(200, { conversas: l.map(c => ({ id: Number(c.id), titulo: c.titulo, atualizada: c.atualizada, mensagens: Number(c.mensagens) })) });
    }
    if ((m = rota.match(/^\/api\/ai\/history\/(\d+)$/))) {
      const id = Number(m[1]);
      if (metodo === 'GET') {
        const l = await supa(`chat_message?select=role,content,created_at&conversation=eq.${id}&order=id.asc`);
        return r(200, { id, mensagens: l.map(x => ({ role: x.role, text: x.content, em: x.created_at })) });
      }
      if (metodo === 'DELETE') {
        await supa(`chat_message?conversation=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
        await AS.esquecer(`web-${id}`);
        return r(200, { ok: true });
      }
    }
  }
  return r(404, { message: 'Not found' });
}

/* ---------- entrada ---------- */
async function atender(req, res) {
  const url = new URL(req.url, 'http://flux');
  const rota = url.pathname.replace(/\/+$/, '') || '/';
  const metodo = req.method;
  const ip = S.ipDe(req);

  /* Telegram: sempre 200; o segredo próprio autentica; processa depois de responder */
  if (rota === '/api/integration/telegram-webhook') {
    const segredo = process.env.TELEGRAM_WEBHOOK_SECRET || '';
    const recebido = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    const corpo = await lerCorpo(req, 1024 * 1024).catch(() => Buffer.alloc(0));
    responder(res, 200, {});
    if (metodo !== 'POST' || !segredo || segredo === 'nao-usado' || !require('./base.cjs').iguaisSeguro(recebido, segredo)) return;
    let update;
    try { update = JSON.parse(corpo.toString('utf8')); } catch { return; }
    depoisDaResposta((async () => {
      if (update.update_id != null && await cache.incr(`tgupd:${update.update_id}`, 86400) > 1) return;
      await require('./telegram.cjs').roteador(update);
    })());
    return;
  }

  /* rotinas agendadas (pg_cron do Supabase) */
  let m = rota.match(/^\/api\/cron\/(\w+)$/);
  if (m) {
    const segredo = process.env.CRON_SECRET || '';
    const auth = String(req.headers.authorization || '');
    if (!segredo || !require('./base.cjs').iguaisSeguro(auth, `Bearer ${segredo}`)) return responder(res, 401, { message: 'Unauthorized' });
    const rotina = require('./rotinas.cjs').ROTINAS[m[1]];
    if (!rotina) return responder(res, 404, { message: 'Not found' });
    responder(res, 202, { ok: true, rotina: m[1] });
    depoisDaResposta(rotina());
    return;
  }

  let status = 500;
  try {
    if (!(await S.escudoAntes(ip))) { res.setHeader('Retry-After', '900'); status = 403; return responder(res, 403, { message: 'Forbidden' }); }
    const fim = res.end.bind(res);
    res.end = (...a) => { status = res.statusCode; return fim(...a); };
    if (await publicas(req, res, metodo, rota, ip)) return;
    const donoId = S.donoDoPedido(req);
    if (donoId == null) return responder(res, 401, { message: 'Unauthorized' });
    await protegidas(req, res, metodo, rota, url.searchParams, donoId, ip);
  } catch (e) {
    if (e instanceof ErroHttp) { status = e.status; if (!res.headersSent) responder(res, e.status, e.corpo); }
    else { console.error(e); status = 500; if (!res.headersSent) responder(res, 500, { message: 'Erro no servidor.' }); }
  } finally {
    depoisDaResposta(S.escudoDepois(ip, status));
  }
}

module.exports = { atender };
