/* Atalhos do iPhone (automação de Transação da Carteira/Apple Pay e "Registrar no Flux").
   Equivale a ShortcutService: chave própria (só o hash fica guardado), categoria aprendida/IA, divisão da conta, desfazer. */
const crypto = require('node:crypto');
const { ErroHttp, supa, rpc, cache, hoje, maisDias, dataValida, formatarValor, norm, sha256, iguaisSeguro, lerJsonIa, brl } = require('./base.cjs');
const D = require('./dados.cjs');
const ia = require('./ia.cjs');

const CHAVE = 'shortcut_key_hash';
const avisarTelegram = async texto => {
  try { const chat = await D.chatDoDono(); if (chat != null) await require('./telegram.cjs').enviar(chat, texto); } catch { }
};

/* ---------- chave do atalho ---------- */
const temChave = async () => (await D.lerConfigTexto(CHAVE)) != null;
async function criarChave() {
  const chave = 'flx_' + crypto.randomBytes(32).toString('base64url');
  await D.gravarConfigTexto(CHAVE, sha256(chave));
  return chave;
}
const revogarChave = () => D.apagarConfig(CHAVE);
async function chaveValida(chave) {
  if (!chave || chave.length < 20 || chave.length > 200) return false;
  const h = await D.lerConfigTexto(CHAVE);
  return h != null && iguaisSeguro(h, sha256(chave));
}

/* ---------- menus do atalho ---------- */
async function opcoes() {
  return { categorias: (await D.categorias()).map(c => c.categoryDescription).sort((a, b) => a.localeCompare(b)), contas: (await D.contas()).map(a => a.description) };
}

