/* Contas, categorias, lançamentos, configurações e relatórios do painel.
   Equivale a AccountService, CategoryService, TransactionsService/Repository, LedgerService, TransferService e SettingsService. */
const crypto = require('node:crypto');
const { ErroHttp, supa, rpc, enc, cache, hoje, maisDias, cent, real, formatarValor, norm, capitalizar } = require('./base.cjs');

const ESTORNO = 'Estorno';

/* ---------- VR / benefícios ---------- */
/* InsightsService.isBenefit */
const ehBeneficio = desc => {
  const n = norm(desc);
  return n === 'vr' || n === 'va' || n.startsWith('vr ') || n.startsWith('vr-') || n.startsWith('vale refeicao') || n.startsWith('vale alimentacao');
};
/* filtro das listagens/agrupamentos do repositório (NOT IN + NOT LIKE) */
const foraDaListagem = desc => {
  const l = String(desc || '').toLowerCase();
  return l === 'vr' || l === 'va' || l.startsWith('vr ') || l.startsWith('vr-') || l.startsWith('vale refeição') || l.startsWith('vale alimentação')
    || l.startsWith('vale-refeição') || l.startsWith('vale-alimentação');
};
/* filtro dos totais de gasto/entrada (só NOT IN, como no Java) */
const foraDosTotais = desc => ['vr', 'va', 'vale refeição', 'vale alimentação', 'vale-refeição', 'vale-alimentação'].includes(String(desc || '').toLowerCase());

