// Preço de venda do item no orçamento (etapa 2 do lançamento de orçamento, 20/11/2026 — services/precos/venda.js):
//   - clientes com desconto (Heitor, 10: 5% e 4% no cimento pelo desconto do produto para o cliente), com acréscimo e
//     fator (Sabrina, 11: + 2% e × 1,10) e com desconto pequeno (Hidráulica Gota Certa, 12: 3%);
//   - formas de pagamento da base: À vista (3% de desconto, máximo 10%), 30/60/90 (+ 2,5%) e Cartão em 3x (+ 1,5%, máximo 5%);
//   - promoção da argamassa AC-I (produto 2) com preço mínimo da promoção R$ 16,80; areia (6) em promoção sem mínimo;
//   - produto indexado: cal hidratada (5) × índice 5,40 da base; tintas (41 a 48) com desconto máximo do produto de 5%;
//   - liberação pelo supervisor ligada (DESCONTO_ACIMA_MAX_SUPERVISOR = 'S');
//   - Marcos (5) lança e altera orçamentos (017.03, 017.05, 017.06) sem 017.14, 017.36 e 017.61: o unitário fica
//     bloqueado, a tabela do item mostra o aviso e o desconto acima do máximo pede a liberação do supervisor.
// Dados fictícios gravados direto no banco (o demo fica fora da regra do serviço de preços). Reexecutável.
const u = require('./util');

async function gerar(ctx) {
  const T = u.T;
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET PERC_DESC = 5, PERC_ACRESC = 0, VAL_FATOR = 0 WHERE CODIGO = 10`);
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET PERC_DESC = 0, PERC_ACRESC = 2, VAL_FATOR = 1.10 WHERE CODIGO = 11`);
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET PERC_DESC = 3, PERC_ACRESC = 0, VAL_FATOR = 0 WHERE CODIGO = 12`);
  const [temDesc] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'desc_prod')} WHERE CLIENTE = 10 AND PRODUTO = 1`);
  if (!temDesc.qtd) await u.inserir('publico', 'desc_prod', [{ CLIENTE: 10, PRODUTO: 1, DESCONTO: 4 }]);

  // precos-somente-leitura: o gerador do demo grava dados fictícios direto (api/CLAUDE.md, "Custos e preços")
  await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} SET PRECO_MINIMO_PROMOCAO = 16.80 WHERE PRODUTO = 2 AND TABELA = 1`); // precos-somente-leitura

  await u.sql(`UPDATE ${T('principal', 'parametros')} SET DESCONTO_ACIMA_MAX_SUPERVISOR = 'S'`);
  for (const p of ['017.03', '017.05', '017.06']) {
    const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 5 AND OPCOES = ?`, [p]);
    if (!ja.qtd) await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (5, ?)`, [p]);
  }
  ctx.contagem['Preço de venda (orçamento)'] = 3;
}

module.exports = { gerar };
