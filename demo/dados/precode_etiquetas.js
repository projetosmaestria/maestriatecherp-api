// Etiquetas de expedição da Precode: empresa 1 ligada ao simulador (demo/precode_simulado.js, porta 3154 — nada sai da
// máquina) e cinco notas de saída com pedido da Precode:
//   - 99237 e 99236 com a etiqueta em PDF (transportadora 19); 99235 com a térmica (transportadora 20);
//   - 99230 que a Precode recusa (ainda não liberada); 99215 sem transportadora.
// As etiquetas não são buscadas aqui. Sozinho: node demo/dados/precode_etiquetas.js [--limpar]
const u = require('./util');

const NOTAS = [[99237, 19, '770000101'], [99236, 19, '770000102'], [99235, 20, '770000103'], [99230, 19, '990000104'], [99215, 0, '770000105']];
const CODIGOS = NOTAS.map(([, , id]) => id);

async function limpar() {
  const orca = u.T('principal', 'cad_orca');
  await u.sql(`DELETE FROM ${u.T('principal', 'pedido_precode_etiqueta')} WHERE PEDIDO_ID IN (SELECT CODIGO FROM ${orca} WHERE ID_INTERNA IN (?))`, [CODIGOS]);
  await u.sql(`UPDATE ${orca} SET PRECODE = 'N', ID_INTERNA = '' WHERE ID_INTERNA IN (?)`, [CODIGOS]);
  await u.sql(`UPDATE ${u.T('principal', 'empresas')} SET INTEGRACAO_PRECODE = 'INATIVO', RECUPERAR_ETIQUETA_PRECODE = 'N', URL_PRECODE = NULL, TOKEN_INTEGRACAO_PRECODE = NULL WHERE FILIAL = 1`);
}

async function gerar(ctx) {
  await u.sql(`UPDATE ${u.T('principal', 'empresas')} SET INTEGRACAO_PRECODE = 'ATIVO', INTEGRAR_TIPO_ESTOQUE_PRECODE = 'S', RECUPERAR_ETIQUETA_PRECODE = 'S', URL_PRECODE = 'http://127.0.0.1:3154', TOKEN_INTEGRACAO_PRECODE = 'token-demo' WHERE FILIAL = 1`);
  await u.sql(`UPDATE ${u.T('publico', 'cad_forn')} SET IMPRESSAO_ETIQUETA_PRECODE = IF(CODIGO = 19, 'PADRAO', 'TERMICA') WHERE CODIGO IN (19, 20)`);
  for (const nome of ['Centro Curitiba', 'Centro São Paulo']) await u.sql(`INSERT INTO ${u.T('publico', 'centro_distribuicao')} (DESCRICAO, DATA_CADASTRO) SELECT ?, NOW() FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM ${u.T('publico', 'centro_distribuicao')} WHERE DESCRICAO = ?)`, [nome, nome]);
  await u.sql(`INSERT IGNORE INTO ${u.T('principal', 'empresas_setores_precode')} (EMPRESA_ID, SETOR_ID, PADRAO) SELECT 1, MIN(CODIGO), 'S' FROM ${u.T('principal', 'setores')} WHERE FILIAL = 1 HAVING MIN(CODIGO) NOT IN (SELECT SETOR_ID FROM ${u.T('principal', 'empresas_setores_precode')} WHERE EMPRESA_ID = 1)`);
  for (const [nota, transportadora, id] of NOTAS) {
    await u.sql(`UPDATE ${u.T('principal', 'cad_nf')} SET TRANSPORTADORA = ? WHERE CODIGO = ?`, [transportadora, nota]);
    await u.sql(`UPDATE ${u.T('principal', 'cad_orca')} o JOIN ${u.T('principal', 'cad_nf')} nf ON nf.PEDIDO = o.CODIGO SET o.PRECODE = 'S', o.ID_INTERNA = ? WHERE nf.CODIGO = ? AND nf.PEDIDO > 0`, [id, nota]);
  }
  if (ctx && ctx.contagem) ctx.contagem['Etiquetas da Precode (notas preparadas)'] = NOTAS.length;
  else console.log('Precode: empresa 1 ligada ao simulador e notas preparadas');
  return 1;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Precode: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
