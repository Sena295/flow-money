/* Bot do Telegram por webhook (antes: polling no PC). Equivale a TelegramBotServices + TelegramWebhookController.
   As escolhas pendentes (botões de conta) ficam no cache do banco, porque cada mensagem pode cair numa instância diferente. */
const crypto = require('node:crypto');
const { supa, cache, hoje, maisDias, dataValida, formatarValor, lerJsonIa } = require('./base.cjs');
const D = require('./dados.cjs');
const ia = require('./ia.cjs');

const TOKEN = () => process.env.TELEGRAM_BOT_TOKEN || '';
const API = metodo => `https://api.telegram.org/bot${TOKEN()}/${metodo}`;
async function chamar(metodo, corpo) {
  if (!TOKEN()) return null;
  try {
    const r = await fetch(API(metodo), { method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
    return await r.json().catch(() => null);
  } catch { return null; }
}
/* o Telegram aceita até 4096 caracteres por mensagem */
async function enviar(chat, texto) {
  const t = String(texto ?? '');
  for (let i = 0; i < Math.max(t.length, 1); i += 4000) await chamar('sendMessage', { chat_id: String(chat), text: t.slice(i, i + 4000) || ' ' });
}
const enviarComBotoes = (chat, texto, teclado) => chamar('sendMessage', { chat_id: String(chat), text: texto, reply_markup: teclado });
const responderBotao = (id, texto) => chamar('answerCallbackQuery', { callback_query_id: id, text: texto });

async function baixarArquivo(fileId) {
  const meta = await fetch(`${API('getFile')}?file_id=${encodeURIComponent(fileId)}`, { signal: AbortSignal.timeout(15000) }).then(r => r.json());
  const caminho = meta?.result?.file_path;
  if (!caminho) throw new Error('arquivo não encontrado');
  const r = await fetch(`https://api.telegram.org/file/bot${TOKEN()}/${caminho}`, { signal: AbortSignal.timeout(30000) });
  return Buffer.from(await r.arrayBuffer());
}

/* só o chat vinculado ao dono usa o bot; antes do vínculo, apenas /start */
async function chatPermitido(chat, texto) {
  const vinculado = await D.chatDoDono();
  if (vinculado == null) return texto != null && texto.trim() === '/start';
  return String(vinculado) === String(chat);
}

const AJUDA = `Flux

COMO USAR
Digite um comando e toque em Enviar. Pode usar espaços normais.

REGISTRAR GASTO
/gasto CATEGORIA DESCRICAO VALOR
Exemplo: /gasto Alimentacao Restaurante 50,75
Depois, escolha a conta nos botões.

DATA PASSADA
Coloque a data no final: /gasto Alimentacao Restaurante 50,75 30/09/2026

REGISTRAR ENTRADA
/entrada CATEGORIA DESCRICAO VALOR
Exemplo: /entrada Salario Pagamento 3500

USAR A CONTA PELO NOME
/gasto CONTA CATEGORIA DESCRICAO VALOR
Exemplo: /gasto VR Restaurante 50,75
/entrada CONTA CATEGORIA DESCRICAO VALOR
Exemplo: /entrada Nubank Salario 3500
Entrada passada: /entrada Nubank Salario Pagamento 3500 30/09/2026

CONTAS E CATEGORIAS
/contas  (lista suas contas)
/categorias  (lista categorias)
/add CONTA SALDO
Exemplo: /add Nubank 750
/add-categoria NOME
Exemplo: /add-categoria Academia

IA
/hoje  (quanto gastar hoje no VR, alertas e dica)
/ia PERGUNTA  (converse com a IA)
Mande também um áudio para registrar gasto ou entrada.

CONSULTAS E REMOCAO
/transacoes  (ultimos 7 dias)
/remover  (escolha a conta e confirme)
/remover transacao  (escolha uma transacao)
/remover conta NOME
Exemplo: /remover conta Nubank
/deletar-transacao ID
Exemplo: /deletar-transacao 12

Dica: valores podem ser escritos como 50,75 ou 50.75.
Use /contas e /categorias para conferir os nomes antes de registrar.`;

async function idContaPeloNome(nome) {
  const a = (await D.contas()).find(c => c.description.toLowerCase() === String(nome || '').toLowerCase());
  return a ? a.accountId : null;
}
function dataOpcional(partes) {
  if (partes.length < 2) return null;
  const v = partes[partes.length - 1];
  let m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m && dataValida(`${m[3]}-${m[2]}-${m[1]}`)) return `${m[3]}-${m[2]}-${m[1]}`;
  if (dataValida(v)) return v;
  return null;
}
async function curtoDemais(partes, minimo, chat) {
  if (partes.length >= minimo) return false;
  await enviar(chat, `Message doesnt have right size. Expected size for command: ${minimo}`);
  return true;
}

/* pede a conta pelos botões e guarda o lançamento pendente por 1 dia */
async function pedirConta(chat, tipo, categoria, descricao, valor, data) {
  const contas = await D.contas();
  if (!contas.length) return enviar(chat, 'Nenhuma conta cadastrada. Use /add-conta nome saldo.');
  const chave = crypto.randomUUID().slice(0, 8);
  await cache.gravarJson(`tgpend:${chave}`, { tipo, categoria, descricao, valor, data: data || hoje() }, 86400);
  await enviarComBotoes(chat, 'Escolha a conta:', { inline_keyboard: contas.map(a => [{ text: `${a.description} (${a.amount})`, callback_data: `tx:${chave}:${a.accountId}` }]) });
}

async function roteador(update) {
  const chat = update.callback_query ? update.callback_query.message?.chat?.id : update.message?.chat?.id;
  const texto = update.message?.text ?? null;
  if (chat == null) return;
  if (!(await chatPermitido(chat, texto))) return;
  if (update.callback_query) return botao(update.callback_query.id, update.callback_query.data, chat);
  const msg = update.message;
  if (msg.photo?.length) return foto(msg);
  if (msg.voice) return audio(msg);
  if (texto == null) return;
  const partes = texto.trim().split(/\s+/);
  if (partes[0] === '/start') {
    await supa('owner?owner_id=eq.1', { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ telegram_chat_id: chat }) });
    return enviar(chat, AJUDA);
  }
  try {
    switch (partes[0]) {
      case '/hoje': return enviar(chat, await require('./monitor.cjs').resumoDoDia());
      case '/ia': {
        const pergunta = texto.trim().slice(3).trim();
        if (!pergunta) return enviar(chat, 'Pergunte algo. Exemplo: /ia quanto gastei com mercado este mês?');
        if (!ia.configurada()) return enviar(chat, 'IA não configurada: falta GEMINI_API_KEY.');
        try { return enviar(chat, await require('./assistente.cjs').perguntar(pergunta)); }
        catch { return enviar(chat, 'Não consegui falar com a IA agora. Tente de novo.'); }
      }
      case '/gasto':
      case '/entrada': {
        if (await curtoDemais(partes, 4, chat)) return;
        const tipo = partes[0] === '/gasto' ? 'EXPENSE' : 'INCOME';
        const contaNomeada = await idContaPeloNome(partes[1]);
        const data = dataOpcional(partes);
        const iValor = data == null ? partes.length - 1 : partes.length - 2;
        if (contaNomeada != null && partes.length >= 4) {
          const r = await D.registrar(tipo, partes[2], contaNomeada, partes[iValor], partes.slice(3, iValor).join(' '), data || hoje());
          return enviar(chat, `${tipo === 'EXPENSE' ? 'Gasto' : 'Entrada'} registrad${tipo === 'EXPENSE' ? 'o' : 'a'}. Saldo: ${r.newBalance}`);
        }
        return pedirConta(chat, tipo, partes[1], partes.slice(2, iValor).join(' '), partes[iValor], data);
      }
      case '/categorias':
        return enviar(chat, '📈 Your categories:\n' + (await D.categorias()).map(c => `ID: ${c.categoryId} - ${c.categoryDescription}\n`).join(''));
      case '/add-categoria': case '/add_categoria':
        if (await curtoDemais(partes, 2, chat)) return;
        return enviar(chat, await D.adicionarCategoria(partes[1]));
      case '/add': case '/add-conta': case '/add_conta':
        if (await curtoDemais(partes, 3, chat)) return;
        return enviar(chat, await D.adicionarConta(partes[1], Number(formatarValor(partes[2]))));
      case '/contas':
        return enviar(chat, '🏦 Your accounts:\n' + (await D.contas()).map(a => `ID: ${a.accountId} - ${a.description} | ${a.amount}\n`).join(''));
      case '/transacoes': {
        const l = (await D.relatorios.lista(maisDias(hoje(), -7), hoje(), null)).reverse();
        return enviar(chat, '⚡️Last transactions:\n' + l.map(t => `ID: ${t.id} - ${t.description} - ${t.amount}\n`).join(''));
      }
      case '/deletar-transacao': case '/deletar_transacao':
        if (await curtoDemais(partes, 2, chat)) return;
        return enviar(chat, await D.apagarLancamento(parseInt(partes[1], 10)));
      case '/deletar-conta': case '/deletar_conta': {
        if (await curtoDemais(partes, 2, chat)) return;
        const id = await idContaPeloNome(partes[1]);
        return enviar(chat, id == null ? `Conta não encontrada: ${partes[1]}` : await D.apagarConta(id));
      }
      case '/remover': {
        if (partes.length === 1) return pedirRemocaoConta(chat);
        const segundo = partes[1].toLowerCase();
        if (partes.length === 2 && ['transacao', 'transações', 'transacoes'].includes(segundo)) return pedirRemocaoLancamento(chat);
        if (partes.length === 2 && segundo === 'conta') return pedirRemocaoConta(chat);
        if (partes.length < 3 || segundo !== 'conta') return enviar(chat, 'Use /remover para escolher uma conta.');
        let id = await idContaPeloNome(partes[2]);
        if (id == null) { id = /^\d+$/.test(partes[2]) ? Number(partes[2]) : null; if (id == null) return enviar(chat, 'Conta não encontrada.'); }
        return confirmarRemocaoConta(chat, id, partes[2]);
      }
      default:
        if (!texto.startsWith('/')) return conversarIa(chat, texto);
    }
  } catch (e) {
    if (e.categoriaInexistente) return enviar(chat, 'Categoria não encontrada. Use /categorias ou cadastre com /add-categoria NOME.');
    return enviar(chat, 'Não consegui registrar. Verifique a categoria, o ID da conta e o valor. Use /categorias e /contas para consultar.');
  }
}