/* ---------- contas e categorias ---------- */
/* tipo de cada conta: cartão de crédito e investimento vêm das configurações (cards, investments) */
async function tiposDeConta() {
  const [cards, invs] = await Promise.all([lerConfig('cards'), lerConfig('investments')]);
  const tipos = new Map();
  for (const c of Array.isArray(cards) ? cards : []) tipos.set(Number(c.accountId), 'cartao');
  for (const i of Array.isArray(invs) ? invs : []) tipos.set(Number(i.accountId), 'investimento');
  return tipos;
}
async function contas() {
  const [linhas, tipos] = await Promise.all([supa('account?select=account_id,description,balance&order=account_id.asc'), tiposDeConta()]);
  return linhas.map(a => ({ accountId: a.account_id, description: a.description, amount: Number(a.balance),
    kind: tipos.get(a.account_id) || (ehBeneficio(a.description) ? 'beneficio' : 'conta') }));
}
/* dinheiro do dia a dia: conta corrente (sem VR, cartão de crédito ou investimento) */
const ehLivre = conta => conta.kind === 'conta';
async function categorias() {
  return (await supa('category?select=category_id,description&order=category_id.asc'))
    .map(c => ({ categoryId: c.category_id, categoryDescription: c.description }));
}
async function idCategoria(descricao) {
  const l = await supa(`category?select=category_id&description=eq.${enc(descricao)}&limit=1`);
  return l[0]?.category_id ?? null;
}
async function adicionarConta(descricao, saldo) {
  await supa('account', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ owner_id: 1, description: descricao, balance: saldo }) });
  return `Account added: ${descricao}`;
}
async function adicionarCategoria(descricao) {
  const d = capitalizar(descricao);
  if (await idCategoria(d) != null) return 'Category already exists.';
  await supa('category', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ description: d }) });
  return `Category ${d} created!`;
}
async function definirSaldo(contaId, saldo) {
  const r = await supa(`account?account_id=eq.${Number(contaId)}`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ balance: saldo }) });
  await cache.apagar('radar');
  return r.length > 0;
}
async function apagarConta(contaId) {
  const id = Number(contaId);
  const existe = await supa(`account?select=account_id&account_id=eq.${id}`);
  if (!existe.length) return `Account not found: ${id}`;
  const usado = await supa(`transactions?select=transactions_id&account_id=eq.${id}&limit=1`);
  if (usado.length) return 'Account has transactions. Delete its transactions first.';
  await supa(`account?account_id=eq.${id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
  return `Account deleted: ${id}`;
}

/* ---------- lançamentos ---------- */
/* todos os lançamentos do período (todas as contas, inclusive VR), paginando de 1000 em 1000 */
async function livro(de, ate, contaId = null) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const pagina = await supa(`rpc/flux_ledger?limit=1000&offset=${offset}`, {
      method: 'POST', body: JSON.stringify({ p_inicio: de, p_fim: ate, p_conta: contaId == null ? null : Number(contaId) })
    });
    out.push(...pagina.map(t => ({
      id: t.id, description: t.description, amount: Number(t.amount), date: t.date, categoryDescription: t.category_description,
      operationType: t.operation_type, accountDescription: t.account_description, accountId: t.account_id,
      recorrente: !!t.recorrente, importSource: t.import_source
    })));
    if (pagina.length < 1000) return out;
  }
}
const paraDto = t => ({ id: t.id, description: t.description, amount: t.amount, date: t.date, categoryDescription: t.categoryDescription, operationType: t.operationType, accountDescription: t.accountDescription });
const ehEstorno = t => t.operationType === 'INCOME' && String(t.categoryDescription || '').toLowerCase() === ESTORNO.toLowerCase();

/* registerExpense/registerIncome: categoria com a 1ª letra maiúscula, valor no formato brasileiro */
async function registrar(tipo, categoria, contaId, valor, descricao, data = hoje()) {
  const nome = capitalizar(String(categoria || ''));
  const catId = await idCategoria(nome);
  if (catId == null) { const e = new ErroHttp(400, 'Categoria não encontrada.'); e.categoriaInexistente = true; throw e; }
  const numero = Number(formatarValor(valor));
  if (!Number.isFinite(numero) || numero <= 0) throw new ErroHttp(400, 'Valor inválido.');
  const r = await rpc('flux_lancar', { p_conta: Number(contaId), p_categoria: catId, p_descricao: String(descricao || ''), p_data: data, p_valor: numero, p_tipo: tipo });
  await cache.apagar('radar');
  return { id: r.id, amount: numero, newBalance: Number(r.saldo) };
}
/* lançamento com origem (Apple Pay, atalho) e categoria já resolvida pelo nome exato */
async function registrarComOrigem({ tipo, categoria, contaId, valor, descricao, data, origem }) {
  const catId = await idCategoria(categoria);
  if (catId == null) throw new ErroHttp(400, 'Categoria não encontrada.');
  const r = await rpc('flux_lancar', { p_conta: Number(contaId), p_categoria: catId, p_descricao: descricao, p_data: data, p_valor: valor, p_tipo: tipo, p_origem: origem });
  await cache.apagar('radar');
  return { id: r.id, saldo: Number(r.saldo) };
}
async function apagarLancamento(id) {
  const r = await rpc('flux_apagar', { p_id: Number(id) });
  await cache.apagar('radar');
  if (!r.ok) return `No transactions found for this id: ${id}`;
  return `Transaction deleted ${r.descricao} - ${Number(r.valor)}`;
}

/* ---------- transferência entre contas próprias (TransferService) ---------- */
async function nomeConta(id) {
  const l = await supa(`account?select=description&account_id=eq.${Number(id)}`);
  if (!l.length) throw new ErroHttp(400, 'Conta não encontrada.');
  return l[0].description;
}
async function transferir(deId, paraId, valorBruto, data, nota) {
  if (Number(deId) === Number(paraId)) throw new ErroHttp(400, 'Escolha contas diferentes.');
  let valor;
  try { valor = Math.abs(Number(formatarValor(String(valorBruto ?? '').replace(/[^0-9,.]/g, '')))); } catch { valor = NaN; }
  if (!Number.isFinite(valor) || valor <= 0 || valor > 10000000) throw new ErroHttp(400, 'Valor inválido.');
  const quando = data || hoje();
  const de = await nomeConta(deId), para = await nomeConta(paraId);
  const sufixo = nota && String(nota).trim() ? ` — ${String(nota).trim()}` : '';
  const tag = 'xfer-' + crypto.randomUUID().replace(/-/g, '');
  const r = await rpc('flux_transferir', {
    p_de: Number(deId), p_para: Number(paraId), p_valor: valor, p_data: quando,
    p_desc_saida: `Transferência enviada para conta própria (${para})${sufixo}`,
    p_desc_entrada: `Transferência recebida de conta própria (${de})${sufixo}`, p_tag: tag
  });
  await cache.apagar('radar');
  return {
    ok: true, id: r.id, valor, de, para, saldo_de: Number(r.saldo_de), saldo_para: Number(r.saldo_para),
    mensagem: `Movido R$ ${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} de ${de} para ${para}`
  };
}
async function desfazerTransferencia(id) {
  const ok = await rpc('flux_desfazer_transferencia', { p_id: Number(id) });
  if (ok) await cache.apagar('radar');
  return !!ok;
}

/* ---------- configurações (SettingsService) ---------- */
async function lerConfig(chave) {
  const l = await supa(`app_setting?select=setting_value&owner_id=eq.1&setting_key=eq.${enc(chave)}`);
  if (!l.length) return null;
  try { return JSON.parse(l[0].setting_value); } catch { return null; }
}
async function lerConfigTexto(chave) {
  const l = await supa(`app_setting?select=setting_value&owner_id=eq.1&setting_key=eq.${enc(chave)}`);
  return l.length ? l[0].setting_value : null;
}
async function gravarConfigTexto(chave, texto) {
  await supa('app_setting?on_conflict=owner_id,setting_key', {
    method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ owner_id: 1, setting_key: chave, setting_value: texto })
  });
}
async function apagarConfig(chave) {
  await supa(`app_setting?owner_id=eq.1&setting_key=eq.${enc(chave)}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
}
async function gravarConfig(chave, valor) { await cache.apagar('radar'); await gravarConfigTexto(chave, JSON.stringify(valor)); }

async function creditoVr() { const n = await lerConfig('vr_credit'); return typeof n === 'number' ? n : null; }
async function definirCreditoVr(valor) {
  await cache.apagar('radar');
  if (valor == null || !(valor > 0)) await apagarConfig('vr_credit'); else await gravarConfig('vr_credit', valor);
}
async function orcamentos() {
  const n = await lerConfig('budgets');
  const out = {};
  if (n && typeof n === 'object' && !Array.isArray(n)) for (const [k, v] of Object.entries(n)) out[k] = Number(v);
  return out;
}
async function definirOrcamento(categoria, limite) {
  const b = await orcamentos();
  if (limite == null || !(limite > 0)) delete b[categoria]; else b[categoria] = limite;
  await gravarConfig('budgets', b);
}
async function trocarOrcamentos(mapa) {
  const limpo = {};
  for (const [k, v] of Object.entries(mapa || {})) if (k && k.trim() && Number(v) > 0) limpo[k.trim()] = Number(v);
  await gravarConfig('budgets', limpo);
}
async function metas() { const n = await lerConfig('goals'); return Array.isArray(n) ? n : []; }
async function trocarMetas(lista) {
  const limpo = [];
  for (const g of Array.isArray(lista) ? lista : []) {
    const name = String(g?.name ?? '').trim(), target = Number(g?.target ?? 0);
    if (!name || !(target > 0)) continue;
    const o = { id: String(g.id || '').trim() || crypto.randomUUID().slice(0, 8), name, target, saved: Math.max(0, Number(g.saved) || 0) };
    const deadline = String(g.deadline || '').trim();
    if (deadline) { if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline)) throw new ErroHttp(400, 'Dados inválidos: confira valores e datas.'); o.deadline = deadline; }
    limpo.push(o);
  }
  await gravarConfig('goals', limpo);
}
async function todasConfigs() { return { vrCredit: await creditoVr(), budgets: await orcamentos(), goals: await metas() }; }