/* ---------- registro ---------- */
/* "R$ 25,90", "25.90", "BRL 1.250,00" -> 25.90 */
function lerValor(bruto) {
  const limpo = String(bruto ?? '').replace(/[^0-9,.\-]/g, '');
  if (!limpo.trim()) throw new ErroHttp(400, 'valor ausente');
  const v = Math.abs(Number(formatarValor(limpo)));
  if (!Number.isFinite(v) || v <= 0 || v > 1000000) throw new ErroHttp(400, 'valor inválido');
  return Math.round(v * 100) / 100;
}
async function escolherConta(cartao, nomeConta) {
  const contas = await D.contas();
  /* cartão da Carteira configurado como cartão de crédito (Faturas): a compra vai para a conta do cartão */
  /* palavra da Carteira (ex.: "nubank") que identifica o cartão de crédito configurado em Faturas */
  const naCarteira = ` ${norm(cartao)} `;
  if (norm(cartao) && !norm(nomeConta)) {
    for (const cfg of (await D.lerConfig('cards')) || []) {
      if ((cfg.carteira || []).some(n => norm(n) && naCarteira.includes(` ${norm(n)} `))) {
        const conta = contas.find(a => a.accountId === Number(cfg.accountId));
        if (conta) return conta;
      }
    }
  }
  for (const pista of [nomeConta, cartao]) {
    const h = norm(pista);
    if (!h) continue;
    for (const a of contas) { const n = norm(a.description); if (h === n || h.includes(n) || n.includes(h)) return a; }
  }
  return contas.find(a => a.kind === 'conta') || contas[0];
}
async function ultimaCategoria(loja) {
  const k = String(loja || '').replace(/\*/g, ' ').trim();
  if (k.length < 4) return null;
  return rpc('flux_ultima_categoria', { p_like: k.slice(0, 14).toLowerCase() + '%' });
}
const casarCategoria = (nome, todas) => { const w = norm(nome); return w ? (todas.find(c => norm(c) === w) || null) : null; };
async function escolherCategoria(pedida, loja) {
  const todas = (await D.categorias()).map(c => c.categoryDescription);
  const pedido = casarCategoria(pedida, todas);
  if (pedido) return pedido;
  const lembrada = casarCategoria(await ultimaCategoria(loja), todas);
  if (lembrada) return lembrada;
  if (ia.configurada() && loja) {
    try {
      const r = (await ia.gerar(`Escolha UMA categoria de gasto para este estabelecimento. Responda SOMENTE o nome exato da categoria, sem pontuação. Categorias: ${todas.join(', ')}. Se nenhuma servir, responda Outros.`, loja)).trim();
      const c = casarCategoria(r, todas);
      if (c) return c;
    } catch { }
  }
  return casarCategoria('Outros', todas) || todas[0];
}
async function interpretar(contexto, loja, valor, cartao) {
  if (!ia.configurada()) return null;
  const cats = (await D.categorias()).map(c => c.categoryDescription).sort((a, b) => a.localeCompare(b));
  const contas = (await D.contas()).map(a => a.description);
  const lembrada = await ultimaCategoria(loja);
  const sistema = `Você interpreta o contexto que o dono do app financeiro falou ou escreveu sobre um pagamento que acabou de fazer.
Responda SOMENTE um JSON puro, sem markdown, com estas chaves:
{"categoria": UMA da lista ou null, "descricao": texto curto do que foi (ex.: "Almoço com a Maria") ou null,
 "conta": nome de uma conta da lista, só se ele disse de qual conta/cartão saiu, ou null,
 "dividido_por": inteiro maior ou igual a 1: se ele disse que dividiu/rachou entre N pessoas (contando com ele), N; senão 1,
 "nota": observação útil que sobrou (motivo, pessoa, lugar) ou null,
 "entrada": true se ele RECEBEU dinheiro (ganhei, recebi, pix recebido, reembolso), senão false}
Regras: não invente; use o contexto antes de tudo (ele sabe o que comprou), o estabelecimento só como pista.
Categorias: ${cats.join(', ')}
Contas: ${contas.join(', ')}`;
  const usuario = `Estabelecimento: ${loja}\nValor: R$ ${valor}\nCartão: ${cartao || ''}${lembrada ? `\nCategoria usada antes nesse estabelecimento: ${lembrada}` : ''}\nContexto do dono: ${contexto}`;
  try {
    const n = lerJsonIa(await ia.gerar(sistema, usuario));
    return {
      categoria: casarCategoria(n.categoria || '', cats), descricao: String(n.descricao || '').trim(), conta: String(n.conta || '').trim(),
      divisao: Math.max(1, Math.min(20, parseInt(n.dividido_por, 10) || 1)), nota: String(n.nota || '').trim(), entrada: n.entrada === true
    };
  } catch { return null; }
}
async function extrairDoContexto(contexto) {
  if (!contexto || !ia.configurada()) return null;
  try {
    return lerJsonIa(await ia.gerar(`Extraia de uma frase em português sobre um gasto. Responda SOMENTE um JSON puro:
{"valor": número em reais com ponto decimal (ex.: "1 real" = 1, "dois e cinquenta" = 2.5, "R$ 12,90" = 12.9) ou null se não houver valor,
 "estabelecimento": nome do lugar/coisa comprada ou null}
Não invente valores.`, contexto));
  } catch { return null; }
}