async function conversarIa(chat, texto) {
  if (!ia.configurada()) return enviar(chat, 'Use os comandos (/start mostra todos). Para conversar comigo em texto livre, falta a GEMINI_API_KEY.');
  try { await enviar(chat, await require('./assistente.cjs').conversar('telegram', texto)); }
  catch (e) { await enviar(chat, e.message || 'Não consegui falar com a IA agora. Tente de novo.'); }
}

/* foto de comprovante: lê com a IA e pergunta a conta */
async function foto(msg) {
  const chat = msg.chat.id;
  if (!ia.temGemini()) return enviar(chat, 'Para ler comprovantes falta a GEMINI_API_KEY.');
  try {
    const melhor = msg.photo[msg.photo.length - 1];
    const r = await require('./ia-midia.cjs').lerComprovante(await baixarArquivo(melhor.file_id), 'image/jpeg');
    if (r.erro) return enviar(chat, r.erro);
    const valor = Number(r.valor).toFixed(2).replace('.', ',');
    const descricao = r.estabelecimento || 'Comprovante', categoria = r.categoria || 'Outros', data = r.data || hoje();
    await enviar(chat, `Li o comprovante: ${descricao}, R$ ${valor}, ${categoria}, ${data}.`);
    await pedirConta(chat, r.tipo === 'INCOME' ? 'INCOME' : 'EXPENSE', categoria, descricao, valor, data);
  } catch { await enviar(chat, 'Não consegui ler essa foto. Tente de novo com mais nitidez.'); }
}

