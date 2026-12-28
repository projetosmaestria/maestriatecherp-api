// "Faturar selecionados" das telas da Qive (Notas Fiscais e Conhecimentos de Transporte) no demo — tudo fictício.
// A empresa 3 é a que tem a Qive ativa (demo/dados/documentos_recebidos.js); os documentos vêm de demo/qive_simulado.js.
// Copia da empresa 1 o que falta para lançar na empresa 3: séries de terceiros (55 e 57) e as transações "Compra para
// revenda" e "Frete sobre compras".
// Sozinho: node demo/dados/qive_lancamento.js [--limpar]
const u = require('./util');

const EMPRESA = 3;
const TRANSACOES = [{ origem: 2, codigo: 932, modelo: '55' }, { origem: 12, codigo: 933, modelo: '57' }];

async function limpar() {
  await u.sql(`DELETE FROM ${u.T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO IN (?)`, [EMPRESA, TRANSACOES.map((t) => t.codigo)]);
  await u.sql(`DELETE FROM ${u.T('principal', 'series')} WHERE FILIAL = ? AND ORIGEM = 'T' AND NOME = 'QIVE'
    AND NOT EXISTS (SELECT 1 FROM ${u.T('principal', 'cad_nf')} n WHERE n.SERIE = series.CODIGO)`, [EMPRESA]);
}

async function copiar(tabela, onde, linha, semId) {
  const [modelo] = await u.sql(`SELECT * FROM ${u.T('principal', tabela)} WHERE ${onde} LIMIT 1`);
  if (!modelo) throw new Error(`Sem linha modelo em ${tabela} (${onde}). Rode o gerador completo antes (demo/recriar.sh).`);
  const n = { ...modelo, ...Object.fromEntries(Object.entries(linha).filter(([c]) => c in modelo)) };
  delete n[semId];
  return (await u.sql(`INSERT INTO ${u.T('principal', tabela)} SET ?`, [n])).insertId;
}

async function gerar(ctx) {
  await limpar();
  for (const t of TRANSACOES) {
    const [ja] = await u.sql(`SELECT CODIGO FROM ${u.T('principal', 'series')} WHERE FILIAL = ? AND ORIGEM = 'T' AND MODELO = ? LIMIT 1`, [EMPRESA, t.modelo]);
    const serie = ja ? ja.CODIGO : await copiar('series', "FILIAL = 1 AND ORIGEM = 'T' AND MODELO = '57'", { FILIAL: EMPRESA, NOME: 'QIVE', SERIE: '1', MODELO: t.modelo }, 'CODIGO');
    const outras = Object.fromEntries([2, 3, 4, 5, 6, 7, 8].map((i) => [`SERIE${i}`, 0]));
    await copiar('transacoes', `FILIAL = 1 AND CODIGO = ${t.origem}`, { FILIAL: EMPRESA, CODIGO: t.codigo, ATIVA: 'S', SERIE1: serie, ...outras }, 'ID');
  }
  if (ctx && ctx.contagem) ctx.contagem['Lançamento da Qive (transações da empresa 3)'] = TRANSACOES.length;
  return TRANSACOES.length;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    else console.log('Transações da empresa 3:', await gerar(null));
    await u.fechar();
  })().catch((e) => { console.error(e); process.exit(1); });
}
