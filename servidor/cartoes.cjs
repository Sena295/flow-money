/* Cartões de crédito e faturas.
   Modelo: o cartão é uma conta própria. Compra no cartão = gasto na conta do cartão (saldo fica negativo = dívida);
   pagar a fatura = transferência da conta corrente para o cartão (não é gasto: o gasto já foi a compra);
   Pix no crédito = transferência do cartão para a conta (a cobrança aparece na fatura).
   Configuração em app_setting "cards": [{ accountId, nome, fechamento, vencimento, limite, carteira: [...], pagaCom, desde }]. */
const { ErroHttp, hoje, maisDias, maisMeses, diasEntre, dataValida, cent, real, divHalfUp, norm } = require('./base.cjs');
const D = require('./dados.cjs');

const ehPagamento = t => t.operationType === 'TRANSFER' && (t.importSource === 'pagamento-fatura' || /^Transfer[êe]ncia recebida/i.test(t.description));

async function configs() { const l = await D.lerConfig('cards'); return Array.isArray(l) ? l : []; }

async function salvarConfigs(lista) {
  if (!Array.isArray(lista)) throw new ErroHttp(400, 'Lista de cartões inválida.');
  const contas = await D.contas();
  const invs = (await D.lerConfig('investments')) || [];
  const dia = v => v == null || v === '' ? null : (Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 31 ? Number(v) : (() => { throw new ErroHttp(400, 'Dia de fechamento/vencimento deve ser de 1 a 31.'); })());
  const limpo = lista.map(c => {
    const id = Number(c.accountId);
    if (!contas.some(a => a.accountId === id)) throw new ErroHttp(400, 'Conta do cartão não encontrada.');
    if (invs.some(i => Number(i.accountId) === id)) throw new ErroHttp(400, 'Essa conta está marcada como investimento.');
    const limite = c.limite == null || c.limite === '' ? null : Number(c.limite);
    if (limite != null && !(limite > 0)) throw new ErroHttp(400, 'Limite inválido.');
    if (c.desde && !dataValida(c.desde)) throw new ErroHttp(400, 'Data inicial inválida.');
    return {
      accountId: id, nome: String(c.nome || contas.find(a => a.accountId === id).description).slice(0, 60),
      fechamento: dia(c.fechamento), vencimento: dia(c.vencimento), limite,
      carteira: (Array.isArray(c.carteira) ? c.carteira : String(c.carteira || '').split(',')).map(x => String(x).trim()).filter(Boolean).slice(0, 10),
      pagaCom: c.pagaCom == null || c.pagaCom === '' ? null : Number(c.pagaCom), desde: c.desde || null
    };
  });
  if (new Set(limpo.map(c => c.accountId)).size !== limpo.length) throw new ErroHttp(400, 'Conta repetida na lista de cartões.');
  await D.gravarConfig('cards', limpo);
  return limpo;
}