/* ---------- relatórios do painel (TransactionsRepository) ---------- */
function validarPeriodo(de, ate) { if (de > ate) throw new ErroHttp(400, 'Start date can not be after end date'); }
async function linhasDoRelatorio(de, ate, contaId, filtro) {
  validarPeriodo(de, ate);
  const l = await livro(de, ate, contaId);
  return contaId == null ? l.filter(t => !filtro(t.accountDescription)) : l;
}
const soma = l => real(l.reduce((s, t) => s + cent(t.amount), 0));
const relatorios = {
  async gastoTotal(de, ate, conta) { return soma((await linhasDoRelatorio(de, ate, conta, foraDosTotais)).filter(t => t.operationType === 'EXPENSE')); },
  async entradaTotal(de, ate, conta) { return soma((await linhasDoRelatorio(de, ate, conta, foraDosTotais)).filter(t => t.operationType === 'INCOME')); },
  async recorrenteTotal(de, ate, conta) { return soma((await linhasDoRelatorio(de, ate, conta, foraDaListagem)).filter(t => t.recorrente && t.operationType === 'EXPENSE')); },
  async gastoPorCategoria(de, ate, categoriaId) {
    validarPeriodo(de, ate);
    const cats = await categorias();
    const cat = cats.find(c => c.categoryId === Number(categoriaId));
    if (!cat) throw new ErroHttp(404, "Category doesn't exist");
    return soma((await linhasDoRelatorio(de, ate, null, foraDaListagem)).filter(t => t.operationType === 'EXPENSE' && t.categoryDescription === cat.categoryDescription));
  },
  async ranking(de, ate, conta) {
    const grupos = new Map();
    for (const t of await linhasDoRelatorio(de, ate, conta, foraDaListagem)) {
      if (t.operationType !== 'EXPENSE') continue;
      grupos.set(t.categoryDescription, (grupos.get(t.categoryDescription) || 0) + cent(t.amount));
    }
    return [...grupos].sort((a, b) => b[1] - a[1]).map(([categoryDescription, c]) => ({ total: real(c), categoryDescription }));
  },
  async lista(de, ate, conta) { return (await linhasDoRelatorio(de, ate, conta, foraDaListagem)).map(paraDto); },
  async mensal(de, ate, conta) {
    const m = new Map();
    for (const t of await linhasDoRelatorio(de, ate, conta, foraDaListagem)) {
      const k = t.date.slice(0, 7) + '-01';
      const v = m.get(k) || [0, 0];
      if (t.operationType === 'INCOME') v[0] += cent(t.amount); else if (t.operationType === 'EXPENSE') v[1] += cent(t.amount);
      m.set(k, v);
    }
    return [...m].sort((a, b) => a[0].localeCompare(b[0])).map(([month, [i, e]]) => ({ month, income: real(i), expense: real(e) }));
  },
  async diario(de, ate, conta) {
    const m = new Map();
    for (const t of await linhasDoRelatorio(de, ate, conta, foraDaListagem)) {
      const v = m.get(t.date) || [0, 0];
      if (t.operationType === 'INCOME') v[0] += cent(t.amount); else if (t.operationType === 'EXPENSE') v[1] += cent(t.amount);
      m.set(t.date, v);
    }
    return [...m].sort((a, b) => a[0].localeCompare(b[0])).map(([date, [i, e]]) => ({ date, income: real(i), expense: real(e), net: real(i - e) }));
  }
};

/* ---------- dono ---------- */
async function dono(id = 1) { const l = await supa(`owner?select=*&owner_id=eq.${Number(id)}`); return l[0] || null; }
async function chatDoDono() { return (await dono(1))?.telegram_chat_id ?? null; }

module.exports = {
  ESTORNO, ehBeneficio, foraDaListagem, ehEstorno, paraDto, tiposDeConta, ehLivre, lerConfig, gravarConfig,
  contas, categorias, idCategoria, adicionarConta, adicionarCategoria, definirSaldo, apagarConta,
  livro, registrar, registrarComOrigem, apagarLancamento, transferir, desfazerTransferencia,
  lerConfigTexto, gravarConfigTexto, apagarConfig, creditoVr, definirCreditoVr, orcamentos, definirOrcamento, trocarOrcamentos, metas, trocarMetas, todasConfigs,
  relatorios, dono, chatDoDono, maisDias
};
