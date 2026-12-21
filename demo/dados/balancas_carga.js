// Integrações > Balanças (carga de produtos para balanças etiquetadoras): na empresa 1, uma Toledo MGV7 e uma Filizola
// ativas e uma Urano inativa, gravadas pela API (para o histórico ter inclusão e alteração reais); produtos ligados às
// balanças pela tabela 1 (por peso e por unidade), um produto inativo e um sem preço na tabela (ficam fora da carga);
// a MGV7 com a última gravação de uma estação fictícia ("Balança atualizada") e a Filizola ainda não gravada.
// Reexecutável: não faz nada quando a empresa 1 já tem balanças.
const u = require('./util');

async function gerar(ctx) {
  if (!(await u.existeTabela('principal', 'balancas'))) return;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('principal', 'balancas')} WHERE FILIAL = 1`);
  if (ja.qtd > 0) { ctx.contagem['Balanças (carga de produtos)'] = ja.qtd; return; }

  // Primeiro só a MGV7 e a Filizola; depois a Urano inativa e a pasta da Filizola corrigida (alteração no histórico)
  await u.api('PUT', '/empresa/1/integracao_balanca', {
    ativo: 'S',
    balancas: [
      { modelo: '6', caminho: 'C:\\Toledo\\MGV7\\Importar', ativa: 'S' },
      { modelo: '0', caminho: 'D:\\Filizola', ativa: 'S' },
    ],
  });
  const [mgv7] = await u.sql(`SELECT ID FROM ${u.T('principal', 'balancas')} WHERE FILIAL = 1 AND MODELO_BALANCA = '6'`);
  const [filizola] = await u.sql(`SELECT ID FROM ${u.T('principal', 'balancas')} WHERE FILIAL = 1 AND MODELO_BALANCA = '0'`);
  await u.api('PUT', '/empresa/1/integracao_balanca', {
    ativo: 'S',
    balancas: [
      { id: mgv7.ID, modelo: '6', caminho: 'C:\\Toledo\\MGV7\\Importar', ativa: 'S' },
      { id: filizola.ID, modelo: '0', caminho: 'D:\\Filizola\\Carga', ativa: 'S' },
      { modelo: '2', caminho: 'C:\\Urano', ativa: 'N' },
    ],
  });

  // Produtos ativos com preço na tabela 1 (os primeiros vão nas duas balanças)
  const comPreco = await u.sql(`SELECT p.CODIGO FROM ${u.T('publico', 'cad_prod')} p
     JOIN ${u.T('publico', 'prod_tabprecos')} t ON t.PRODUTO = p.CODIGO AND t.TABELA = 1 AND t.PRECO > 0
    WHERE IFNULL(p.ATIVO, 'S') <> 'N' GROUP BY p.CODIGO ORDER BY p.CODIGO LIMIT 8`);
  for (const [i, p] of comPreco.entries()) {
    await u.api('PUT', `/balanca_carga/produto/${p.CODIGO}`, { empresa_id: 1, tabela_preco_id: 1, balancas: i < 3 ? [mgv7.ID, filizola.ID] : [mgv7.ID] });
  }
  // Fora da carga: um produto inativo e um sem preço na tabela 1
  const [inativo] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'cad_prod')} WHERE ATIVO = 'N' ORDER BY CODIGO LIMIT 1`);
  if (inativo) await u.sql(`INSERT IGNORE INTO ${u.T('principal', 'integracao_balanca')} (FILIAL, PRODUTO_ID, BALANCA_ID, TABELA_PRECO_ID, INTEGRACAO_ATIVA) VALUES (1, ?, ?, 1, 'S')`, [inativo.CODIGO, mgv7.ID]);
  const [semPreco] = await u.sql(`SELECT p.CODIGO FROM ${u.T('publico', 'cad_prod')} p
     WHERE IFNULL(p.ATIVO, 'S') <> 'N' AND NOT EXISTS (SELECT 1 FROM ${u.T('publico', 'prod_tabprecos')} t WHERE t.PRODUTO = p.CODIGO AND t.TABELA = 1 AND t.PRECO > 0)
     ORDER BY p.CODIGO LIMIT 1`);
  if (semPreco) await u.api('PUT', `/balanca_carga/produto/${semPreco.CODIGO}`, { empresa_id: 1, tabela_preco_id: 1, balancas: [mgv7.ID] });

  // A estação da loja já gravou a carga da MGV7 (a Filizola fica "ainda não gravada")
  const carga = await u.api('GET', `/balanca_carga/${mgv7.ID}`);
  await u.api('POST', `/balanca_carga/${mgv7.ID}/gravada`, { versao: carga.versao, pasta: 'C:\\Toledo\\MGV7\\Importar', estacao: 'BALCAO-FRIOS' });

  ctx.contagem['Balanças (carga de produtos)'] = 3;
}

module.exports = { gerar };
