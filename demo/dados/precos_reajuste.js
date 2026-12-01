// Compras / Estoque > Custos e preços > Reajuste de preços (services/precos/reajuste.js). Usa os casos do Desbloqueio
// (precos_desbloqueio.js: Varejo como base da Regional, margens no produto 3, indexado 5, caixa no 8, lucro no 9) e acrescenta:
// - a caixa do produto 8 com o código da unidade CX (filtro "Unidade" da tela pelo código);
// - uma margem adicional do produto 3 também no Atacado (mostra que trocar as margens na Varejo não apaga as das outras tabelas);
// - promoções marcadas com validade em produtos da Varejo (filtro "Somente em promoção" e ajustes de promoção);
// - nível A em alguns produtos da Varejo (filtro "Nível");
// - grupo "Tintas e vernizes" com preço coerente com o custo e o LBV (Varejo 30 a 36%, Atacado 20%, Regional = Varejo + 5%),
//   usado nos prints do post;
// - permissões para os prints e testes: Rafael (3) só com 055.01 (prévia, sem efetivar nem ver custos) e
//   Juliana (4) com 055.01 e 009.22 (efetiva preços, custos com cadeado).
// Reexecutável: node demo/dados/precos_reajuste.js
const u = require('./util');

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  const [cx] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_unid')} WHERE TRIM(SIGLA) = 'CX' LIMIT 1`);
  if (cx) await u.sql(`UPDATE ${T('publico', 'unid_prod')} SET CODUNID = ? WHERE PRODUTO = 8 AND TRIM(SIGLA) = 'CX' AND CODUNID IS NULL`, [cx.CODIGO]);
  const [atacado] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'tab_precos')} WHERE DESCRICAO = 'Atacado / construtoras'`);
  const [varejo] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'tab_precos')} WHERE DESCRICAO = 'Varejo'`);
  if (atacado) {
    const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'margem_prod')} WHERE PRODUTO = 3 AND TABELA = ?`, [atacado.CODIGO]);
    if (!Number(ja.qtd)) await u.sql(`INSERT INTO ${T('publico', 'margem_prod')} (MARGEM, PRODUTO, TABELA, PROMOCAO, PERCENTUAL) VALUES (3, 3, ?, 'N', 0)`, [atacado.CODIGO]);
  }
  if (varejo) {
    await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} SET PROMOCAO = ROUND(PRECO * 0.9, 2), PROMOCIONAL_MARCADO = 'S', VALID_PROM = DATE_ADD(CURDATE(), INTERVAL 20 DAY)
      WHERE TABELA = ? AND PRODUTO IN (2, 6, 21) AND PROMOCAO = 0`, [varejo.CODIGO]);
    await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} SET NIVEL = 'A' WHERE TABELA = ? AND PRODUTO IN (2, 3, 6, 8, 21) AND (NIVEL IS NULL OR NIVEL = '')`, [varejo.CODIGO]);
  }
  for (const [vendedor, opcoes] of [[3, ['055.01']], [4, ['055.01', '009.22']]]) {
    for (const o of opcoes) {
      const [tem] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = ? AND OPCOES = ?`, [vendedor, o]);
      if (!Number(tem.qtd)) await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (?, ?)`, [vendedor, o]);
    }
  }
  const [tintas] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_pgru')} WHERE TRIM(NOME) = 'Tintas e vernizes'`);
  const [regional] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'tab_precos')} WHERE DESCRICAO = 'Regional Norte do Paraná'`);
  if (tintas && varejo && atacado) {
    const lbv = '(30 + (p.CODIGO % 4) * 2)';
    await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} pt JOIN ${T('publico', 'cad_prod')} p ON p.CODIGO = pt.PRODUTO
      SET pt.LBV = ${lbv}, pt.LBC = ROUND(${lbv} / (100 - ${lbv}) * 100, 7), pt.PRECO = ROUND(p.CUSTO_MEDIO / (100 - ${lbv}) * 100, 2), pt.AJUSTE_PELO_CUSTO_MEDIO = 'TABELA_PRECO'
      WHERE pt.TABELA = ? AND p.GRUPO = ? AND p.CUSTO_MEDIO > 0`, [varejo.CODIGO, tintas.CODIGO]);
    await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} pt JOIN ${T('publico', 'cad_prod')} p ON p.CODIGO = pt.PRODUTO
      SET pt.LBV = 20, pt.LBC = 25, pt.PRECO = ROUND(p.CUSTO_MEDIO / 80 * 100, 2) WHERE pt.TABELA = ? AND p.GRUPO = ? AND p.CUSTO_MEDIO > 0`, [atacado.CODIGO, tintas.CODIGO]);
    if (regional) {
      await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} d JOIN ${T('publico', 'prod_tabprecos')} o ON o.PRODUTO = d.PRODUTO AND o.TABELA = ?
        JOIN ${T('publico', 'cad_prod')} p ON p.CODIGO = d.PRODUTO SET d.PRECO = ROUND(o.PRECO * 1.05, 2), d.LBV = o.LBV, d.LBC = o.LBC
        WHERE d.TABELA = ? AND p.GRUPO = ?`, [varejo.CODIGO, regional.CODIGO, tintas.CODIGO]);
    }
    await u.sql(`UPDATE ${T('publico', 'descmax_prod')} dp JOIN ${T('publico', 'cad_prod')} p ON p.CODIGO = dp.PRODUTO JOIN ${T('publico', 'prod_tabprecos')} pt ON pt.PRODUTO = dp.PRODUTO AND pt.TABELA = dp.TABELA
      SET dp.PERC = 5, dp.VALOR = ROUND(pt.PRECO * 0.05, 5) WHERE dp.TABELA = ? AND dp.UNIDADE = 1 AND p.GRUPO = ? AND dp.PERC = 0`, [varejo.CODIGO, tintas.CODIGO]);
  }
  // e a Varejo liberada a eles (a tela só oferece as tabelas liberadas ao usuário)
  if (varejo) {
    for (const vendedor of [3, 4]) {
      const [lib] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'tabprecos_vendedor')} WHERE VENDEDOR = ? AND COD_TABELA = ?`, [vendedor, varejo.CODIGO]);
      if (!Number(lib.qtd)) await u.sql(`INSERT INTO ${T('publico', 'tabprecos_vendedor')} (VENDEDOR, COD_TABELA, PADRAO) VALUES (?, ?, 'S')`, [vendedor, varejo.CODIGO]);
    }
  }
  const [qtd] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'prod_tabprecos')} WHERE PROMOCIONAL_MARCADO = 'S' AND PROMOCAO > 0`);
  ctx.contagem['Reajuste de preços (promoções marcadas)'] = qtd.qtd;
  return qtd.qtd;
}

if (require.main === module) {
  (async () => {
    const qtd = await gerar();
    console.log(`Reajuste de preços: ${qtd} preço(s) com promoção marcada.`);
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