/* áudio: o Gemini ouve e devolve o lançamento em JSON (prompt voice-parser.txt) */
async function audio(msg) {
  const chat = msg.chat.id;
  try {
    const bytes = await baixarArquivo(msg.voice.file_id);
    if (!ia.temGemini()) return enviar(chat, 'IA não configurada: falta GEMINI_API_KEY.');
    const cats = (await D.categorias()).map(c => `ID: ${c.categoryId} - ${c.categoryDescription}\n`).join('');
    const contas = (await D.contas()).map(a => `ID: ${a.accountId} - ${a.description} - ${a.amount}\n`).join('');
    const prompt = require('./prompts.cjs').PARSER_DE_VOZ(cats, contas) + '\n\nA mensagem do usuário é o ÁUDIO anexado: entenda a fala e responda apenas com o JSON.';
    const resposta = await ia.gerarDeMidia(prompt, bytes, 'audio/ogg');
    if (resposta.includes('repetir')) return enviar(chat, '🚨 Voice command not recognized, send again.');
    if (resposta.includes('categoria')) return enviar(chat, '🚨 Category not found, try with valid category');
    const t = lerJsonIa(resposta);
    if (t.operationType === 'EXPENSE') { await D.registrar('EXPENSE', t.category, t.accountId, String(t.amount), t.description); return enviar(chat, '✅ Voice expense saved successfully!'); }
    if (t.operationType === 'INCOME') { await D.registrar('INCOME', t.category, t.accountId, String(t.amount), t.description); return enviar(chat, '✅ Voice income saved successfully!'); }
  } catch { await enviar(chat, 'Não consegui processar o áudio. Tente de novo.'); }
}

