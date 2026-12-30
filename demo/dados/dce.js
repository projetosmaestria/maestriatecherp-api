// DC-e (Declaração de Conteúdo eletrônica): empresa 1 com a DC-e marcada no SysNF, em homologação, e a nota de saída 99263
// com o endereço completo do destinatário, pronta para transmitir. A 99266 fica sem CEP (lista do que falta).
// O demo/sysnf_simulado.js não tem as rotas da DC-e: suba o SysNF de verdade na porta 3049 com SEFAZ_MODO=simulado.
// Sozinho: node demo/dados/dce.js [--limpar]
const u = require('./util');

const PRONTA = 99263;
const SEM_CEP = 99266;

const limpar = () => u.sql(`DELETE FROM ${u.T('principal', 'declaracao_conteudo_eletronica')} WHERE NOTA_FISCAL_ID IN (?)`, [[PRONTA, SEM_CEP]]);

async function gerar(ctx) {
  const T = u.T;
  await limpar();
  const [e] = await u.sql(`SELECT SYSNF_TIPOS t FROM ${T('principal', 'empresas')} WHERE FILIAL = 1`);
  const tipos = String((e && e.t) || '').split(',').filter(Boolean);
  if (!tipos.includes('dce')) await u.sql(`UPDATE ${T('principal', 'empresas')} SET SYSNF_TIPOS = ? WHERE FILIAL = 1`, [[...tipos, 'dce'].join(',')]);
  const [p] = await u.sql(`SELECT ID FROM ${T('principal', 'parametro_dce')} WHERE EMPRESA_ID = 1`);
  if (!p) await u.sql(`INSERT INTO ${T('principal', 'parametro_dce')} (EMPRESA_ID, AMBIENTE, UF_EMITENTE, ATIVO) VALUES (1, 'HOMOLOGACAO', 'PR', 'N')`);
  await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET ENDERECO_CLI_FOR = 'Rua das Palmeiras', NUMERO_CLI_FOR = '245', COMPLEMENTO_CLI_FOR = 'Casa 2', BAIRRO_CLI_FOR = 'Zona 7',
    CIDADE_CLI_FOR = 'Maringá', ESTADO_CLI_FOR = 'PR', CODIGO_IBGE_CLI_FOR = '4115200', CEP_CLI_FOR = IF(CODIGO = ?, '87030-000', '') WHERE CODIGO IN (?)`, [PRONTA, [PRONTA, SEM_CEP]]);
  if (ctx && ctx.contagem) ctx.contagem['DC-e (notas preparadas)'] = 2;
  else console.log('DC-e: empresa 1 habilitada e notas preparadas');
  return 1;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    try { await (process.argv.includes('--limpar') ? limpar() : gerar(null)); } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
