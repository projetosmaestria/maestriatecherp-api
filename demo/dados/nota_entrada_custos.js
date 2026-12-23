// Nota de entrada que atualiza os custos (22/12/2026): transação FICTÍCIA de compra da empresa 1 que recalcula o custo
// médio (CUSTO 'E', média ponderada), pergunta antes de atualizar e usa a série de terceiros NT (chave da NF-e e número
// da nota do fornecedor). Copiada da transação 50 (compra_tributada.js: rode depois dela). Reexecutável.
//
// Uso: node demo/dados/nota_entrada_custos.js            (recria)
//      node demo/dados/nota_entrada_custos.js --limpar   (só apaga; falha se já houver nota com ela)
const u = require('./util');

const EMPRESA = 1;
const TRANSACAO = 71;
const MODELO = 50;
const SERIE_TERCEIROS = 33;

const limpar = () => u.sql(`DELETE FROM ${u.T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [EMPRESA, TRANSACAO]);

async function gerar(ctx = { contagem: {} }) {
  await limpar();
  const [modelo] = await u.sql(`SELECT * FROM ${u.T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [EMPRESA, MODELO]);
  if (!modelo) throw new Error('Transação 50 não encontrada: rode antes demo/dados/compra_tributada.js.');
  const t = {
    ...modelo, CODIGO: TRANSACAO, NOME: 'Compra para revenda (atualiza custos)', CUSTO: 'E', ATUAL_CUSTO: 'M', ALT_ULT_CUSTO: 'S', BLOQ_PROD: 'N',
    PERGUNTAR_ATUALIZAR_CUSTO_MEDIO: 'S', SERIE1: SERIE_TERCEIROS, SERIE2: 0, SETOR: 2,
  };
  delete t.ID;
  await u.sql(`INSERT INTO ${u.T('principal', 'transacoes')} SET ?`, [t]);
  ctx.contagem['nota de entrada que atualiza custos (transação)'] = 1;
  return { transacao: TRANSACAO };
}

module.exports = { gerar, limpar, EMPRESA, TRANSACAO, SERIE_TERCEIROS };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    else console.log(JSON.stringify(await gerar(), null, 1));
    await u.fechar();
  })().catch(async (e) => {
    console.error('FALHOU: ' + (e.stack || e.message));
    await u.fechar();
    process.exit(1);
  });
}