/* ---------- botões ---------- */
async function pedirRemocaoConta(chat) {
  const contas = await D.contas();
  if (!contas.length) return enviar(chat, 'Nenhuma conta cadastrada.');
  return enviarComBotoes(chat, 'Escolha a conta para remover:', { inline_keyboard: contas.map(a => [{ text: `${a.description} (${a.amount})`, callback_data: `rm:${a.accountId}` }]) });
}
const confirmarRemocaoConta = (chat, id, nome) => enviarComBotoes(chat, `Remover a conta ${nome}?`,
  { inline_keyboard: [[{ text: 'Sim', callback_data: `rmconfirm:${id}:yes` }, { text: 'Não', callback_data: `rmconfirm:${id}:no` }]] });
async function pedirRemocaoLancamento(chat) {
  /* o Telegram limita o tamanho do teclado: mostra os 80 mais recentes */
  const l = (await D.relatorios.lista('2000-01-01', maisDias(hoje(), 1), null)).reverse().slice(0, 80);
  if (!l.length) return enviar(chat, 'Nenhuma transação cadastrada.');
  return enviarComBotoes(chat, 'Escolha a transação para remover:', { inline_keyboard: l.map(t => [{ text: `${t.date} | ${t.description} ${t.operationType === 'EXPENSE' ? '-' : '+'}${t.amount}`.slice(0, 60), callback_data: `td:${t.id}` }]) });
}
async function botao(id, dados, chat) {
  if (!(await chatPermitido(chat, null)) || dados == null) return;
  if (dados.startsWith('rm:')) {
    const contaId = Number(dados.slice(3));
    const conta = (await D.contas()).find(a => a.accountId === contaId);
    if (!conta) return responderBotao(id, 'Conta não encontrada');
    await responderBotao(id, 'Conta selecionada');
    return confirmarRemocaoConta(chat, contaId, conta.description);
  }
  if (dados.startsWith('rmconfirm:')) {
    const [, contaId, resp] = dados.split(':');
    if (!resp) return responderBotao(id, 'Opção inválida');
    await responderBotao(id, resp === 'yes' ? 'Removendo' : 'Cancelado');
    return enviar(chat, resp === 'yes' ? await D.apagarConta(Number(contaId)) : 'Remoção cancelada.');
  }
  if (dados.startsWith('td:')) {
    const tid = Number(dados.slice(3));
    const t = (await D.relatorios.lista('2000-01-01', maisDias(hoje(), 1), null)).find(x => x.id === tid);
    if (!t) return responderBotao(id, 'Transação não encontrada');
    await responderBotao(id, 'Transação selecionada');
    return enviarComBotoes(chat, `Remover ${t.description} de ${t.date}?`, { inline_keyboard: [[{ text: 'Sim', callback_data: `tdconfirm:${t.id}:yes` }, { text: 'Não', callback_data: `tdconfirm:${t.id}:no` }]] });
  }
  if (dados.startsWith('tdconfirm:')) {
    const [, tid, resp] = dados.split(':');
    if (!resp) return responderBotao(id, 'Opção inválida');
    await responderBotao(id, resp === 'yes' ? 'Removendo' : 'Cancelado');
    return enviar(chat, resp === 'yes' ? await D.apagarLancamento(Number(tid)) : 'Remoção cancelada.');
  }
  if (!dados.startsWith('tx:')) return;
  const [, chave, contaId] = dados.split(':');
  const pendente = chave ? await cache.lerJson(`tgpend:${chave}`) : null;
  if (!pendente) return responderBotao(id, 'Essa escolha expirou. Envie o comando novamente.');
  await cache.apagar(`tgpend:${chave}`);
  try {
    const r = await D.registrar(pendente.tipo, pendente.categoria, Number(contaId), pendente.valor, pendente.descricao, pendente.data);
    await responderBotao(id, 'Registrado');
    await enviar(chat, `Registrado. Saldo: ${r.newBalance}`);
  } catch (e) {
    if (e.categoriaInexistente) { await responderBotao(id, 'Categoria não encontrada'); return enviar(chat, 'Categoria não encontrada. Use /categorias ou cadastre com /add-categoria NOME.'); }
    await responderBotao(id, 'Não foi possível registrar');
    await enviar(chat, 'Não consegui registrar. Confira categoria e valor.');
  }
}

