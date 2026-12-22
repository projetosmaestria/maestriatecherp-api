// Emissão de CT-e pelo SysNF (Consulta CTE): a filial 2 (Exemplo Londrina, Simples Nacional) emite CT-e rodoviário pelo
// SysNF (SYSNF_TIPOS com "cte"), com série 57, parâmetros de CT-e (RNTRC) e de NF-e (ambiente de homologação) e dezesseis
// CT-e fictícios:
//   - 501 pronto para transmitir (Edificações Vale Norte, Maringá -> Elétrica Faísca, Londrina; NF-e do remetente);
//   - 502 com pendências (sem produto predominante, sem carga e com a soma dos componentes diferente do total), para a
//     mensagem que lista o que falta;
//   - 503 rejeitado antes (motivo gravado), que pode ser transmitido de novo;
//   - 504 pronto, com o tomador "outros" (Pinturas Arco-Íris, Arapongas);
//   - 505 pronto, com duas parcelas e os títulos em aberto (o cancelamento os exclui);
//   - 506 pronto, com o título já recebido (impede o cancelamento);
//   - 507 autorizado antes pelo desktop, sem o XML guardado (impede o e-mail até "Recuperar XML", que pede o arquivo);
//   - 508 a 511 prontos, para a transmissão em lote, e 512 com pendências, que fica de fora do lote;
//   - 513 a 516 prontos, para a transmissão em contingência (um por vez e em lote).
// A filial 2 envia e-mail pelo SMTP de teste (127.0.0.1:2525, sem autenticação: nada sai da máquina).
// O SysNF da filial 2 é o do endereço PORTA_SYSNF_CTE (padrão: o simulador da porta 3049). Reexecutável: os CT-e são
// achados pela série e pelo número, a série pelo modelo e os parâmetros pela filial.
const u = require('./util');

const FILIAL = 2;
const SYSNF_URL = `http://127.0.0.1:${process.env.PORTA_SYSNF_CTE || process.env.PORTA_SYSNF || 3049}`;
const RNTRC = '45879012';
const SMTP_TESTE = { HOST_EMAIL: '127.0.0.1', PORTA_EMAIL: 2525, AUTENT_EMAIL: 'N', TLS_FISCAL: 'N', NOME_EMAIL: 'Exemplo Londrina - CT-e' };

