// Compras > Cadastros > Setores de estoque e Cadastros > Classificações fiscais: os setores vêm de dados/base.js
// (marcações do desktop, outra empresa, dropship, inativo e dois sem uso); aqui entram, nas classificações sem
// produtos do capítulo 32 (tintas e vernizes), uma vencida, uma sem descrição e uma usada por uma regra de IPI de
// entrada de importação (Mais ações > Regras fiscais que a usam). Reexecutável.
const u = require('./util');

async function gerar(ctx) {
  const T = u.T;
  const livres = await u.sql(`SELECT c.CODIGO, c.NCM FROM ${T('publico', 'class_fiscal')} c
    WHERE c.NCM LIKE '3208%' AND NOT EXISTS (SELECT 1 FROM ${T('publico', 'cad_prod')} p WHERE p.CLASS_FISCAL = c.CODIGO)
    ORDER BY c.NCM LIMIT 3`);
  if (livres.length < 3) {
    ctx.avisos.push('Classificações fiscais: o demo não tem três NCMs do capítulo 3208 sem produtos (copie o catálogo class_fiscal).');
    return;
  }
  const [vencida, semDescricao, comRegra] = livres;
  await u.sql(`UPDATE ${T('publico', 'class_fiscal')} SET DATA_INICIO = '2020-01-01', DATA_FIM = '2024-12-31', NUMERO_ATO = '123', ANO_ATO = '2024' WHERE CODIGO = ?`, [vencida.CODIGO]);
  await u.sql(`UPDATE ${T('publico', 'class_fiscal')} SET DESCRICAO = '' WHERE CODIGO = ?`, [semDescricao.CODIGO]);
  const [regra] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'regras_ipi_ii')} WHERE CLASS_FISCAL = ?`, [comRegra.CODIGO]);
  if (!regra) {
    await u.sql(`INSERT INTO ${T('publico', 'regras_ipi_ii')} (DESCRICAO, ENT_SAI, DOMINIO, TIPO_TRANS, CLASS_FISCAL) VALUES (?, 'E', 'I', 'C', ?)`,
      [`IPI importação tintas ${comRegra.NCM}`, comRegra.CODIGO]);
  }
  if (ctx.contagem) ctx.contagem['classificações fiscais de exemplo'] = 3;
}

module.exports = { gerar };
if (require.main === module) gerar({ avisos: [], contagem: {} }).then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
