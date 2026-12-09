// Compra com impostos (etapa 0 do faturamento, 05/12/2026): transação de compra que calcula tributos na empresa 1 (PR)
// e regras fiscais FICTÍCIAS para as tintas compradas da Tintas Aurora (SP, regime normal), para a tela de nota de
// entrada mostrar o quadro "Impostos" nos prints da wiki e da novidade: ICMS interestadual de 12 %, IPI de 5 % e
// PIS/COFINS com crédito (CST 50). As regras valem só para a transação de compra (TIPO 'C'), a empresa 1 e os produtos
// 25 e 41 (itens específicos), para não mudar o cálculo das outras telas. Por SQL (tabelas de configuração fiscal sem
// endpoint de inclusão no SAX Web). Reexecutável: apaga e recria só o que esta etapa grava.
//
// Uso: node demo/dados/compra_tributada.js            (recria)
//      node demo/dados/compra_tributada.js --limpar   (só apaga)
const u = require('./util');

const PREFIXO_REGRA = 'Demo compra:';
const EMPRESA = 1;
const TRANSACAO = 50;
const PRODUTOS = [25, 41]; // esmalte sintético e tinta acrílica (Tintas Aurora)

async function idsRegras(tabela) {
  const l = await u.sql(`SELECT CODIGO id FROM ${u.T('publico', tabela)} WHERE DESCRICAO LIKE ?`, [`${PREFIXO_REGRA}%`]);
  return l.map((x) => x.id);
}

async function limpar() {
  const T = u.T;
  await u.sql(`DELETE FROM ${T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [EMPRESA, TRANSACAO]);
  const icms = await idsRegras('regras_icms');
  if (icms.length) {
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_icms')} WHERE REGRA IN (?)`, [icms]);
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_icms_uf')} WHERE REGRA IN (?)`, [icms]);
    await u.sql(`DELETE FROM ${T('publico', 'regras_icms')} WHERE CODIGO IN (?)`, [icms]);
  }
  const ipi = await idsRegras('regras_ipi_ii');
  if (ipi.length) {
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_ipi_ii')} WHERE REGRA IN (?)`, [ipi]);
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_ipi_ii_uf')} WHERE REGRA_IPI_II_ID IN (?)`, [ipi]);
    await u.sql(`DELETE FROM ${T('publico', 'regras_ipi_ii')} WHERE CODIGO IN (?)`, [ipi]);
  }
  const cofins = await idsRegras('regras_cofins');
  if (cofins.length) {
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_cofins')} WHERE REGRA IN (?)`, [cofins]);
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_cofins_uf')} WHERE REGRA_COFINS_ID IN (?)`, [cofins]);
    await u.sql(`DELETE FROM ${T('publico', 'regras_cofins')} WHERE CODIGO IN (?)`, [cofins]);
  }
  const cfop = await idsRegras('regras_cfop');
  if (cfop.length) await u.sql(`DELETE FROM ${T('publico', 'regras_cfop')} WHERE CODIGO IN (?)`, [cfop]);
}

/** Copia uma linha modelo trocando os campos informados (só as colunas que a tabela tem), sem a coluna `semId`. */
async function copiar(banco, tabela, onde, linha, semId) {
  const [modelo] = await u.sql(`SELECT * FROM ${u.T(banco, tabela)} WHERE ${onde} LIMIT 1`);
  if (!modelo) throw new Error(`Sem linha modelo em ${banco}.${tabela} (${onde}). Rode o gerador completo antes (demo/recriar.sh).`);
  const n = { ...modelo, ...Object.fromEntries(Object.entries(linha).filter(([c]) => c in modelo)) };
  if (semId) delete n[semId];
  const r = await u.sql(`INSERT INTO ${u.T(banco, tabela)} SET ?`, [n]);
  return r.insertId;
}

async function regra(tabela, linha) {
  const dados = ['regras_icms', 'regras_ipi_ii'].includes(tabela) ? { DATA_REGRA: '2026-11-01 00:00:00', ...linha } : linha;
  const r = await u.sql(`INSERT INTO ${u.T('publico', tabela)} SET ?`, [dados]);
  return r.insertId;
}

