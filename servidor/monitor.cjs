/* Radar (previsão, orçamentos, fixos, anomalias, metas, agenda), Insights do VR e o consultor.
   Equivale a RadarService, InsightsService e AdvisorService (a parte de cálculo e textos). */
const { cache, hoje, maisDias, maisMeses, inicioDoMes, diasNoMes, diaDaSemana, diasEntre, mesesEntre,
  cent, real, divDown, divHalfUp, divUp, brl, semAcento } = require('./base.cjs');
const D = require('./dados.cjs');

const ehGasto = t => t.operationType === 'EXPENSE';

/* chave estável de um estabelecimento (RadarService.merchantKey) */
function chaveLoja(descricao) {
  let n = semAcento(descricao || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const sem = n.replace(/^(transferencia (enviada|recebida)( pelo pix)?|pix qr code payment to|compra no debito( via nupay)?|pagamento de fatura|pix)\s*/, '').trim();
  if (sem) n = sem;
  return n.split(' ').slice(0, 6).join(' ');
}
/* mediana em centavos (par: média HALF_UP) */
function mediana(valores) {
  const s = [...valores].sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : divHalfUp(s[m - 1] + s[m], 2);
}

/* ======================= Radar ======================= */
async function radar() {
  const c = await cache.lerJson('radar');
  if (c) return c;
  const fresco = await radarFresco();
  try { await cache.gravarJson('radar', fresco, 30); } catch { }
  return fresco;
}

async function radarFresco() {
  const dia = hoje(), mes = inicioDoMes(dia);
  const todos = await D.livro(inicioDoMes(maisMeses(dia, -6)), dia);
  const contas = await D.contas();
  const assin = assinaturas(todos, dia);
  return {
    hoje: dia,
    previsao: previsao(todos, contas, dia, mes),
    orcamentos: await orcamentosDoMes(todos, dia, mes),
    assinaturas: assin,
    compromissos_mensais: real(assin.reduce((s, a) => s + cent(a.valor), 0)),
    fora_do_padrao: anomalias(todos, dia),
    maiores_gastos_30d: maioresGastos(todos, dia),
    metas: await metasComProgresso(dia),
    agenda: await agenda(assin, dia)
  };
}

function previsao(todos, contas, dia, mes) {
  let livre = 0;
  for (const a of contas) if (D.ehLivre(a) && a.amount != null) livre += cent(a.amount);
  const desde = maisDias(dia, -29);
  let ult30 = 0, entrada = 0, gasto = 0;
  for (const t of todos) {
    if (D.ehBeneficio(t.accountDescription)) continue;
    if (ehGasto(t) && t.date >= desde) ult30 += cent(t.amount);
    if (t.date < mes) continue;
    if (t.operationType === 'INCOME' && !D.ehEstorno(t)) entrada += cent(t.amount);
    else if (ehGasto(t)) gasto += cent(t.amount);
    else if (D.ehEstorno(t)) gasto -= cent(t.amount);
  }
  const mediaDe = inicioDoMes(maisMeses(mes, -3));
  let entrada3 = 0;
  for (const t of todos) {
    if (D.ehBeneficio(t.accountDescription)) continue;
    if (t.operationType === 'INCOME' && !D.ehEstorno(t) && t.date >= mediaDe && t.date < mes) entrada3 += cent(t.amount);
  }
  const rendaMedia = divHalfUp(entrada3, 3);
  const ritmo = divHalfUp(ult30, 30);
  const diasRestantes = diasNoMes(dia) - Number(dia.slice(8));
  const semEntrada = livre - ritmo * diasRestantes;
  const esperado = Math.max(rendaMedia - entrada, 0);
  const zera = ritmo > 0 && livre > 0 ? Math.floor(livre / ritmo) : null;
  return {
    saldo_livre: real(livre), ritmo_diario_30d: real(ritmo), gasto_30d: real(ult30), entrada_no_mes: real(entrada), gasto_no_mes: real(gasto),
    dias_restantes_no_mes: diasRestantes, renda_media_mensal_3m: real(rendaMedia),
    saldo_livre_previsto_fim_do_mes_sem_novas_entradas: real(semEntrada),
    saldo_livre_previsto_fim_do_mes_com_renda_media: real(semEntrada + esperado),
    dias_ate_zerar: zera, data_prevista_zerar: zera == null ? null : maisDias(dia, zera)
  };
}

/* orçamentos do mês (também usados pelos alertas) */
async function situacaoOrcamentos() {
  const dia = hoje(), mes = inicioDoMes(dia);
  return orcamentosDoMes(await D.livro(mes, dia), dia, mes);
}
async function orcamentosDoMes(todos, dia, mes) {
  const limites = await D.orcamentos();
  const gasto = new Map();
  for (const t of todos) if (ehGasto(t) && t.date >= mes) gasto.set(t.categoryDescription, (gasto.get(t.categoryDescription) || 0) + cent(t.amount));
  const dim = diasNoMes(dia), hojeN = Number(dia.slice(8));
  const out = Object.entries(limites).map(([categoria, lim]) => {
    const limite = cent(lim), g = gasto.get(categoria) || 0;
    const previsto = hojeN >= 3 ? divHalfUp(g * dim, hojeN) : g;
    const pct = divHalfUp(g * 100, limite);
    return {
      categoria, limite: real(limite), gasto: real(g), restante: real(limite - g), percentual: pct, previsto_no_mes: real(previsto),
      situacao: pct >= 100 ? 'estourado' : previsto > limite ? 'vai_estourar' : pct >= 80 ? 'atencao' : 'ok'
    };
  });
  return out.sort((a, b) => b.percentual - a.percentual);
}

function assinaturas(todos, dia) {
  const grupos = new Map();
  for (const t of todos) {
    if (!ehGasto(t)) continue;
    const k = chaveLoja(t.description);
    if (!k) continue;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(t);
  }
  const out = [];
  for (const lista of grupos.values()) {
    const meses = new Set(lista.map(t => t.date.slice(0, 7)));
    if (meses.size < 3) continue;
    const med = mediana(lista.map(t => cent(t.amount)));
    if (med <= 0) continue;
    const perto = lista.filter(t => Math.abs(cent(t.amount) - med) <= med * 0.20).length;
    if (perto * 100 < lista.length * 70) continue;
    if (lista.length > meses.size * 1.5) continue;
    let ultimo = lista[0];
    for (const t of lista) if (t.date > ultimo.date) ultimo = t;
    const proxima = maisMeses(ultimo.date, 1);
    out.push({
      nome: ultimo.description, categoria: ultimo.categoryDescription, valor: real(med), meses_com_cobranca: meses.size,
      ultima_cobranca: ultimo.date, proxima_prevista: proxima, atrasada: proxima < maisDias(dia, -5)
    });
  }
  return out.sort((a, b) => b.valor - a.valor).slice(0, 12);
}

function anomalias(todos, dia) {
  const recente = maisDias(dia, -29);
  const historico = new Map();
  for (const t of todos) if (ehGasto(t) && t.date < recente) {
    if (!historico.has(t.categoryDescription)) historico.set(t.categoryDescription, []);
    historico.get(t.categoryDescription).push(cent(t.amount));
  }
  const out = [], vistos = new Set();
  for (const t of todos) {
    if (!ehGasto(t) || t.date < recente) continue;
    const h = historico.get(t.categoryDescription) || [];
    const med = mediana(h), v = cent(t.amount);
    const alto = h.length >= 4 && v >= 10000 && v > med * 3;
    const chave = `${t.date}|${chaveLoja(t.description)}|${v}`;
    const dup = vistos.has(chave); vistos.add(chave);
    if (!alto && !dup) continue;
    out.push({
      tipo: dup ? 'possivel_duplicado' : 'valor_alto', data: t.date, descricao: t.description, categoria: t.categoryDescription, valor: real(v),
      motivo: dup ? 'mesmo valor e descrição no mesmo dia' : `bem acima do típico da categoria (mediana R$ ${real(med).toFixed(2)})`
    });
  }
  return out.sort((a, b) => b.data.localeCompare(a.data)).slice(0, 8);
}

function maioresGastos(todos, dia) {
  const desde = maisDias(dia, -29);
  const soma = new Map(), vezes = new Map(), rotulo = new Map();
  for (const t of todos) {
    if (!ehGasto(t) || t.date < desde) continue;
    const k = chaveLoja(t.description);
    soma.set(k, (soma.get(k) || 0) + cent(t.amount));
    vezes.set(k, (vezes.get(k) || 0) + 1);
    if (!rotulo.has(k)) rotulo.set(k, t.description);
  }
  return [...soma].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => ({ nome: rotulo.get(k), total: real(v), vezes: vezes.get(k) }));
}

