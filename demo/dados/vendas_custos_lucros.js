// Vendas > Relatórios gerenciais > Vendas, custos e lucros (prints da wiki e testes de tela): as notas de venda do demo
// nascem sem preço de tabela nos itens, e sem ele o relatório não mostra o lucro esperado nem o que deixou de ganhar no
// desconto. Grava em mvto_produtos.PRECO_TABELA o preço unitário do item acrescido de 0%, 5%, 10% ou 15% (pelo código do
// item, sempre o mesmo resultado): vendas no preço de tabela e vendas com desconto negociado. Tudo fictício.
// Reexecutável: só preenche os itens de venda ainda sem preço de tabela.
// Rodar sozinho: node demo/dados/vendas_custos_lucros.js
const u = require('./util');

async function limpar() {
  // Nada a desfazer: o preço de tabela faz parte dos itens de venda gerados pelas outras etapas
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  const r = await u.sql(`UPDATE ${T('principal', 'mvto_produtos')} mp
      JOIN ${T('principal', 'cad_nf')} nf ON nf.CODIGO = mp.CHAVE_MVTO
      JOIN ${T('principal', 'transacoes')} t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'V' AND t.ENT_SAI = 'S'
       SET mp.PRECO_TABELA = ROUND(mp.VALOR_UNITARIO * (1 + MOD(mp.CODIGO, 4) * 0.05), 2)
     WHERE mp.TIPO = 'F' AND IFNULL(mp.PRECO_TABELA, 0) = 0 AND mp.VALOR_UNITARIO > 0`);
  const alterados = (r && (r.affectedRows ?? (r[0] && r[0].affectedRows))) || 0;
  ctx.contagem.vendas_custos_lucros = `${alterados} itens de venda com preço de tabela`;
  return ctx.contagem.vendas_custos_lucros;
}

if (require.main === module) {
  (async () => {
    const ctx = { contagem: {}, avisos: [] };
    console.log(`Vendas, custos e lucros: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
