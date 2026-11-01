// Separação pendente (Vendas > Separação pendente): uma separação aberta, pela API, para cada pedido
// AI/AP da empresa com produtos, com parte das quantidades separadas.
// Precisa das colunas de movimento_pro_orca do script_separacao_caixa_parametros.sql (SITUACAO, CAIXA_ID...),
// que criar_bancos.sh acrescenta quando a base de origem não as tem.
// Sozinho: node demo/dados/separacao.js
const u = require('./util');

async function gerar(ctx) {
  const T = u.T;
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const pedidos = await u.sql(`SELECT o.CODIGO codigo FROM ${T('principal', 'cad_orca')} o
    WHERE o.SITUACAO IN ('AI', 'AP') AND EXISTS (SELECT 1 FROM ${T('principal', 'pro_orca')} p WHERE p.ORCAMENTO = o.CODIGO)
      AND NOT EXISTS (SELECT 1 FROM ${T('principal', 'movimento_pro_orca')} m WHERE m.ORCAMENTO_ID = o.CODIGO)
    ORDER BY o.CODIGO`);
  let feitas = 0;
  for (const { codigo } of pedidos) {
    const itens = await u.sql(`SELECT CODIGO codigo, SEQUENCIA sequencia, QUANTIDADE quantidade
      FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ? ORDER BY SEQUENCIA`, [codigo]);
    const corpo = {
      orcamento_id: codigo,
      contato_id: 'padrao',
      itens: itens.map((i, n) => ({
        pro_orca_id: i.codigo,
        sequencia_pro_orca: i.sequencia,
        // o primeiro produto todo separado; os demais pela metade
        qtde_separada: n === 0 ? Number(i.quantidade) : Math.floor(Number(i.quantidade) / 2),
      })),
    };
    if (await u.api('POST', '/movimento_pro_orca/separacao', corpo, { tolerar: true })) feitas++;
  }
  if (ctx && ctx.contagem) ctx.contagem['Separação pendente'] = feitas;
  return feitas;
}

module.exports = { gerar };

if (require.main === module) {
  gerar().then((qtd) => console.log(`Separação pendente: ${qtd} separação(ões) aberta(s)`)).then(() => u.fechar())
    .catch((e) => { console.error(e); process.exit(1); });
}