async function metasComProgresso(dia) {
  return (await D.metas()).map(g => {
    const alvo = cent(g.target), guardado = cent(g.saved);
    const m = { id: String(g.id), nome: String(g.name), alvo: real(alvo), guardado: real(guardado), percentual: Math.min(100, divHalfUp(guardado * 100, alvo)) };
    if (g.deadline) {
      const meses = Math.max(1, mesesEntre(inicioDoMes(dia), inicioDoMes(g.deadline)));
      m.prazo = g.deadline;
      m.guardar_por_mes = real(divUp(Math.max(alvo - guardado, 0), meses));
    }
    return m;
  });
}

async function agenda(assin, dia) {
  const horizonte = maisDias(dia, 14);
  const out = [];
  const credito = maisMeses(inicioDoMes(dia), 1);
  if (credito <= horizonte) out.push({ data: credito, titulo: 'Crédito do VR', valor: await D.creditoVr() });
  for (const s of assin) if (s.proxima_prevista >= dia && s.proxima_prevista <= horizonte) out.push({ data: s.proxima_prevista, titulo: s.nome, valor: s.valor });
  for (const g of await D.metas()) if (g.deadline && g.deadline >= dia && g.deadline <= horizonte) out.push({ data: g.deadline, titulo: `Prazo da meta: ${g.name}`, valor: null });
  return out.sort((a, b) => a.data.localeCompare(b.data));
}