/** Chave de acesso de 44 dígitos com o dígito verificador (módulo 11), para os documentos fictícios. */
function chave(uf, aamm, cnpj, modelo, serie, numero, codigo) {
  const base = `${uf}${aamm}${String(cnpj).replace(/\D/g, '')}${modelo}${String(serie).padStart(3, '0')}${String(numero).padStart(9, '0')}1${String(codigo).padStart(8, '0')}`;
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) { soma += Number(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  const resto = soma % 11;
  return base + (resto < 2 ? 0 : 11 - resto);
}

/** Copia a linha de uma tabela de parâmetros da filial 1 para a filial 2 (sem a chave automática), se ainda não houver. */
async function copiarParametro(tabela, ajustes) {
  const T = u.T('principal', tabela);
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T} WHERE FILIAL = ?`, [FILIAL]);
  if (ja.qtd === 0) {
    const colunas = (await u.sql(`SHOW COLUMNS FROM ${T}`)).filter((c) => !/auto_increment/.test(c.Extra) && c.Field !== 'FILIAL').map((c) => '`' + c.Field + '`');
    const [modelo] = await u.sql(`SELECT COUNT(*) qtd FROM ${T} WHERE FILIAL = 1`);
    if (modelo.qtd > 0) await u.sql(`INSERT INTO ${T} (FILIAL, ${colunas.join(',')}) SELECT ${FILIAL}, ${colunas.join(',')} FROM ${T} WHERE FILIAL = 1 LIMIT 1`);
    else await u.sql(`INSERT INTO ${T} (FILIAL) VALUES (?)`, [FILIAL]);
  }
  const campos = Object.keys(ajustes);
  if (campos.length) await u.sql(`UPDATE ${T} SET ${campos.map((c) => `\`${c}\` = ?`).join(', ')} WHERE FILIAL = ?`, [...campos.map((c) => ajustes[c]), FILIAL]);
}

async function serieCte() {
  const T = u.T('principal', 'series');
  const [ja] = await u.sql(`SELECT CODIGO FROM ${T} WHERE FILIAL = ? AND MOD_SINTEGRA = '57' LIMIT 1`, [FILIAL]);
  if (ja) {
    // série própria, emissão normal e com impressão (o DACTE do desktop recusa série com TIPO_IMPR = 'N')
    await u.sql(`UPDATE ${T} SET TIPO_IMPR = 'DN', ORIGEM = 'P', EMISSAO_NFE = 1 WHERE CODIGO = ?`, [ja.CODIGO]);
    return ja.CODIGO;
  }
  const colunas = (await u.sql(`SHOW COLUMNS FROM ${T}`)).filter((c) => !/auto_increment/.test(c.Extra) && !['FILIAL', 'MOD_SINTEGRA', 'MODELO', 'SERIE', 'ULT_NF', 'NOME', 'TIPO_IMPR', 'ORIGEM', 'EMISSAO_NFE'].includes(c.Field)).map((c) => '`' + c.Field + '`');
  const r = await u.sql(`INSERT INTO ${T} (FILIAL, MOD_SINTEGRA, MODELO, SERIE, ULT_NF, NOME, TIPO_IMPR, ORIGEM, EMISSAO_NFE, ${colunas.join(',')})
    SELECT ${FILIAL}, '57', '57', '1', 504, 'CT', 'DN', 'P', 1, ${colunas.join(',')} FROM ${T} WHERE FILIAL = 1 AND MOD_SINTEGRA = '55' LIMIT 1`);
  return r.insertId;
}

/** Parcelas do CT-e com o título a receber de cada uma, em aberto ou recebido. */
async function parcelas(id, numero, cliente, lista) {
  const [tipo] = await u.sql(`SELECT CODIGO FROM ${u.T('financeiro', 'tip_rece')} ORDER BY CODIGO LIMIT 1`);
  const tipoRecebimento = tipo ? tipo.CODIGO : 0;
  for (const [i, { valor, dias, recebido }] of lista.entries()) {
    const vencimento = u.dia(dias);
    const titulo = await u.inserir('financeiro', 'ct_receb', [{
      FILIAL, DOCUMENTO: `CTE-${numero}/${i + 1}`, CLIENTE: cliente, VALOR: valor, VENCIMENTO: vencimento, HISTORICO: `Frete do CT-e ${numero} (demo)`, CENTRO_CUSTO: 0,
      SERIE: 0, DEPART: 0, VALOR_PAGO: recebido ? valor : 0, DATA_PGTO: recebido ? u.dia(0) : '0000-00-00', TIPO_RECEBIMENTO: tipoRecebimento,
      COMPETENCIA: `${vencimento.slice(5, 7)}/${vencimento.slice(0, 4)}`, VENDEDOR: 0, DATA_LANCAMENTO: u.dia(0), CHAVE_MVTO: 0, PARCELA: i + 1,
    }]);
    await u.inserir('principal', 'cte_parcelas', [{ LIG_ID_CTE: id, LIG_ID_TIPRECE: tipoRecebimento, PARCELA: i + 1, VALOR: valor, DATA_VENCIMENTO: vencimento, LIG_CODIGO_CT_RECEB: titulo }]);
  }
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'cad_cte'))) {
    ctx.avisos.push('CT-e: tabela cad_cte ausente.');
    return;
  }
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET SYSNF_URL = ?, SYSNF_TIPOS = 'cte', SYSNF_TOKEN_EMITENTE = 'emitente-demo-londrina' WHERE FILIAL = ?`,
    [SYSNF_URL, FILIAL]);
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET ? WHERE FILIAL = ?`, [SMTP_TESTE, FILIAL]);
  await copiarParametro('param_nfe', { AMBIENTE: 2 });
  await copiarParametro('param_cte', { RNTRC, TIPO_DACTE: 1, VERSAO_CTE: '4.0' });
  const serie = await serieCte();

  const hoje = u.dia(0);
  const aamm = hoje.slice(2, 4) + hoje.slice(5, 7);
  const nfeRemetente = chave('41', aamm, '59187242000189', '55', 1, 18452, 31845207);
  const nfeOutros = chave('41', aamm, '01674171000169', '55', 2, 9311, 70093112);
  const base = {
    LIG_ID_FILIAL: FILIAL, LIG_ID_TRANSACAO: 0, LIG_ID_SERIE: serie, DATA_EMISSAO: hoje, HORA_EMISSAO: '09:30:00', DATA_SAIDA_ENTRADA: hoje, CFOP: '5.353',
    TIPO_CTE: '0', TIPO_MODAL: '1', TIPO_SERV: '0', RETIRA: 'N', IND_IE_TOMADOR: '1', TOMADOR_RESPONSAVEL: '0', LIG_ID_TOMADOR: 0,
    COD_MUN_ENVIO: 4113700, UF_ENVIO: 'PR', COD_MUN_INI: 4115200, UF_INI: 'PR', COD_MUN_FIM: 4113700, UF_FIM: 'PR',
    ID_REMETENTE: 7, ID_DESTINATARIO_CLIENTE: 9, ID_EXPEDIDOR: 0, ID_RECEBEDOR: 0, COD_CST: 99, VALOR_BC_ICMS: 0, ALIQ_ICMS: 0,
    VALOR_ICMS: 0, PERC_REDUCAO_BC: 0, SITUACAO_CTE: 'N', AMBIENTE_CTE: 2, EMISSAO_CTE: 1, CANCELADA: 'N', MODALIDADE_FRETE: 'S',
    DATA_PREVISAO_ENTREGA: u.dia(2), RNTRC: '', CHAVE_CTE: '', PROTOCOLO_CTE: 0, DIGEST_VALUE_CTE: '', ULT_MOTIVO_CTE: '',
  };
  const ctes = [
    { numero: 501, dados: { TOTAL_PRESTACAO_SERVICO: 890, TOTAL_RECEBER: 890, TOTAL_CARGA: 18452.3, PRODUTO_PREDOMINANTE: 'Materiais elétricos',
      OBSERVACOES: 'Entregar no depósito dos fundos, das 8h às 17h.' },
      composicao: [['Frete peso', 850], ['Pedágio', 40]], carga: [[1250, 'KG', 'PESO BRUTO'], [38, 'UNIDADE', 'VOLUMES']],
      documentos: [{ CHAVE_NFE: nfeRemetente, NUMERO_DOC: '18452', TOTAL_NOTA: 18452.3 }] },
    { numero: 502, dados: { TOTAL_PRESTACAO_SERVICO: 640, TOTAL_RECEBER: 640, TOTAL_CARGA: 0, PRODUTO_PREDOMINANTE: '', ID_REMETENTE: 2,
      COD_MUN_INI: 4105508, OBSERVACOES: 'Rascunho: faltam a carga e o produto.' },
      composicao: [['Frete peso', 600]], carga: [], documentos: [] },
    { numero: 503, dados: { TOTAL_PRESTACAO_SERVICO: 1120, TOTAL_RECEBER: 1120, TOTAL_CARGA: 9870, PRODUTO_PREDOMINANTE: 'Tubos e conexões',
      ID_REMETENTE: 12, SITUACAO_CTE: 'R', ULT_MOTIVO_CTE: '539 - Rejeição: CT-e com diferença de chave de acesso (corrigido o código numérico)' },
      composicao: [['Frete peso', 1000], ['Taxa de descarga', 120]], carga: [[2140, 'KG', 'PESO BRUTO']],
      documentos: [{ CHAVE_NFE: chave('41', aamm, '98757401000195', '55', 1, 5520, 10055201), NUMERO_DOC: '5520', TOTAL_NOTA: 9870 }] },
    { numero: 504, dados: { TOTAL_PRESTACAO_SERVICO: 1480, TOTAL_RECEBER: 1480, TOTAL_CARGA: 26300, PRODUTO_PREDOMINANTE: 'Tintas e solventes',
      ID_REMETENTE: 14, COD_MUN_INI: 4101507, TOMADOR_RESPONSAVEL: '4', LIG_ID_TOMADOR: 14, ID_DESTINATARIO_CLIENTE: 4, COD_MUN_FIM: 4114104,
      OBSERVACOES: 'Carga frágil: não empilhar mais de 3 caixas.' },
      composicao: [['Frete peso', 1300], ['Frete valor', 180]], carga: [[3100, 'KG', 'PESO BRUTO'], [120, 'UNIDADE', 'VOLUMES']],
      documentos: [{ CHAVE_NFE: nfeOutros, NUMERO_DOC: '9311', TOTAL_NOTA: 26300 }] },
    { numero: 505, dados: { TOTAL_PRESTACAO_SERVICO: 760, TOTAL_RECEBER: 760, TOTAL_CARGA: 12480, PRODUTO_PREDOMINANTE: 'Luminárias' },
      composicao: [['Frete peso', 760]], carga: [[840, 'KG', 'PESO BRUTO']],
      documentos: [{ CHAVE_NFE: chave('41', aamm, '59187242000189', '55', 1, 18460, 31845208), NUMERO_DOC: '18460', TOTAL_NOTA: 12480 }],
      parcelas: [{ valor: 380, dias: 15 }, { valor: 380, dias: 45 }] },
    { numero: 506, dados: { TOTAL_PRESTACAO_SERVICO: 540, TOTAL_RECEBER: 540, TOTAL_CARGA: 7350, PRODUTO_PREDOMINANTE: 'Cabos elétricos' },
      composicao: [['Frete peso', 540]], carga: [[610, 'KG', 'PESO BRUTO']],
      documentos: [{ CHAVE_NFE: chave('41', aamm, '59187242000189', '55', 1, 18471, 31845209), NUMERO_DOC: '18471', TOTAL_NOTA: 7350 }],
      parcelas: [{ valor: 540, dias: 0, recebido: true }] },
    { numero: 507, dados: { TOTAL_PRESTACAO_SERVICO: 610, TOTAL_RECEBER: 610, TOTAL_CARGA: 8120, PRODUTO_PREDOMINANTE: 'Materiais elétricos', SITUACAO_CTE: 'A',
      CHAVE_CTE: chave('41', aamm, '11222333000262', '57', 1, 507, 40715523), PROTOCOLO_CTE: 141260000000507, ULT_MOTIVO_CTE: '100 - Autorizado o uso do CT-e' },
      composicao: [['Frete peso', 610]], carga: [[720, 'KG', 'PESO BRUTO']],
      documentos: [{ CHAVE_NFE: chave('41', aamm, '59187242000189', '55', 1, 18480, 31845210), NUMERO_DOC: '18480', TOTAL_NOTA: 8120 }] },
    // Lote: [número, total, carga, peso, produto, nota]
    ...[[508, 430, 5210, 380, 'Disjuntores e quadros', 18491], [509, 975, 14300, 1620, 'Eletrodutos', 18492], [510, 520, 6890, 510, 'Lâmpadas LED', 18493],
      [511, 1260, 21750, 2380, 'Cabos de alumínio', 18494], [512, 700, 9900, 0, '', 18495],
      [513, 890, 16400, 1450, 'Transformadores', 18501], [514, 610, 8750, 640, 'Tomadas e interruptores', 18502], [515, 1130, 19300, 2050, 'Painéis elétricos', 18503],
      [516, 480, 6120, 390, 'Luminárias de emergência', 18504]].map(([numero, total, carga, peso, produto, nota]) => ({
      numero, dados: { TOTAL_PRESTACAO_SERVICO: total, TOTAL_RECEBER: total, TOTAL_CARGA: carga, PRODUTO_PREDOMINANTE: produto },
      composicao: [['Frete peso', total]], carga: peso ? [[peso, 'KG', 'PESO BRUTO']] : [],
      documentos: [{ CHAVE_NFE: chave('41', aamm, '59187242000189', '55', 1, nota, 31845000 + numero), NUMERO_DOC: String(nota), TOTAL_NOTA: carga }] })),
  ];

  for (const cte of ctes) {
    const [ja] = await u.sql(`SELECT ID_CTE FROM ${T('principal', 'cad_cte')} WHERE LIG_ID_FILIAL = ? AND LIG_ID_SERIE = ? AND NUMERO_CTE = ?`,
      [FILIAL, serie, cte.numero]);
    if (ja) continue;
    const id = await u.inserir('principal', 'cad_cte', [{ ...base, ...cte.dados, NUMERO_CTE: cte.numero }]);
    if (cte.composicao.length) {
      await u.inserir('principal', 'cte_composicao_servico', cte.composicao.map(([DESCRICAO, VALOR]) => ({ LIG_ID_CTE: id, LIG_ID_SERVICO: 0, VALOR, DESCRICAO })));
    }
    if (cte.carga.length) {
      await u.inserir('principal', 'cte_itens_carga', cte.carga.map(([QUANTIDADE, UNIDADE, TIPO_MEDIDA]) => ({ LIG_ID_CTE: id, QUANTIDADE, UNIDADE, TIPO_MEDIDA })));
    }
    if (cte.documentos.length) {
      await u.inserir('principal', 'cte_documentos_anexos', cte.documentos.map((d) => ({ LIG_ID_CTE: id, LIG_ID_NOTA: 0, TIPO_DOC: 'NFE',
        DATA_EMISSAO: u.dia(-1), ...d })));
    }
    if (cte.parcelas) await parcelas(id, cte.numero, base.ID_REMETENTE, cte.parcelas);
    ctx.contagem['CT-e (emissão pelo SysNF)'] = (ctx.contagem['CT-e (emissão pelo SysNF)'] || 0) + 1;
  }
}

module.exports = { gerar };