/* ---------- configuração do webhook e status ---------- */
async function nomeDoBot() {
  const c = await cache.ler('tg:username').catch(() => null);
  if (c) return c;
  if (!TOKEN()) return null;
  try {
    const r = await fetch(API('getMe'), { signal: AbortSignal.timeout(8000) }).then(x => x.json());
    const u = r?.result?.username || null;
    if (u) await cache.gravar('tg:username', u, 86400);
    return u;
  } catch { return null; }
}
async function statusDoBot() {
  if (!TOKEN()) return 'desativado (TELEGRAM_BOT_TOKEN vazio)';
  try {
    const r = await fetch(API('getWebhookInfo'), { signal: AbortSignal.timeout(8000) }).then(x => x.json());
    if (!r?.ok) return 'token inválido: confira TELEGRAM_BOT_TOKEN';
    const w = r.result || {};
    if (!w.url) return 'webhook não configurado';
    if (w.last_error_message && w.last_error_date && Date.now() / 1000 - w.last_error_date < 3600) return `erro recente do webhook: ${w.last_error_message}`;
    return 'ativo';
  } catch { return 'sem conexão com o Telegram'; }
}
async function configurarWebhook(urlBase) {
  return chamar('setWebhook', {
    url: `${urlBase.replace(/\/$/, '')}/api/integration/telegram-webhook`, secret_token: process.env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ['message', 'callback_query'], drop_pending_updates: false, max_connections: 10
  });
}

module.exports = { enviar, roteador, nomeDoBot, statusDoBot, configurarWebhook };