/* ======================= Insights (VR e dinheiro livre) ======================= */
/* dias de gasto do VR (seg–qui) entre de (inclusive) e ate (exclusivo) */
function diasDeGasto(de, ate) {
  let n = 0;
  for (let d = de; d < ate; d = maisDias(d, 1)) { const w = diaDaSemana(d); if (w >= 1 && w <= 4) n++; }
  return n;
}
const porDia = (c, dias) => dias <= 0 ? null : divDown(Math.max(c, 0), dias);

async function insights() {
  const dia = hoje(), inicio = inicioDoMes(dia), proximo = maisMeses(inicio, 1);
  let vr = 0, livre = 0;
  const idsVr = [];
  for (const a of await D.contas()) {
    const v = cent(a.amount);
    if (D.ehBeneficio(a.description)) { vr += v; idsVr.push(a.accountId); } else if (D.ehLivre(a)) livre += v;
  }
  const doMes = (await D.livro(inicio, dia)).filter(t => !D.foraDaListagem(t.accountDescription));
  let vrHoje = 0, vrMes = 0, entrada = 0, gasto = 0;
  const catMes = new Map();
  for (const t of doMes) {
    if (t.operationType === 'TRANSFER') continue;
    const est = D.ehEstorno(t);
    if (t.operationType === 'INCOME' && !est) entrada += cent(t.amount);
    else {
      const s = est ? -cent(t.amount) : cent(t.amount);
      gasto += s;
      const k = est ? D.ESTORNO : t.categoryDescription;
      catMes.set(k, (catMes.get(k) || 0) + s);
    }
  }
  for (const id of idsVr) for (const t of await D.livro(inicio, dia, id)) {
    if (t.operationType === 'TRANSFER') continue;
    const est = D.ehEstorno(t);
    if (t.operationType !== 'EXPENSE' && !est) continue;
    const s = est ? -cent(t.amount) : cent(t.amount);
    vrMes += s;
    if (t.date === dia) vrHoje += s;
  }
  const vrDias = diasDeGasto(dia, proximo);
  const diasCorridos = diasEntre(dia, proximo);
  const vrDiasDepois = diasDeGasto(maisDias(dia, 1), proximo);
  const diaDeGasto = diasDeGasto(dia, maisDias(dia, 1)) === 1;
  let vrDiario, restanteHoje = null;
  if (diaDeGasto) {
    const cota = porDia(vr + vrHoje, vrDias);
    restanteHoje = cota == null ? null : Math.max(cota - vrHoje, 0);
    vrDiario = restanteHoje;
  } else vrDiario = porDia(vr, vrDias);
  const vrProximos = porDia(vr - (restanteHoje ?? 0), vrDiasDepois);
  const livreDiario = porDia(livre, diasCorridos);

  const alertas = [];
  if (vr > 0 && vrDias === 0) alertas.push({ level: 'info', title: 'VR sem dias de gasto', text: `Não há seg–qui até o próximo crédito (${proximo}).` });
  if (diaDeGasto && vrDiario != null) {
    const inicioDoDia = porDia(vr + vrHoje, vrDias);
    if (inicioDoDia != null && vrHoje > inicioDoDia) alertas.push({ level: 'warn', title: 'Passou do limite do VR hoje',
      text: `Hoje você gastou R$ ${brl(real(vrHoje))} no VR; o sugerido era R$ ${brl(real(inicioDoDia))}. O limite dos próximos dias cai para ${vrProximos == null ? '—' : `R$ ${brl(real(vrProximos))} por dia`}.` });
  }
  if (vr < 5000 && vrDias > 0) alertas.push({ level: 'danger', title: 'VR quase acabando', text: `Restam R$ ${brl(real(vr))} para ${vrDias} dias de gasto até ${proximo}.` });
  if (livre < 10000) alertas.push({ level: 'warn', title: 'Dinheiro livre baixo', text: `Saldo fora do VR: R$ ${brl(real(livre))}${livreDiario != null ? ` (≈ R$ ${brl(real(livreDiario))} por dia até o dia 1).` : '.'}` });
  if (gasto > entrada && gasto > 0 && Number(dia.slice(8)) >= 7) alertas.push({ level: 'warn', title: 'Gasto acima da entrada no mês',
    text: `Entrou R$ ${brl(real(entrada))} e saiu R$ ${brl(real(gasto))} em ${Number(inicio.slice(5, 7))}/${inicio.slice(0, 4)}.` });
  const anterior = new Map();
  for (const t of (await D.livro(maisMeses(inicio, -3), maisDias(inicio, -1))).filter(t => !D.foraDaListagem(t.accountDescription)))
    if (t.operationType === 'EXPENSE') anterior.set(t.categoryDescription, (anterior.get(t.categoryDescription) || 0) + cent(t.amount));
  for (const [cat, v] of catMes) {
    const media = divHalfUp(anterior.get(cat) || 0, 3);
    if (v >= 10000 && v > media * 1.5 && cat !== D.ESTORNO) alertas.push({ level: 'warn', title: `Categoria acima do normal: ${cat}`,
      text: `R$ ${brl(real(v))} neste mês contra média de R$ ${brl(real(media))} nos 3 meses anteriores.` });
  }
  /* fatura do cartão vencendo e quanto do dinheiro livre ela já consome */
  try {
    for (const f of await require('./cartoes.cjs').faturasAPagar()) {
      const dias = diasEntre(dia, f.vencimento);
      if (dias > 10) continue;
      const falta = cent(f.restante) - livre;
      alertas.push({ level: f.status === 'atrasada' ? 'danger' : falta > 0 ? 'warn' : 'info',
        title: `${f.status === 'atrasada' ? 'Fatura atrasada' : 'Fatura vence'}: ${f.cartao}`,
        text: `R$ ${brl(f.restante)} ${f.status === 'atrasada' ? 'venceu' : 'vence'} em ${f.vencimento.slice(8)}/${f.vencimento.slice(5, 7)}${falta > 0 ? `; faltam R$ ${brl(real(falta))} no dinheiro livre` : '; o dinheiro livre cobre'}.` });
    }
  } catch { }
  for (const b of await situacaoOrcamentos()) {
    if (b.situacao === 'ok') continue;
    alertas.push({
      level: b.situacao === 'estourado' ? 'danger' : 'warn',
      title: (b.situacao === 'estourado' ? 'Orçamento estourado: ' : b.situacao === 'vai_estourar' ? 'Orçamento vai estourar: ' : 'Orçamento perto do limite: ') + b.categoria,
      text: `Gasto R$ ${brl(b.gasto)} de R$ ${brl(b.limite)} (${b.percentual}%); no ritmo atual fecha o mês em R$ ${brl(b.previsto_no_mes)}.`
    });
  }
  const r = v => v == null ? null : real(v);
  return {
    today: dia, nextBenefitDate: proximo, vrBalance: real(vr), vrSpendingDaysLeft: vrDias, vrDailySuggested: r(vrDiario), vrDailyNextDays: r(vrProximos),
    vrSpentToday: real(vrHoje), vrSpentThisMonth: real(vrMes), isSpendingDay: diaDeGasto, freeBalance: real(livre), freeDaysLeft: diasCorridos,
    freeDailySuggested: r(livreDiario), monthIncome: real(entrada), monthExpense: real(gasto), alerts: alertas
  };
}

