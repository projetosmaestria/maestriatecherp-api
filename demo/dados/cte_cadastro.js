// Cadastro de CT-e (Consulta CT-e > Novo): transações que geram CT-e nas empresas 1 (Regime Normal) e 2 (Simples Nacional),
// série 57 da empresa 1, CFOP de transporte, serviços de frete, regras de ICMS, PIS/COFINS e IBS/CBS do CT-e.
// A empresa 1 gera financeiro; na 2 há uma transação com e outra sem financeiro. Rode depois de cte_emissao.js.
// Reexecutável: tudo é achado pela descrição ou pelo código.
const u = require('./util');

const CFOPS = [['352', 'Prestação de serviço de transporte a estabelecimento industrial'], ['353', 'Prestação de serviço de transporte a estabelecimento comercial'],
  ['932', 'Prestação de serviço de transporte iniciada em UF diversa da do emitente']];
const SERVICOS = ['Frete peso', 'Frete valor', 'Pedágio', 'Taxa de coleta e entrega'];
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

async function achar(banco, tabela, coluna, valor, chave = 'CODIGO', extra = '') {
  const [l] = await u.sql(`SELECT ${chave} c FROM ${u.T(banco, tabela)} WHERE ${coluna} = ? ${extra} LIMIT 1`, [valor]);
  return l ? l.c : 0;
}
/** Cria pela primeira vez; devolve o código. */
async function garantir(banco, tabela, coluna, dados, chave, extra) {
  return (await achar(banco, tabela, coluna, dados[coluna], chave, extra)) || u.inserir(banco, tabela, [dados]);
}
/** INSERT copiando uma linha existente, com ajustes. */
async function copiar(tabela, onde, ajustes, fora = []) {
  const T = u.T('principal', tabela);
  const colunas = (await u.sql(`SHOW COLUMNS FROM ${T}`)).filter((c) => !/auto_increment/.test(c.Extra) && !(c.Field in ajustes) && !fora.includes(c.Field)).map((c) => '`' + c.Field + '`');
  const campos = Object.keys(ajustes);
  const r = await u.sql(`INSERT INTO ${T} (${campos.map((c) => '`' + c + '`').join(',')}, ${colunas.join(',')}) SELECT ${campos.map(() => '?').join(',')}, ${colunas.join(',')} FROM ${T} WHERE ${onde} LIMIT 1`, campos.map((c) => ajustes[c]));
  return r.insertId;
}

