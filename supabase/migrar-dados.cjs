/* Copia os dados do Postgres do PC (container money-flow-postgres-1) para o Supabase.
   Apaga o que houver no Supabase e recarrega tudo, preservando os ids. Pode rodar de novo na virada.
   Uso: node supabase/migrar-dados.cjs            (lê a chave de %USERPROFILE%\.sena-nuvem\sena-apps.env) */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

for (const l of fs.readFileSync(path.join(process.env.USERPROFILE, '.sena-nuvem', 'sena-apps.env'), 'utf8').split(/\r?\n/)) {
  const m = l.match(/^(\w+)=(.*)$/); if (m) process.env[m[1]] = m[2];
}
const URL_ = process.env.SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_KEY;
const TABELAS = [  // ordem das chaves estrangeiras
  ['owner', 'owner_id'], ['account', 'account_id'], ['category', 'category_id'],
  ['recurring_payment', 'recurring_payment_id'], ['transactions', 'transactions_id'],
  ['app_setting', null], ['chat_message', 'id']
];

const exportar = tabela => {
  const sql = `select coalesce(json_agg(t), '[]') from public.${tabela} t`;
  const saida = execFileSync('docker', ['exec', 'money-flow-postgres-1', 'sh', '-c',
    `psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "${sql}"`], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });
  return JSON.parse(saida);
};
async function supa(caminho, opcoes = {}) {
  const r = await fetch(`${URL_}/rest/v1/${caminho}`, { ...opcoes, headers: { apikey: KEY, 'content-type': 'application/json', ...(opcoes.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`${caminho}: ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}

(async () => {
  const dados = Object.fromEntries(TABELAS.map(([t]) => [t, exportar(t)]));
  /* cartões e investimentos são configurados pelo site novo (nuvem): a versão da nuvem prevalece */
  const daNuvem = await supa('app_setting?owner_id=eq.1&setting_key=in.(cards,investments)&select=*');
  for (const linha of daNuvem) {
    const i = dados.app_setting.findIndex(x => x.owner_id === 1 && x.setting_key === linha.setting_key);
    if (i >= 0) dados.app_setting[i] = linha; else dados.app_setting.push(linha);
  }
  /* limpa na ordem inversa (filhos antes dos pais) */
  for (const [t, pk] of [...TABELAS].reverse()) {
    await supa(`${t}?${pk || 'owner_id'}=gte.0`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
  }
  for (const [t] of TABELAS) {
    const linhas = dados[t];
    for (let i = 0; i < linhas.length; i += 500) {
      await supa(t, { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify(linhas.slice(i, i + 500)) });
    }
    const volta = await supa(`${t}?select=count`, { headers: { prefer: 'count=exact' } });
    console.log(`${t}: ${linhas.length} no PC, ${volta?.[0]?.count ?? '?'} no Supabase`);
  }
  /* os ids vieram do PC: os contadores do Supabase continuam do maior id (senão o próximo lançamento colide) */
  const seq = await supa('rpc/flux_ajustar_sequencias', { method: 'POST', body: '{}' });
  console.log('contadores de id ajustados:', JSON.stringify(seq));
  /* conferência dos saldos: soma das contas igual nos dois lados */
  const somaPc = dados.account.reduce((s, a) => s + Math.round(Number(a.balance) * 100), 0);
  const nuvem = await supa('account?select=balance');
  const somaNuvem = nuvem.reduce((s, a) => s + Math.round(Number(a.balance) * 100), 0);
  console.log(`saldos: PC ${somaPc / 100} | Supabase ${somaNuvem / 100} -> ${somaPc === somaNuvem ? 'iguais' : 'DIFERENTES'}`);
})().catch(e => { console.error(e.message); process.exit(1); });
