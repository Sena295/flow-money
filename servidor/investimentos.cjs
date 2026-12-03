/* Investimentos: saldo, aportes, rendimento, há quantos dias está aplicado e quanto rende se não mexer.
   A taxa vem dos juros que a conta já pagou (quando há pelo menos 5 pagamentos nos últimos 60 dias);
   senão, do % do CDI configurado (padrão 100% do CDI). Valores brutos (antes de IR, se houver). */
const { ErroHttp, hoje, maisDias, diasEntre, cent, real } = require('./base.cjs');
const D = require('./dados.cjs');

async function configs() { const l = await D.lerConfig('investments'); return Array.isArray(l) ? l : []; }
async function salvarConfigs(lista) {
  if (!Array.isArray(lista)) throw new ErroHttp(400, 'Lista inválida.');
  const contas = await D.contas();
  const cards = (await D.lerConfig('cards')) || [];
  const limpo = lista.map(i => {
    const id = Number(i.accountId);
    if (!contas.some(a => a.accountId === id)) throw new ErroHttp(400, 'Conta não encontrada.');
    if (cards.some(c => Number(c.accountId) === id)) throw new ErroHttp(400, 'Essa conta está marcada como cartão de crédito.');
    const pct = i.pctCdi == null || i.pctCdi === '' ? null : Number(i.pctCdi);
    if (pct != null && !(pct > 0 && pct <= 300)) throw new ErroHttp(400, '% do CDI inválido.');
    return { accountId: id, pctCdi: pct };
  });
  await D.gravarConfig('investments', limpo);
  return limpo;
}

const PRAZOS = [['1 mês', 21], ['3 meses', 63], ['6 meses', 126], ['1 ano', 252]];
const ehEntrada = t => t.operationType === 'TRANSFER' && /^(Aplica[çc][ãa]o recebida|Transfer[êe]ncia recebida)/i.test(t.description);

async function resumo() {
  const dia = hoje();
  const lista = await configs();
  const contas = await D.contas();
  let cdi = null;
  try { cdi = await require('./mercado.cjs').cdiAnual(); } catch { }
  const itens = [];
  for (const cfg of lista) {
    const conta = contas.find(a => a.accountId === Number(cfg.accountId));
    if (!conta) continue;
    const movs = await D.livro('2000-01-01', dia, conta.accountId);
    const aportes = movs.filter(ehEntrada), resgates = movs.filter(t => t.operationType === 'TRANSFER' && !ehEntrada(t));
    const juros = movs.filter(t => t.operationType === 'INCOME');
    const desde = movs.length ? movs[0].date : null;
    const saldoC = cent(conta.amount);
    /* taxa diária (por dia útil) */
    let r = null, fonte;
    const recentes = juros.filter(t => t.date >= maisDias(dia, -60));
    if (recentes.length >= 5) {
      const soma = recentes.reduce((s, t) => s + cent(t.amount), 0);
      const medio = saldoC - soma / 2;
      if (medio > 0) { r = Math.pow(1 + soma / medio, 1 / recentes.length) - 1; fonte = `juros recebidos (${recentes.length} pagamentos)`; }
    }
    if (r == null && cdi != null) {
      const pct = cfg.pctCdi ?? 100;
      r = Math.pow(1 + (cdi / 100) * (pct / 100), 1 / 252) - 1;
      fonte = `${pct}% do CDI${cfg.pctCdi == null ? ' (padrão)' : ''}`;
    }
    const anual = r == null ? null : Math.pow(1 + r, 252) - 1;
    itens.push({
      accountId: conta.accountId, nome: conta.description, saldo: conta.amount, desde, dias: desde ? diasEntre(desde, dia) : 0,
      aportes: real(aportes.reduce((s, t) => s + cent(t.amount), 0)), resgates: real(resgates.reduce((s, t) => s + cent(t.amount), 0)),
      rendimento: real(juros.reduce((s, t) => s + cent(t.amount), 0)), pagamentosDeJuros: juros.length,
      ultimoJuro: juros.length ? { data: juros[juros.length - 1].date, valor: juros[juros.length - 1].amount } : null,
      taxa: anual == null ? null : { anualPct: Math.round(anual * 10000) / 100, mensalPct: Math.round((Math.pow(1 + r, 21) - 1) * 10000) / 100,
        pctCdi: cdi ? Math.round(anual * 100 / (cdi / 100) * 100) / 100 : null, porDiaUtil: real(saldoC * r), fonte },
      projecoes: r == null ? [] : PRAZOS.map(([rotulo, n]) => { const v = saldoC * Math.pow(1 + r, n); return { rotulo, diasUteis: n, valor: real(v), ganho: real(v - saldoC) }; }),
      pctCdi: cfg.pctCdi ?? null,
      historico: [...aportes.map(t => ({ data: t.date, tipo: 'aporte', valor: t.amount })), ...resgates.map(t => ({ data: t.date, tipo: 'resgate', valor: t.amount })),
        ...juros.map(t => ({ data: t.date, tipo: 'juros', valor: t.amount }))].sort((a, b) => b.data.localeCompare(a.data))
    });
  }
  const soma = f => real(itens.reduce((s, i) => s + cent(f(i)), 0));
  return {
    hoje: dia, cdiAnualPct: cdi, itens, configs: lista,
    total: { saldo: soma(i => i.saldo), rendimento: soma(i => i.rendimento),
      em1Mes: soma(i => i.projecoes.find(p => p.diasUteis === 21)?.ganho || 0), em1Ano: soma(i => i.projecoes.find(p => p.diasUteis === 252)?.ganho || 0) }
  };
}

module.exports = { configs, salvarConfigs, resumo };
