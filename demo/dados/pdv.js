// SAX PDV (frente de caixa do SAX Separação): estações e NFC-e do demo, para os prints da wiki e da novidade e para a
// NFC-e em contingência offline (etapa 7b) funcionar no demo. Tudo FICTÍCIO:
// - transação 52 "Venda a consumidor no PDV" da empresa 1, que calcula os tributos, com uma regra de CFOP (5.102) e
//   regras de ICMS (CST 00, 19,5 %) e PIS/COFINS (CST 01) que só valem para ela (aplicação por transação específica),
//   para não mudar o cálculo das outras telas;
// - estações CAIXA-TESTE-01 (NFC-e, série 2, com a venda offline) e CAIXA-TESTE-04 (não fiscal, série 3), no caixa 1;
// - empresa 1 emitindo NFC-e pelo SysNF simulado (demo/sysnf_simulado.js, porta 3049, subido por demo/subir.sh) e com a
//   venda offline ligada;
// - Nextop (monitoramento do caixa) ativa na empresa 1, com o servidor na própria máquina (127.0.0.1:8090: sem o
//   servidor da Nextop, a estação só registra que não conseguiu enviar), as estações nos caixas 1 e 4 da Nextop e a
//   espécie Nextop dos tipos de recebimento de dinheiro (1) e cartão (3).
// Por SQL (configuração fiscal sem endpoint de inclusão no SAX Web). Reexecutável: apaga e recria só o que grava.
//
// Uso: node demo/dados/pdv.js            (recria)
//      node demo/dados/pdv.js --limpar   (só apaga as regras e a transação)
const u = require('./util');

const PREFIXO_REGRA = 'Demo PDV:';
const EMPRESA = 1;
const TRANSACAO = 52;
const SYSNF_URL = `http://127.0.0.1:${process.env.PORTA_SYSNF || 3049}`;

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
  const dados = tabela === 'regras_icms' ? { DATA_REGRA: '2026-11-01 00:00:00', ...linha } : linha;
  const r = await u.sql(`INSERT INTO ${u.T('publico', tabela)} SET ?`, [dados]);
  return r.insertId;
}

/** Estação do PDV (cria ou acerta pelo nome do computador). */
async function estacao(nome, campos) {
  const T = u.T('principal', 'pdv_estacao');
  const [ja] = await u.sql(`SELECT ID FROM ${T} WHERE NOME = ?`, [nome]);
  if (ja) await u.sql(`UPDATE ${T} SET ? WHERE ID = ?`, [campos, ja.ID]);
  else await u.sql(`INSERT INTO ${T} SET ?`, [{ NOME: nome, FILIAL: EMPRESA, ATIVA: 'S', CADASTRO: new Date(), ALTERADO_POR: 1, ...campos }]);
}