const f2 = v => v == null ? 'n/a' : `R$ ${Number(v).toFixed(2)}`;
function descrever(d) {
  let s = `Hoje: ${d.today} (próximo crédito do VR em ${d.nextBenefitDate})\n`;
  s += `VR: saldo R$ ${d.vrBalance.toFixed(2)}; dias de gasto (seg–qui) restantes: ${d.vrSpendingDaysLeft}; gasto diário sugerido: ${f2(d.vrDailySuggested)}`
    + `; limite dos dias seguintes (depois de gastar o restante de hoje): ${f2(d.vrDailyNextDays)}; gasto hoje: R$ ${d.vrSpentToday.toFixed(2)}\n`;
  s += `Dinheiro livre (fora do VR): R$ ${d.freeBalance.toFixed(2)} por ${d.freeDaysLeft} dias; sugerido por dia: ${f2(d.freeDailySuggested)}\n`;
  s += `Mês atual: entrada R$ ${d.monthIncome.toFixed(2)}, gasto líquido R$ ${d.monthExpense.toFixed(2)}\n`;
  s += d.alerts.length ? d.alerts.map(a => `Alerta [${a.level}] ${a.title}: ${a.text}\n`).join('') : 'Alertas: nenhum.\n';
  return s;
}

/* ======================= consultor (AdvisorService) ======================= */
async function conselho() {
  const ia = require('./ia.cjs');
  if (!ia.configurada()) return null;
  const fatos = descrever(await insights());
  const c = await cache.lerJson('advice');
  if (c && c.fatos === fatos && Date.now() - c.em < 3 * 3600 * 1000) return c.texto;
  try {
    const texto = await ia.gerar(`Você é o consultor financeiro do app Flux, falando com o dono, em português do Brasil, tom direto e amigável.
O VR cai todo dia 1 e só é gasto de segunda a quinta. Com os dados abaixo, escreva no máximo 4 tópicos curtos
(começando com "•"): o gasto diário recomendado hoje, o principal risco do mês e 1 ou 2 ações práticas.
Não invente números: use apenas os dados.`, fatos);
    await cache.gravarJson('advice', { fatos, texto, em: Date.now() }, 4 * 3600);
    return texto;
  } catch { return null; }
}
async function resumoDoDia() {
  const d = await insights();
  let s = `Flux — resumo de hoje (${d.today})\n\n`;
  if (d.isSpendingDay && d.vrDailySuggested != null) {
    s += `Hoje no VR você pode gastar até R$ ${d.vrDailySuggested.toFixed(2)} (saldo R$ ${d.vrBalance.toFixed(2)}, ${d.vrSpendingDaysLeft} dias de gasto até o dia 1).\n`;
  } else {
    s += `Hoje não é dia de gasto do VR (seg–qui). Saldo R$ ${d.vrBalance.toFixed(2)}; ${d.vrSpendingDaysLeft} dias de gasto restantes`;
    if (d.vrDailySuggested != null) s += `, ≈ R$ ${d.vrDailySuggested.toFixed(2)} por dia`;
    s += '.\n';
  }
  s += `Dinheiro livre: R$ ${d.freeBalance.toFixed(2)} (próximo crédito do VR em ${d.nextBenefitDate}).\n`;
  for (const a of d.alerts) s += `\n${a.level === 'danger' ? '🚨 ' : '⚠️ '}${a.title}: ${a.text}`;
  const dica = await conselho();
  if (dica) s += `\n\n${dica}`;
  return s;
}

module.exports = { radar, situacaoOrcamentos, insights, descrever, conselho, resumoDoDia, diasDeGasto, chaveLoja };