async function registrarPagamento(corpo) {
  let loja = String(corpo.merchant || '').trim().slice(0, 120);
  const contexto = String(corpo.context || '').trim().slice(0, 600);
  let total;
  try { total = lerValor(corpo.amount); }
  catch (e) {
    /* a Carteira não mandou o valor: tenta tirar da frase ("gastei 1 real no pastelzinho") */
    const n = await extrairDoContexto(contexto);
    try { total = n && n.valor != null ? lerValor(String(n.valor)) : null; } catch { total = null; }
    if (total == null) throw e;
    if (!loja) loja = String((await extrairDoContexto(contexto))?.estabelecimento || '').trim();
  }
  let nota = String(corpo.note || '').trim();
  let data = hoje();
  const dataBruta = String(corpo.date || '');
  if (dataBruta.length >= 10 && dataValida(dataBruta.slice(0, 10))) {
    const d = dataBruta.slice(0, 10);
    if (d <= maisDias(data, 1) && d > maisDias(data, -45)) data = d;
  }
  /* o atalho pode disparar duas vezes: o mesmo gasto em 90 s conta uma vez */
  if (await cache.incr('apay:' + sha256(`${norm(loja)}|${total}|${data}`).slice(0, 24), 90) > 1)
    return { ok: true, duplicado: true, mensagem: 'Esse gasto já foi registrado agora há pouco.' };
  const leitura = contexto ? await interpretar(contexto, loja, total, corpo.card) : null;
  if (leitura && leitura.entrada) return registrarFrase({ context: contexto });
  if (contexto && !leitura) nota = (nota ? nota + ' | ' : '') + contexto;
  else if (leitura && leitura.nota && norm(leitura.nota) !== norm(loja)) nota = (nota ? nota + ' | ' : '') + leitura.nota;
  const conta = await escolherConta(corpo.card, leitura && leitura.conta ? leitura.conta : corpo.account);
  const categoria = leitura && leitura.categoria ? leitura.categoria : await escolherCategoria(corpo.category, loja);
  const divisao = leitura ? leitura.divisao : 1;
  const valor = divisao > 1 ? Math.round(total / divisao * 100) / 100 : total;
  const onde = loja || 'Apple Pay';
  const oque = leitura && leitura.descricao ? `${leitura.descricao} (${onde})` : onde;
  const descricao = (oque + (nota ? ` — ${nota}` : '')).slice(0, 250);
  const r = await D.registrarComOrigem({ tipo: 'EXPENSE', categoria, contaId: conta.accountId, valor, descricao, data, origem: 'apple-pay' });
  await guardarLocal(r.id, corpo);
  const parte = divisao > 1 ? `R$ ${brl(valor)} (sua parte de R$ ${brl(total)} ÷ ${divisao})` : `R$ ${brl(valor)}`;
  const mensagem = `${parte} · ${oque} · ${categoria} · ${conta.description}`;
  await avisarTelegram(`📱 Apple Pay registrado\n${mensagem}${nota ? `\nNota: ${nota}` : ''}`);
  return { ok: true, id: r.id, valor, valor_total: total, dividido_por: divisao, categoria, conta: conta.description, saldo_da_conta: r.saldo, interpretado_pela_ia: !!leitura, mensagem: `Registrado: ${mensagem}` };
}

async function idContaPorNome(nome) {
  const h = norm(nome);
  if (!h) return null;
  for (const a of await D.contas()) { const n = norm(a.description); if (h === n || h.includes(n) || n.includes(h)) return a.accountId; }
  return null;
}
const PALAVRAS_ENTRADA = /\b(recebi|ganhei|caiu|devolveu|devolveram|reembols\w*|me pagou|me pagaram|salario|entrou|pix recebido)\b/;
const PALAVRAS_GASTO = /\b(paguei|gastei|comprei|abasteci)\b/;
const pareceEntrada = c => { const n = norm(c); return PALAVRAS_ENTRADA.test(n) && !PALAVRAS_GASTO.test(n); };