async function gerar(ctx = { avisos: [], contagem: {} }) {
  await limpar();
  const ids = {};

  // CFOP de venda de mercadoria (a regra 1 do demo está inativa e não se aplica a produtos)
  ids.cfop = await copiar('publico', 'regras_cfop', 'CODIGO = 1', {
    DESCRICAO: `${PREFIXO_REGRA} venda a consumidor`, ENT_SAI: 'S', DOMINIO: '*', CFOP: '102', APLIC_PROD: 'G', ATIVO: 'S',
  }, 'CODIGO');

  // Transação de venda a consumidor que calcula os tributos (cópia da "Venda a consumidor (NFC-e)", código 4)
  const semCfop = Object.fromEntries([2, 3, 4, 5, 6, 7, 8].map((i) => [`CFOP0${i}`, 0]));
  await copiar('principal', 'transacoes', `FILIAL = ${EMPRESA} AND CODIGO = 4`, {
    FILIAL: EMPRESA, CODIGO: TRANSACAO, NOME: 'Venda a consumidor no PDV (NFC-e)', TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C',
    TRIBUT: 'S', ATIVA: 'S', CFOP01: ids.cfop, ...semCfop,
  }, 'ID');

  // ICMS: 19,5 % dentro do PR (empresa do regime normal), só na transação 52
  ids.icms = await regra('regras_icms', {
    DESCRICAO: `${PREFIXO_REGRA} ICMS 19,5 % venda no PR`, TIPO_TRANS: 'V', UF_EMIT: 'PR', REGIME_EMIT: 'N', FILIAL: EMPRESA,
    APLIC_PROD: 'G', APLIC_LOCAL: 'G', APLIC_TRANS: 'E', APLIC_ATIVIDADE: 'G', TRAT_TRIBUT: '00', ALIQ_ICMS: 19.5, INCID_ICMS: 100,
  });
  await u.inserir('publico', 'itens_regra_icms', [{ REGRA: ids.icms, TIPO: 'T', COD_ITEM: TRANSACAO, FILIAL: 0 }]);
  await u.inserir('publico', 'itens_regra_icms_uf', [{ REGRA: ids.icms, COD_ITEM: 1, UF_DEST: 'PR' }]);

  // PIS/COFINS cumulativos na venda (CST 01), só na transação 52
  ids.cofins = await regra('regras_cofins', {
    DESCRICAO: `${PREFIXO_REGRA} PIS/COFINS venda`, TIPO_TRANS: 'V', ORIGEM: '*', ATIV_EMIT: '*', DESTINO: '*', PESSOA_DEST: '*',
    CONSUM_FINAL: '*', ATIV_DEST: '*', SUFR_DEST: '*', REGIME_TRIBUT: '*', REGIME_EMIT: '*', APLIC_PROD: 'G',
    APLIC_SERV: 'N', APLIC_CFOP: 'G', APLIC_TRANS: 'E', FRETE_BASE: 'N', RETER_VALOR: 'N',
    CST_PIS: '01', CST_COFINS: '01', ALIQ_PIS: 1.65, ALIQ_COFINS: 7.6, INCIDENCIA_PIS: 1, INCIDENCIA_COFINS: 1,
  });
  await u.inserir('publico', 'itens_regra_cofins', [{ PROD_SERV: 'T', COD_ITEM: TRANSACAO, REGRA: ids.cofins, FILIAL: 0 }]);
  await u.inserir('publico', 'itens_regra_cofins_uf', [{ REGRA_COFINS_ID: ids.cofins, ITEM: 1, UF: '*' }]);

  // NFC-e pelo SysNF simulado e venda offline ligada na empresa 1
  await u.sql(`UPDATE ${u.T('principal', 'empresas')} SET SYSNF_URL = ?, SYSNF_TIPOS = 'nfce', SYSNF_TOKEN_EMITENTE = 'emitente-demo',
    PDV_VENDA_OFFLINE = 'S' WHERE FILIAL = ?`, [SYSNF_URL, EMPRESA]);

  // Estações: NFC-e com a venda offline (contingência) e não fiscal, as duas no caixa 1
  await estacao('CAIXA-TESTE-01', { DESCRICAO: 'Caixa 01', DOCUMENTO: 'NFCE', SERIE_NFCE: 2, SERIE_NAO_FISCAL: null, TRANSACAO, CAIXA: 1, VENDA_OFFLINE: 'S', NEXTOP_CAIXA: 1 });
  await estacao('CAIXA-TESTE-04', { DESCRICAO: 'Caixa 04', DOCUMENTO: 'NAO_FISCAL', SERIE_NFCE: null, SERIE_NAO_FISCAL: 3, TRANSACAO, CAIXA: 1, VENDA_OFFLINE: 'S', NEXTOP_CAIXA: 4 });

  // Nextop ativa na empresa 1 (as tabelas são do desktop; bases sem elas ficam sem a integração)
  if (await u.existeTabela('principal', 'integracao_nextop')) {
    const T = u.T('principal', 'integracao_nextop');
    const [ja] = await u.sql(`SELECT ID FROM ${T} WHERE EMPRESA_ID = ?`, [EMPRESA]);
    // A separação de pedidos com leitor também vai à Nextop, no caixa 9 (Integrações > Nextop)
    const linha = { EMPRESA_ID: EMPRESA, ATIVO: 'S', SERVIDOR: '127.0.0.1', PORTA: 8090, INTEGRAR_PEDIDO: 'S', CAIXA_PEDIDO_ID: 9 };
    if (ja) await u.sql(`UPDATE ${T} SET ? WHERE ID = ?`, [linha, ja.ID]);
    else await u.sql(`INSERT INTO ${T} SET ?`, [linha]);
    await u.sql(`UPDATE ${u.T('financeiro', 'tip_rece')} SET ESPECIE_PAGAMENTO_NEXTOP = CASE TRIM(TIPO_RECEBIMENTO)
      WHEN '01' THEN '1' WHEN '03' THEN '3' WHEN '04' THEN '3' ELSE '99' END`);
    // Na Loja de integrações e no menu Integrações
    if (await u.existeTabela('principal', 'integracao_empresa')) {
      await u.sql(`INSERT IGNORE INTO ${u.T('principal', 'integracao_empresa')} (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO, USUARIO_ATIVACAO_ID)
        VALUES (?, 'nextop', 'S', NOW(), 1)`, [EMPRESA]);
    }
  } else {
    ctx.avisos.push('SAX PDV: o banco demo não tem as tabelas da Nextop (integracao_nextop); a integração fica desligada.');
  }

  ctx.contagem['SAX PDV (estações e regras)'] = 5;
  return ids;
}

module.exports = { gerar, limpar, EMPRESA, TRANSACAO, PREFIXO_REGRA };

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