/* ---------- datas do ciclo ---------- */
const doisDigitos = n => String(n).padStart(2, '0');
function diaNoMes(ano, mes, dia) {   /* dia 31 em mês de 30 vira o último dia */
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return `${ano}-${doisDigitos(mes)}-${doisDigitos(Math.min(dia, ultimo))}`;
}
const mesAnterior = (ano, mes) => mes === 1 ? [ano - 1, 12] : [ano, mes - 1];
const mesSeguinte = (ano, mes) => mes === 12 ? [ano + 1, 1] : [ano, mes + 1];
/* fatura identificada pelo mês do vencimento */
function datas(ano, mes, C, V) {
  const [fa, fm] = C < V ? [ano, mes] : mesAnterior(ano, mes);
  return { vencimento: diaNoMes(ano, mes, V), fechamento: diaNoMes(fa, fm, C) };
}
/* compras do dia do fechamento já entram na fatura seguinte (como no Nubank) */
function faturaDaData(iso, C, V) {
  let [ano, mes] = [Number(iso.slice(0, 4)), Number(iso.slice(5, 7))];
  [ano, mes] = mesAnterior(...mesAnterior(ano, mes));
  for (let i = 0; i < 6; i++) {
    if (iso < datas(ano, mes, C, V).fechamento) return [ano, mes];
    [ano, mes] = mesSeguinte(ano, mes);
  }
  return [ano, mes];
}
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/* ---------- faturas de um cartão ---------- */
async function faturas(accountId) {
  const lista = await configs();
  const cfg = accountId == null ? lista[0] : lista.find(c => Number(c.accountId) === Number(accountId));
  if (!cfg) return { configurado: false, motivo: 'sem_cartao', cartoes: lista };
  const conta = (await D.contas()).find(a => a.accountId === Number(cfg.accountId));
  const base = { cartao: { ...cfg, saldo: conta ? conta.amount : 0, divida: conta ? Math.max(0, -conta.amount) : 0 }, cartoes: lista };
  if (!cfg.fechamento || !cfg.vencimento) return { configurado: false, motivo: 'sem_datas', ...base };
  const C = cfg.fechamento, V = cfg.vencimento, dia = hoje();
  const movs = await D.livro(cfg.desde || '2000-01-01', maisDias(dia, 800), cfg.accountId);
  const cobrancas = movs.filter(t => !ehPagamento(t));
  const pagamentos = movs.filter(ehPagamento).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

  /* do primeiro ciclo com movimento até o ciclo aberto hoje (e os futuros com parcelas) */
  const chaves = cobrancas.map(t => faturaDaData(t.date, C, V)).concat([faturaDaData(dia, C, V)]);
  const ordem = k => k[0] * 12 + k[1];
  let [ano, mes] = chaves.reduce((m, k) => ordem(k) < ordem(m) ? k : m);
  const ultimo = chaves.reduce((m, k) => ordem(k) > ordem(m) ? k : m);
  const lista2 = [];
  const aberta = faturaDaData(dia, C, V);
  while (ordem([ano, mes]) <= ordem(ultimo)) {
    const { vencimento, fechamento } = datas(ano, mes, C, V);
    const [pa, pm] = mesAnterior(ano, mes);
    const inicio = datas(pa, pm, C, V).fechamento;
    const itens = cobrancas.filter(t => t.date >= inicio && t.date < fechamento).map(t => ({
      id: t.id, data: t.date, descricao: t.description, valor: t.amount,
      tipo: t.operationType === 'INCOME' ? 'estorno' : t.operationType === 'TRANSFER' ? 'pix_credito' : 'compra',
      categoria: t.operationType === 'TRANSFER' ? 'Pix no crédito' : t.categoryDescription
    })).sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
    const totalC = itens.reduce((s, i) => s + (i.tipo === 'estorno' ? -1 : 1) * cent(i.valor), 0);
    const cats = new Map(), lojas = new Map();
    for (const i of itens) {
      if (i.tipo === 'estorno') continue;
      cats.set(i.categoria, (cats.get(i.categoria) || 0) + cent(i.valor));
      const k = require('./monitor.cjs').chaveLoja(i.descricao) || i.descricao;
      const l = lojas.get(k) || { nome: i.descricao, c: 0, vezes: 0 };
      l.c += cent(i.valor); l.vezes++; lojas.set(k, l);
    }
    const futura = ordem([ano, mes]) > ordem(aberta);
    lista2.push({
      id: `${ano}-${doisDigitos(mes)}`, mes: `${MESES[mes - 1]}/${ano}`, inicio, fechamento, vencimento,
      totalC, pagoC: 0, futura, itens,
      categorias: [...cats].sort((a, b) => b[1] - a[1]).map(([categoria, c]) => ({ categoria, total: real(c), percentual: totalC > 0 ? divHalfUp(c * 100, totalC) : 0 })),
      lojas: [...lojas.values()].sort((a, b) => b.c - a.c).slice(0, 8).map(l => ({ nome: l.nome, total: real(l.c), vezes: l.vezes }))
    });
    [ano, mes] = mesSeguinte(ano, mes);
  }
  /* pagamentos quitam a fatura mais antiga em aberto primeiro (antecipação também conta) */
  const pagos = [];
  for (const p of pagamentos) {
    let resto = cent(p.amount);
    for (const f of lista2) {
      if (resto <= 0) break;
      const falta = f.totalC - f.pagoC;
      if (falta <= 0) continue;
      const usa = Math.min(falta, resto);
      f.pagoC += usa; resto -= usa;
    }
    pagos.push({ id: p.id, data: p.date, valor: p.amount, sobra: real(resto) });
  }
  const saida = lista2.map((f, i) => {
    const restanteC = Math.max(f.totalC - f.pagoC, 0);
    let status;
    if (f.futura) status = 'futura';
    else if (dia < f.fechamento) status = 'aberta';
    else if (restanteC === 0) status = 'paga';
    else if (dia <= f.vencimento) status = 'fechada';
    else status = 'atrasada';
    const anterior = lista2[i - 1];
    return {
      id: f.id, mes: f.mes, inicio: f.inicio, fechamento: f.fechamento, vencimento: f.vencimento, status,
      total: real(f.totalC), pago: real(f.pagoC), restante: real(restanteC),
      variacao: anterior && anterior.totalC > 0 ? divHalfUp((f.totalC - anterior.totalC) * 100, anterior.totalC) : null,
      diasParaFechar: status === 'aberta' ? diasEntre(dia, f.fechamento) : null, diasParaVencer: diasEntre(dia, f.vencimento),
      categorias: f.categorias, lojas: f.lojas, itens: f.itens
    };
  });
  const fechadas = saida.filter(f => f.status !== 'aberta' && f.status !== 'futura' && f.total > 0).slice(-6);
  const pesoCat = new Map();
  for (const f of saida.filter(f => f.status !== 'futura').slice(-3)) for (const c of f.categorias) pesoCat.set(c.categoria, (pesoCat.get(c.categoria) || 0) + cent(c.total));
  const totalPeso = [...pesoCat.values()].reduce((s, v) => s + v, 0);
  return {
    configurado: true, ...base, hoje: dia, faturas: saida, pagamentos: pagos,
    resumo: {
      media: fechadas.length ? real(divHalfUp(fechadas.reduce((s, f) => s + cent(f.total), 0), fechadas.length)) : null,
      atual: saida.find(f => f.status === 'aberta') || null,
      aPagar: saida.filter(f => f.status === 'fechada' || f.status === 'atrasada'),
      limiteUsado: cfg.limite ? divHalfUp(cent(base.cartao.divida) * 100, cent(cfg.limite)) : null,
      pesoUltimas3: [...pesoCat].sort((a, b) => b[1] - a[1]).map(([categoria, c]) => ({ categoria, total: real(c), percentual: totalPeso ? divHalfUp(c * 100, totalPeso) : 0 }))
    }
  };
}

/* faturas fechadas/atrasadas com saldo a pagar, de todos os cartões (alertas e resumo do dia) */
async function faturasAPagar() {
  const out = [];
  for (const c of await configs()) {
    if (!c.fechamento || !c.vencimento) continue;
    const r = await faturas(c.accountId);
    for (const f of r.resumo.aPagar) out.push({ cartao: c.nome, vencimento: f.vencimento, restante: f.restante, status: f.status });
  }
  return out;
}

/* pagar fatura = transferência da conta corrente para o cartão */
async function pagar({ cardId, fromAccountId, amount, date }) {
  const cfg = (await configs()).find(c => Number(c.accountId) === Number(cardId));
  if (!cfg) throw new ErroHttp(400, 'Cartão não encontrado.');
  if (date && !dataValida(date)) throw new ErroHttp(400, 'Data inválida.');
  if (date && date > maisDias(hoje(), 1)) throw new ErroHttp(400, 'A data não pode ser futura.');
  return D.transferir(Number(fromAccountId ?? cfg.pagaCom), Number(cardId), String(amount ?? ''), date || null, 'Pagamento de fatura');
}

module.exports = { configs, salvarConfigs, faturas, faturasAPagar, pagar };