async function gerar(ctx = { avisos: [], contagem: {} }) {
  await limpar();
  const ids = {};

  // Regra de CFOP de compra para comercialização que vale para produtos (a do demo, código 5, não se aplica a produtos)
  ids.cfop = await copiar('publico', 'regras_cfop', 'CODIGO = 5', {
    DESCRICAO: `${PREFIXO_REGRA} compra para comercialização`, ENT_SAI: 'E', DOMINIO: '*', CFOP: '102', APLIC_PROD: 'G', ATIVO: 'S',
  }, 'CODIGO');

  // Transação de compra que calcula os tributos (cópia da "Compra para revenda", código 2)
  const semCfop = Object.fromEntries([2, 3, 4, 5, 6, 7, 8].map((i) => [`CFOP0${i}`, 0]));
  await copiar('principal', 'transacoes', `FILIAL = ${EMPRESA} AND CODIGO = 2`, {
    FILIAL: EMPRESA, CODIGO: TRANSACAO, NOME: 'Compra para revenda com impostos', TIPO: 'C', ENT_SAI: 'E', CLI_FOR: 'F',
    TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', ATIVA: 'S', CFOP01: ids.cfop, ...semCfop,
  }, 'ID');

  // ICMS: 12 % na compra interestadual de SP para o PR (emitente do regime normal)
  ids.icms = await regra('regras_icms', {
    DESCRICAO: `${PREFIXO_REGRA} ICMS 12 % tintas de SP`, TIPO_TRANS: 'C', UF_EMIT: 'SP', REGIME_EMIT: 'N', FILIAL: EMPRESA,
    APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', APLIC_LOCAL: 'G', APLIC_TRANS: 'G', APLIC_ATIVIDADE: 'G',
    TRAT_TRIBUT: '00', ALIQ_ICMS: 12, INCID_ICMS: 100,
  });
  await u.inserir('publico', 'itens_regra_icms', PRODUTOS.map((p) => ({ REGRA: ids.icms, TIPO: 'P', COD_ITEM: p, FILIAL: 0 })));
  await u.inserir('publico', 'itens_regra_icms_uf', [{ REGRA: ids.icms, COD_ITEM: 1, UF_DEST: 'PR' }]);

  // IPI: 5 % na entrada (CST 00, entrada com crédito)
  ids.ipi = await regra('regras_ipi_ii', {
    DESCRICAO: `${PREFIXO_REGRA} IPI 5 % tintas`, ENT_SAI: 'E', DOMINIO: '*', TIPO_TRANS: 'C', REGIME_EMIT: '*', FILIAL: EMPRESA,
    APLIC_LOCAL: 'G', APLIC_TRANS: 'G', APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', CST_IPI: '00', TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 5,
    FRETE_BASE: 'N', SUBTRAI_DESCONTO_BASE_IPI: 'N', ENQ_LEGAL: '999',
  });
  await u.inserir('publico', 'itens_regra_ipi_ii', PRODUTOS.map((p) => ({ REGRA: ids.ipi, TIPO: 'P', COD_ITEM: p, FILIAL: 0 })));
  await u.inserir('publico', 'itens_regra_ipi_ii_uf', [{ REGRA_IPI_II_ID: ids.ipi, ITEM: 1, UF: '*' }]);

  // PIS/COFINS: crédito na compra (CST 50), 1,65 % e 7,6 % com o ICMS fora da base
  ids.cofins = await regra('regras_cofins', {
    DESCRICAO: `${PREFIXO_REGRA} PIS/COFINS crédito tintas`, TIPO_TRANS: 'C', ORIGEM: '*', ATIV_EMIT: '*', DESTINO: '*', PESSOA_DEST: '*',
    CONSUM_FINAL: '*', ATIV_DEST: '*', SUFR_DEST: '*', REGIME_TRIBUT: '*', REGIME_EMIT: '*', APLIC_PROD: 'E', SUBAPLIC_PROD: 'P',
    APLIC_SERV: 'N', APLIC_CFOP: 'G', APLIC_TRANS: 'G', FRETE_BASE: 'N', RETER_VALOR: 'N',
    CST_PIS: '50', CST_COFINS: '50', ALIQ_PIS: 1.65, ALIQ_COFINS: 7.6, INCIDENCIA_PIS: 1, INCIDENCIA_COFINS: 1,
  });
  await u.inserir('publico', 'itens_regra_cofins', PRODUTOS.map((p) => ({ PROD_SERV: 'P', COD_ITEM: p, REGRA: ids.cofins, FILIAL: 0 })));
  await u.inserir('publico', 'itens_regra_cofins_uf', [{ REGRA_COFINS_ID: ids.cofins, ITEM: 1, UF: '*' }]);

  ctx.contagem['compra com impostos (regras)'] = 4;
  return ids;
}

module.exports = { gerar, limpar, EMPRESA, TRANSACAO, PRODUTOS, PREFIXO_REGRA };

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
