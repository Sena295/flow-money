/* Rotinas agendadas (antes: @Scheduled no Java). Disparadas pelo pg_cron do Supabase, que chama /api/cron/<nome>.
   resumo      08:00 todo dia          aviso diário no Telegram
   semana      domingo 19:00           estudo da semana pela IA
   mes         dia 1, 09:00            fechamento do mês e plano do novo mês
   alertas     de hora em hora 9h-21h  cada alerta novo, uma vez por dia */
const { cache, hoje, rpc } = require('./base.cjs');
const D = require('./dados.cjs');
const M = require('./monitor.cjs');
const ia = require('./ia.cjs');
const tg = require('./telegram.cjs');

const ROTINAS = {
  async resumo() {
    const chat = await D.chatDoDono();
    if (chat == null) return { enviado: false, motivo: 'Telegram não vinculado' };
    await tg.enviar(chat, await M.resumoDoDia());
    return { enviado: true };
  },
  async semana() {
    const chat = await D.chatDoDono();
    if (chat == null || !ia.configurada()) return { enviado: false };
    const r = await require('./assistente.cjs').perguntar('Faça o estudo semanal das minhas finanças: como foi a semana e o mês até agora, '
      + 'comparação com os meses anteriores, categorias que mais pesaram, padrões e riscos, quanto posso gastar por dia '
      + 'até o próximo crédito do VR e até o fim do mês seguinte, e 3 ações práticas para a próxima semana. '
      + 'Seja objetivo (máximo 15 linhas).');
    await tg.enviar(chat, `Estudo da semana\n\n${r}`);
    return { enviado: true };
  },
  async mes() {
    const chat = await D.chatDoDono();
    if (chat == null || !ia.configurada()) return { enviado: false };
    const r = await require('./assistente.cjs').perguntar('Faça o fechamento do mês que acabou: entradas, gastos líquidos, sobra, comparação com o mês anterior '
      + 'e com a média dos últimos 6 meses, categorias que mais pesaram, orçamentos que estouraram, metas e gastos fixos. '
      + 'Depois dê o plano do novo mês: quanto posso gastar por dia no VR e no dinheiro livre. Máximo de 18 linhas.');
    await tg.enviar(chat, `Fechamento do mês\n\n${r}`);
    return { enviado: true };
  },
  async alertas() {
    const chat = await D.chatDoDono();
    await rpc('flux_limpar_kv').catch(() => null);
    if (chat == null) return { enviados: 0 };
    const chave = `alertas:${hoje()}`;
    const enviados = new Set((await cache.lerJson(chave)) || []);
    let n = 0;
    for (const a of (await M.insights()).alerts) {
      if (a.level === 'info' || enviados.has(a.title)) continue;
      enviados.add(a.title);
      await tg.enviar(chat, `${a.level === 'danger' ? '🚨 ' : '⚠️ '}${a.title}\n${a.text}`);
      n++;
    }
    await cache.gravarJson(chave, [...enviados], 2 * 86400);
    return { enviados: n };
  }
};

module.exports = { ROTINAS };