async function regra(tabela, dados, chave, ufs) {
  const ja = await achar('principal', tabela, 'DESCRICAO', dados.DESCRICAO, 'ID');
  if (ja) return ja;
  const id = await u.inserir('principal', tabela, [dados]);
  for (const [filha, lista] of ufs) await u.inserir('principal', filha, lista.map((UF) => ({ [chave]: id, UF })));
  return id;
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'cad_cte')) || !(await u.existeTabela('principal', 'regra_icms_cte'))) {
    ctx.avisos.push('Cadastro de CT-e: tabelas do CT-e ausentes.');
    return;
  }
  const cfops = [];
  for (const [CFOP, DESCRICAO] of CFOPS) cfops.push(await garantir('publico', 'regras_cfop', 'DESCRICAO', { CFOP, DESCRICAO, APLICACAO: DESCRICAO, DOMINIO: CFOP === '932' ? 'I' : '*', ENT_SAI: 'S', ATIVO: 'S', APLIC_PROD: 'N', APLIC_SERV: 'G' }));
  for (const APLICACAO of SERVICOS) await garantir('publico', 'cad_serv', 'APLICACAO', { APLICACAO, DATA_CADASTRO: u.dia(-90), ATIVO: 'S' });

  // Empresa 1: série 57 própria e o RNTRC (a 2 já tem, de cte_emissao.js)
  const serie2 = await achar('principal', 'series', 'MOD_SINTEGRA', '57', 'CODIGO', 'AND FILIAL = 2');
  const serie1 = (await achar('principal', 'series', 'MOD_SINTEGRA', '57', 'CODIGO', 'AND FILIAL = 1'))
    || await copiar('series', `CODIGO = ${Number(serie2)}`, { FILIAL: 1, ULT_NF: 1200, NOME: 'CTE' });
  const [param] = await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'param_cte')} WHERE FILIAL = 1`);
  if (!param.q) await u.inserir('principal', 'param_cte', [{ FILIAL: 1, RNTRC: '40215873', TIPO_DACTE: 1, VERSAO_CTE: '4.0' }]);

  for (const [FILIAL, CODIGO, NOME, financeiro, serie] of [[1, 57, 'Prestação de serviço de transporte', 'S', serie1], [2, 57, 'Prestação de serviço de transporte', 'S', serie2],
    [2, 58, 'Transporte sem cobrança (cortesia)', 'N', serie2]]) {
    const [ja] = await u.sql(`SELECT ID FROM ${T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [FILIAL, CODIGO]);
    const ajustes = {
      NOME, NATUREZA: 'Prestação de serviço de transporte', TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', GERA_FINANCEIRO: financeiro, GERAR_CTE: 'S', ATIVA: 'S', PRODUTOS: 'N', SERVICOS: 'S',
      SERIE1: serie, SERIE2: 0, SERIE3: 0, SERIE4: 0, SERIE5: 0, CFOP01: cfops[0], CFOP02: cfops[1], CFOP03: cfops[2], CFOP04: 0, CFOP05: 0, CFOP06: 0, CFOP07: 0, CFOP08: 0,
    };
    if (ja) await u.sql(`UPDATE ${T('principal', 'transacoes')} SET ? WHERE ID = ?`, [ajustes, ja.ID]);
    else await copiar('transacoes', 'FILIAL = 1 AND CODIGO = 1', { FILIAL, CODIGO, ...ajustes }, ['ID']);
  }

  const outras = UFS.filter((x) => x !== 'PR');
  await regra('regra_icms_cte', { DESCRICAO: 'Transporte dentro do Paraná', ALIQUOTA_ICMS: 12, INCIDENCIA_ICMS: 100, REDUCAO_BASE_ICMS: 0, EMPRESA_ID: 1, CST: '00', DESTINATARIO_CONTRIBUINTE: 'INDIFERENTE', DATA_CADASTRO: `${u.dia(-60)} 10:00:00` },
    'REGRA_ICMS_CTE_ID', [['regra_icms_cte_uf_origem', ['PR']], ['regra_icms_cte_uf_destino', ['PR']]]);
  await regra('regra_icms_cte', { DESCRICAO: 'Transporte interestadual com redução', ALIQUOTA_ICMS: 12, INCIDENCIA_ICMS: 100, REDUCAO_BASE_ICMS: 20, EMPRESA_ID: 1, CST: '20', DESTINATARIO_CONTRIBUINTE: 'INDIFERENTE', DATA_CADASTRO: `${u.dia(-60)} 10:05:00` },
    'REGRA_ICMS_CTE_ID', [['regra_icms_cte_uf_origem', ['PR']], ['regra_icms_cte_uf_destino', outras]]);
  await regra('regra_icms_cte', { DESCRICAO: 'Transporte - Simples Nacional', ALIQUOTA_ICMS: 0, INCIDENCIA_ICMS: 100, REDUCAO_BASE_ICMS: 0, EMPRESA_ID: 2, CST: 'SIMPLES NACIONAL', DESTINATARIO_CONTRIBUINTE: 'INDIFERENTE', DATA_CADASTRO: `${u.dia(-60)} 10:10:00` },
    'REGRA_ICMS_CTE_ID', [['regra_icms_cte_uf_origem', UFS], ['regra_icms_cte_uf_destino', UFS]]);
  await regra('regra_pis_cofins_cte', { DESCRICAO: 'PIS/COFINS do transporte - regime normal', EMPRESA_EMITENTE_ID: 0, REGIME_TRIBUTARIO_EMITENTE: 'NORMAL', ALIQUOTA_PIS: 0.65, ALIQUOTA_COFINS: 3 },
    'REGRA_PIS_COFINS_CTE_ID', [['regra_pis_cofins_cte_uf_destino', UFS]]);
  const [cla] = await u.sql(`SELECT ID FROM ${T('principal', 'classificacao_tributaria_ibscbs')} WHERE CODIGO = '000001' LIMIT 1`);
  if (cla) {
    await regra('regra_ibscbs', {
      DESCRICAO: 'IBS/CBS do transporte 2026', DOCUMENTO_FISCAL: 'CTE', EMPRESA_ID: 1, SITUACAO_TRIBUTARIA_ID: '000', CLASSIFICACAO_TRIBUTARIA_ID: cla.ID, REGIME_EMITENTE: 'N', CONTRIBUINTE: '*',
      ALIQUOTA_IBS_ESTADUAL: 0.1, ALIQUOTA_IBS_MUNICIPAL: 0, ALIQUOTA_CBS: 0.9, ALIQUOTA_EFETIVA_IBS_ESTADUAL: 0.1, ALIQUOTA_EFETIVA_CBS: 0.9, DATA_CADASTRO: `${u.dia(-60)} 10:15:00`, DATA_RECADASTRO: `${u.dia(-60)} 10:15:00`,
    }, 'REGRA_IBSCBS_ID', [['regra_ibscbs_cte_uf_origem', UFS], ['regra_ibscbs_cte_uf_destino', UFS]]);
  }
  ctx.contagem['Cadastro de CT-e (transações e regras)'] = 3;
}

module.exports = { gerar };