/* atalho "Registrar no Flux": a IA decide se é gasto, entrada ou transferência */
async function registrarFrase(corpo) {
  const contexto = String(corpo.context || '').trim().slice(0, 600);
  if (!contexto) throw new ErroHttp(400, 'frase vazia');
  if (!ia.configurada()) throw new ErroHttp(400, 'IA indisponível');
  const cats = (await D.categorias()).map(c => c.categoryDescription).sort((a, b) => a.localeCompare(b));
  const contas = (await D.contas()).map(a => a.description);
  let n;
  try {
    n = lerJsonIa(await ia.gerar(`Você interpreta uma frase do dono de um app financeiro sobre um lançamento. Responda SOMENTE um JSON puro:
{"tipo": "gasto", "entrada" (recebeu dinheiro, pix recebido, salário, reembolso) ou "transferencia" (moveu dinheiro entre contas dele),
 "valor": número em reais com ponto decimal ("1 real" = 1, "dois e cinquenta" = 2.5) ou null,
 "descricao": texto curto do que foi (ex.: "Pix recebido", "Pastelzinho") ou null,
 "categoria": UMA da lista ou null (entrada de pix de terceiros: "Entradas de terceiros"; salário: "Renda"),
 "conta": nome de uma conta da lista só se ele citou, ou null,
 "conta_origem": só em transferencia: conta de onde saiu, da lista, ou null,
 "conta_destino": só em transferencia: conta para onde foi, da lista, ou null,
 "dividido_por": inteiro >= 1 (só para gasto dividido), senão 1}
Não invente. Categorias: ${cats.join(', ')}
Contas: ${contas.join(', ')}`, contexto));
  } catch { throw new ErroHttp(400, 'a IA não conseguiu interpretar agora'); }
  let valor;
  try { valor = lerValor(n.valor == null ? '' : String(n.valor)); } catch { throw new ErroHttp(400, 'não achei o valor na frase'); }
  const oque = String(n.descricao || '').trim();
  const tipo = String(n.tipo || '').toLowerCase();
  if (tipo.startsWith('transfer')) {
    const de = await idContaPorNome(n.conta_origem), para = await idContaPorNome(n.conta_destino);
    if (de == null || para == null) throw new ErroHttp(400, 'não entendi de qual conta para qual conta');
    return D.transferir(de, para, String(valor), null, oque);
  }
  const entrada = tipo.startsWith('entrada') || tipo === 'renda' || pareceEntrada(contexto);
  if (!entrada) return registrarPagamento({ merchant: oque, amount: String(valor), context: contexto, lat: corpo.lat, lon: corpo.lon, cidade: corpo.cidade, estado: corpo.estado });
  if (await cache.incr('apay:' + sha256(`in|${norm(oque)}|${valor}|${hoje()}`).slice(0, 24), 90) > 1)
    return { ok: true, duplicado: true, mensagem: 'Essa entrada já foi registrada agora há pouco.' };
  const conta = await escolherConta(null, n.conta || '');
  const categoria = casarCategoria(n.categoria || '', cats) || casarCategoria('Entradas de terceiros', cats) || cats[0];
  const descricao = `${oque || 'Entrada'} — ${contexto}`.slice(0, 250);
  const r = await D.registrarComOrigem({ tipo: 'INCOME', categoria, contaId: conta.accountId, valor, descricao, data: hoje(), origem: 'apple-pay' });
  await guardarLocal(r.id, corpo);
  const mensagem = `R$ ${brl(valor)} · ${oque || 'Entrada'} · ${categoria} · ${conta.description}`;
  await avisarTelegram(`📥 Entrada registrada pelo atalho\n${mensagem}`);
  return { ok: true, id: r.id, tipo: 'entrada', valor, categoria, conta: conta.description, saldo_da_conta: r.saldo, mensagem: `Entrada registrada: ${mensagem}` };
}

/* localização do iPhone (opcional): lat/lon do GPS e/ou cidade/estado da ação "Obter Localização Atual" */
async function guardarLocal(id, corpo) {
  if (!corpo || (corpo.lat == null && corpo.cidade == null)) return;
  try { await require('./locais.cjs').salvarGps(id, { lat: corpo.lat, lon: corpo.lon, cidade: corpo.cidade, estado: corpo.estado, pais: corpo.pais }); } catch { }
}

/* desfaz um registro do Apple Pay (só entre os 20 últimos) */
async function desfazer(id) {
  const ultimos = await supa('transactions?select=transactions_id&import_source=eq.apple-pay&order=transactions_id.desc&limit=20');
  if (!ultimos.some(t => t.transactions_id === Number(id))) return { ok: false, mensagem: 'Não encontrei esse registro para desfazer.' };
  const r = await rpc('flux_apagar', { p_id: Number(id) });
  await cache.apagar('radar');
  const entrada = r.tipo === 'INCOME';
  return { ok: true, mensagem: `Desfeito: ${entrada ? 'a entrada' : 'o gasto'} foi apagada e o saldo da conta voltou.` };
}

async function recentes() {
  const l = await supa('transactions?select=transactions_id,timestamp,description,amount,category(description),account(description)&import_source=eq.apple-pay&order=transactions_id.desc&limit=15');
  return l.map(t => ({ id: t.transactions_id, data: t.timestamp, descricao: t.description, valor: Number(t.amount), categoria: t.category?.description, conta: t.account?.description }));
}

module.exports = { temChave, criarChave, revogarChave, chaveValida, opcoes, registrarPagamento, registrarFrase, desfazer, recentes };
