// Clientes > Alterações dinâmicas: vendedores variados (inclusive sem vendedor), redes com clientes de vendedores
// diferentes, tabelas de preço ativas e inativas, o parâmetro ALTERACAO_DINAMICA_VENDEDOR ligado e uma colaboradora
// (Juliana, 4) com a tela e "Alterar" mas sem "Alterar vendedor" (001.14) nem "Ver clientes de outros vendedores"
// (001.18), para os prints de bloqueio. Reexecutável: node demo/dados/clientes_alteracao.js
const u = require('./util');

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  // Tabelas de preço: mais uma ativa e uma inativa (as inativas não podem ser atribuídas)
  await u.sql(`INSERT IGNORE INTO ${T('publico', 'tab_precos')} (CODIGO, DESCRICAO, DATA_CADASTRO, PADRAO, ATIVO) VALUES
    (4, 'Regional Norte do Paraná', '2026-03-02', 'N', 'S'), (5, 'Feirão de 2025 (encerrada)', '2025-06-10', 'N', 'N')`);

  // Vendedores: troca pelo cadastro (com histórico de vendedor e auditoria reais)
  const clientes = await u.sql(`SELECT CODIGO, REDE_GRUPO, VENDEDOR FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO`);
  const trocas = new Map();
  const daRede = (rede) => clientes.filter((c) => Number(c.REDE_GRUPO) === rede);
  const redes = [...new Set(clientes.map((c) => Number(c.REDE_GRUPO)).filter(Boolean))]
    .map((r) => [r, daRede(r).length]).sort((a, b) => b[1] - a[1]).map(([r]) => r);
  // As duas redes com mais clientes ficam com três vendedores diferentes cada
  if (redes[0]) { const l = daRede(redes[0]); trocas.set(l[0].CODIGO, 7); if (l[1]) trocas.set(l[1].CODIGO, 2); if (l[2]) trocas.set(l[2].CODIGO, 1); }
  if (redes[1]) { const l = daRede(redes[1]); trocas.set(l[0].CODIGO, 3); if (l[1]) trocas.set(l[1].CODIGO, 2); }
  // Sem rede: alguns sem vendedor, outros com Rafael (3), Patrícia (7) e Juliana (4)
  const semRede = clientes.filter((c) => !Number(c.REDE_GRUPO));
  [0, 0, 0, 3, 3, 7, 7, 7, 4, 4].forEach((v, i) => { if (semRede[i * 2 + 1]) trocas.set(semRede[i * 2 + 1].CODIGO, v); });
  let alterados = 0;
  for (const [codigo, vendedor] of trocas) {
    const atual = clientes.find((c) => c.CODIGO === codigo);
    if (Number(atual.VENDEDOR) === vendedor) continue;
    await u.api('PUT', `/cliente/${codigo}`, { vendedor_id: vendedor });
    alterados++;
  }

  // Tabela padrão também em COD_TABELA, como o desktop grava
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} c JOIN ${T('publico', 'tabprecos_cliente')} tc ON tc.CLIENTE = c.CODIGO AND tc.PADRAO = 'S'
    SET c.COD_TABELA = tc.COD_TABELA WHERE c.COD_TABELA = 0`);

  // Parâmetro "Trocar o vendedor de toda a rede/grupo" ligado (pergunta pelos clientes da mesma rede)
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET ALTERACAO_DINAMICA_VENDEDOR = 'S'`);

  // Juliana (4): tela 1012 e Alterar clientes, sem 001.14 e sem 001.18 (só a própria carteira)
  for (const p of ['1012.01', '001.01', '001.03']) {
    await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (4, ?)`, [p]);
  }
  ctx.contagem.alteracao_dinamica = alterados;
  return alterados;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`Alterações dinâmicas de clientes: ${qtd} cliente(s) com vendedor trocado; tabelas, parâmetro e permissões ajustados.`);
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
