/* Entrada da API do Flux na Vercel: todas as rotas /api/* chegam aqui (veja vercel.json).
   Os dados ficam no Supabase; os segredos, nas variáveis de ambiente do projeto na Vercel. */
const { atender } = require('../servidor/rotas.cjs');
module.exports = (req, res) => atender(req, res);
