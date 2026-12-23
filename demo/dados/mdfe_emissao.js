// Emissão de MDF-e pelo SysNF (Venda e Faturamento > MDF-e): a filial 2 (Exemplo Londrina), que já emite CT-e pelo SysNF
// (cte_emissao.js), passa a emitir também MDF-e rodoviário em homologação: série do modelo 58, transação de conhecimento,
// "Conta padrão PIX", seguradora e doze MDF-e fictícios:
//   - 901 pronto para transmitir, carga própria com duas NF-e (não exige CIOT, NCM nem pagamento);
//   - 902 pronto, prestador de serviço com um CT-e (carga lotação): CIOT, NCM, seguro, contratante e o pagamento em duas parcelas,
//     com o banco da "Conta padrão PIX";
//   - 903 com pendências: prestador com um CT-e sem parcelas, sem CIOT e sem NCM, e o peso em M3;
//   - 904 rejeitado antes (684, falta do CIOT), já corrigido, que pode ser transmitido de novo;
//   - 905 autorizado pelo desktop, com o XML guardado (o DAMDFE sai dele), e 906 encerrado, também com o XML;
//   - 907 autorizado pelo desktop sem o XML guardado (o DAMDFE avisa);
//   - 908 pendente (sem resposta da SEFAZ), que só pode ser consultado;
//   - 909 cancelado pelo desktop: situação A com CANCELADA = 'S' e o protocolo do cancelamento no lugar do da autorização;
//   - 910 autorizado, com o XML guardado, para encerrar ou cancelar (o 905 serve para o outro evento);
//   - 911 pronto, carga própria em veículo de terceiro com uma única NF-e (carga lotação): CIOT, NCM e o pagamento do frete informado
//     no MDF-e, a prazo, com adiantamento, duas parcelas e PIX;
//   - 912 encerrado só no SAX (o desktop marcava E com qualquer retorno), sem o evento na SEFAZ: "Consultar na SEFAZ" que devolve 100
//     o reabre. O SysNF em SEFAZ_MODO=simulado não responde a consulta, então ali ele continua encerrado.
// "Encerrar por XML" de um MDF-e que não está no SAX (número 950): grave o arquivo com
//   node -e "process.stdout.write(require('./demo/dados/mdfe_emissao').xmlForaDoSax(39))" > mdfe-950.xml   (39 = código da série)
// O SysNF é o da filial 2 (PORTA_SYSNF_MDFE troca a porta). Reexecutável: a série é achada pelo modelo, os MDF-e e os CT-e pela
// série e pelo número. Rode depois do cte_emissao.js, que grava SYSNF_TIPOS só com "cte".
const u = require('./util');

const FILIAL = 2;
const TRANSACAO = 59;
const CNPJ = '11222333000262';
const RNTRC = '45879012';
const LONDRINA = 4113700;
const SAO_PAULO = 3550308;
const PORTA = process.env.PORTA_SYSNF_MDFE || '';

/** Chave de acesso de 44 dígitos com o dígito verificador (módulo 11), para os documentos fictícios. */
function chave(aamm, cnpj, modelo, serie, numero, codigo) {
  const base = `41${aamm}${cnpj}${modelo}${String(serie).padStart(3, '0')}${String(numero).padStart(9, '0')}1${String(codigo).padStart(8, '0')}`;
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) { soma += Number(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  const resto = soma % 11;
  return base + (resto < 2 ? 0 : 11 - resto);
}

/** Copia uma linha da tabela com outros valores em `ajustes`; devolve o código gerado. */
async function copiar(tabela, onde, ajustes) {
  const T = u.T('principal', tabela);
  const campos = Object.keys(ajustes);
  const demais = (await u.sql(`SHOW COLUMNS FROM ${T}`)).filter((c) => !/auto_increment/.test(c.Extra) && !campos.includes(c.Field)).map((c) => '`' + c.Field + '`');
  const r = await u.sql(`INSERT INTO ${T} (${[...campos.map((c) => '`' + c + '`'), ...demais].join(',')}) SELECT ${[...campos.map(() => '?'), ...demais].join(',')} FROM ${T} WHERE ${onde} LIMIT 1`,
    campos.map((c) => ajustes[c]));
  return r.insertId;
}

async function prepararEmpresa() {
  const T = u.T('principal', 'empresas');
  const [e] = await u.sql(`SELECT SYSNF_TIPOS tipos, CONTA_PADRAO_PIX conta FROM ${T} WHERE FILIAL = ?`, [FILIAL]);
  const tipos = String(e.tipos || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!tipos.includes('mdfe')) await u.sql(`UPDATE ${T} SET SYSNF_TIPOS = ? WHERE FILIAL = ?`, [[...tipos, 'mdfe'].join(','), FILIAL]);
  if (PORTA) await u.sql(`UPDATE ${T} SET SYSNF_URL = ? WHERE FILIAL = ?`, [`http://127.0.0.1:${PORTA}`, FILIAL]);
  if (!Number(e.conta)) {
    // Conta com banco e agência preenchidos: é dela que sai o banco do pagamento do frete
    const [conta] = await u.sql(`SELECT CODIGO FROM ${u.T('financeiro', 'ct_mvto')} WHERE BANCO REGEXP '^[0-9]*[1-9]' AND AGENCIA REGEXP '[1-9]' ORDER BY CODIGO LIMIT 1`);
    if (conta) await u.sql(`UPDATE ${T} SET CONTA_PADRAO_PIX = ? WHERE FILIAL = ?`, [conta.CODIGO, FILIAL]);
  }
}

async function prepararSerie(serieCte) {
  const [ja] = await u.sql(`SELECT CODIGO FROM ${u.T('principal', 'series')} WHERE FILIAL = ? AND MOD_SINTEGRA = '58' LIMIT 1`, [FILIAL]);
  const serie = ja ? ja.CODIGO : await copiar('series', `CODIGO = ${Number(serieCte)}`, { MOD_SINTEGRA: '58', MODELO: '58', SERIE: '1', ULT_NF: 912, NOME: 'MD' });
  await u.sql(`UPDATE ${u.T('principal', 'series')} SET ULT_NF = GREATEST(ULT_NF, 912) WHERE CODIGO = ?`, [serie]);
  const [transacao] = await u.sql(`SELECT ID FROM ${u.T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [FILIAL, TRANSACAO]);
  if (!transacao) {
    await copiar('transacoes', 'FILIAL = 1 AND CODIGO = 1', {
      FILIAL, CODIGO: TRANSACAO, NOME: 'Manifesto de carga (MDF-e)', NATUREZA: 'Manifesto eletrônico de documentos fiscais', TIPO: 'H', ENT_SAI: 'S', CLI_FOR: 'C', GERA_FINANCEIRO: 'N', GERAR_CTE: 'N',
      ATIVA: 'S', PRODUTOS: 'N', SERVICOS: 'N', SERIE1: serie, SERIE2: 0, SERIE3: 0, SERIE4: 0, SERIE5: 0,
    });
  }
  return serie;
}

async function seguradora() {
  const NOME = 'Seguros Horizonte Exemplo S.A.';
  const [ja] = await u.sql(`SELECT ID FROM ${u.T('principal', 'seguradora')} WHERE NOME = ?`, [NOME]);
  return ja ? ja.ID : u.inserir('principal', 'seguradora', [{
    NOME, CNPJ: '59.187.242/0001-89', NOME_RESPONSAVEL: 'Exemplo Londrina', CPF_RESPONSAVEL: '', NUMERO_APOLICE: '540026001', NUMERO_AVERBACAO: 'AVB-0001', DATA_CADASTRO: u.dia(-90),
  }]);
}

/** CT-e autorizado da filial 2 para o MDF-e, com ou sem parcelas (sem títulos no contas a receber). */
async function cte(serie, numero, aamm, parcelas) {
  const [ja] = await u.sql(`SELECT ID_CTE id, CHAVE_CTE chave FROM ${u.T('principal', 'cad_cte')} WHERE LIG_ID_FILIAL = ? AND LIG_ID_SERIE = ? AND NUMERO_CTE = ?`, [FILIAL, serie, numero]);
  if (ja) return ja;
  const nova = chave(aamm, CNPJ, '57', 1, numero, 58009000 + numero);
  const hoje = u.dia(0);
  const id = await u.inserir('principal', 'cad_cte', [{
    LIG_ID_FILIAL: FILIAL, LIG_ID_TRANSACAO: 0, LIG_ID_SERIE: serie, NUMERO_CTE: numero, DATA_EMISSAO: hoje, HORA_EMISSAO: '08:10:00', DATA_SAIDA_ENTRADA: hoje, CFOP: '6.353', TIPO_CTE: '0', TIPO_MODAL: '1', TIPO_SERV: '0',
    RETIRA: 'N', IND_IE_TOMADOR: '1', TOMADOR_RESPONSAVEL: '0', COD_MUN_ENVIO: LONDRINA, UF_ENVIO: 'PR', COD_MUN_INI: LONDRINA, UF_INI: 'PR', COD_MUN_FIM: SAO_PAULO, UF_FIM: 'SP', ID_EMITENTE: 7,
    ID_REMETENTE: 7, ID_DESTINATARIO_CLIENTE: 9, COD_CST: 99, SITUACAO_CTE: 'A', AMBIENTE_CTE: 2, EMISSAO_CTE: 1, CANCELADA: 'N', MODALIDADE_FRETE: 'S', DATA_PREVISAO_ENTREGA: u.dia(2), RNTRC, CHAVE_CTE: nova,
    PROTOCOLO_CTE: 141260000000000 + numero, ULT_MOTIVO_CTE: '100 - Autorizado o uso do CT-e', TOTAL_PRESTACAO_SERVICO: 3200, TOTAL_RECEBER: 3200, TOTAL_CARGA: 48900, PRODUTO_PREDOMINANTE: 'Cabos elétricos',
  }]);
  const [tipo] = await u.sql(`SELECT CODIGO FROM ${u.T('financeiro', 'tip_rece')} ORDER BY CODIGO LIMIT 1`);
  if (parcelas.length) {
    await u.inserir('principal', 'cte_parcelas', parcelas.map(([VALOR, dias], i) => ({ LIG_ID_CTE: id, LIG_ID_TIPRECE: tipo ? tipo.CODIGO : 0, PARCELA: i + 1, VALOR, DATA_VENCIMENTO: u.dia(dias), LIG_CODIGO_CT_RECEB: 0 })));
  }
  return { id, chave: nova };
}

/** mdfeProc fictício (sem assinatura) do MDF-e transmitido pelo desktop: o bastante para o DAMDFE. Só ASCII, como o SAX grava. */
function xmlDoDesktop({ chaveMdfe, serie, numero, data, protocolo, notas }) {
  const documentos = notas.map((n) => `<infNFe><chNFe>${n}</chNFe></infNFe>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><mdfeProc xmlns="http://www.portalfiscal.inf.br/mdfe" versao="3.00"><MDFe><infMDFe Id="MDFe${chaveMdfe}" versao="3.00">`
    + `<ide><cUF>41</cUF><tpAmb>2</tpAmb><tpEmit>2</tpEmit><mod>58</mod><serie>${serie}</serie><nMDF>${numero}</nMDF><cMDF>${chaveMdfe.slice(35, 43)}</cMDF><cDV>${chaveMdfe[43]}</cDV><modal>1</modal>`
    + `<dhEmi>${data}T09:30:00-03:00</dhEmi><tpEmis>1</tpEmis><procEmi>0</procEmi><verProc>SAX demo</verProc><UFIni>PR</UFIni><UFFim>SP</UFFim>`
    + `<infMunCarrega><cMunCarrega>${LONDRINA}</cMunCarrega><xMunCarrega>LONDRINA</xMunCarrega></infMunCarrega></ide>`
    + `<emit><CNPJ>${CNPJ}</CNPJ><IE>9012345663</IE><xNome>EXEMPLO LONDRINA LTDA</xNome><enderEmit><xLgr>Rua Exemplo</xLgr><nro>200</nro><xBairro>Centro</xBairro><cMun>${LONDRINA}</cMun><xMun>LONDRINA</xMun><CEP>86000100</CEP><UF>PR</UF></enderEmit></emit>`
    + `<infModal versaoModal="3.00"><rodo><infANTT><RNTRC>${RNTRC}</RNTRC></infANTT><veicTracao><cInt>1</cInt><placa>EXP1A23</placa><tara>7500</tara><capKG>14000</capKG>`
    + '<condutor><xNome>Marcos Antunes Ribeiro</xNome><CPF>68248366804</CPF></condutor><tpRod>03</tpRod><tpCar>02</tpCar><UF>PR</UF></veicTracao></rodo></infModal>'
    + `<infDoc><infMunDescarga><cMunDescarga>${SAO_PAULO}</cMunDescarga><xMunDescarga>SAO PAULO</xMunDescarga>${documentos}</infMunDescarga></infDoc>`
    + `<prodPred><tpCarga>05</tpCarga><xProd>Materiais eletricos</xProd></prodPred><tot><qNFe>${notas.length}</qNFe><vCarga>22300.00</vCarga><cUnid>01</cUnid><qCarga>1850.0000</qCarga></tot></infMDFe>`
    + `<infMDFeSupl><qrCodMDFe>https://dfe-portal.svrs.rs.gov.br/mdfe/qrCode?chMDFe=${chaveMdfe}&amp;tpAmb=2</qrCodMDFe></infMDFeSupl></MDFe>`
    + `<protMDFe versao="3.00"><infProt><tpAmb>2</tpAmb><verAplic>demo</verAplic><chMDFe>${chaveMdfe}</chMDFe><dhRecbto>${data}T09:30:04-03:00</dhRecbto><nProt>${protocolo}</nProt><digVal>ZGVtbw==</digVal>`
    + '<cStat>100</cStat><xMotivo>Autorizado o uso do MDF-e</xMotivo></infProt></protMDFe></mdfeProc>';
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'cad_mdfe'))) { ctx.avisos.push('MDF-e: tabela cad_mdfe ausente.'); return; }
  const [serieCte] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} WHERE FILIAL = ? AND MOD_SINTEGRA = '57' LIMIT 1`, [FILIAL]);
  if (!serieCte) { ctx.avisos.push('MDF-e: rode antes o cte_emissao (série de CT-e da filial 2).'); return; }
  await prepararEmpresa();
  const serie = await prepararSerie(serieCte.CODIGO);
  const idSeguradora = await seguradora();

  const hoje = u.dia(0);
  const mes = (d) => d.slice(2, 4) + d.slice(5, 7);
  const aamm = mes(hoje);
  const comParcelas = await cte(serieCte.CODIGO, 9501, aamm, [[1600, 20], [1600, 50]]);
  const semParcelas = await cte(serieCte.CODIGO, 9502, aamm, []);
  const nota = (n) => chave(aamm, CNPJ, '55', 2, 58100 + n, 58000000 + n);

  const base = {
    filial: FILIAL, serie, transacao: TRANSACAO, vendedor: 5, data_emissao: hoje, hora_emissao: '09:30:00', data_transmissao: '0000-00-00', hora_transmissao: '00:00:00', tipo_emitente: '2', tipo_transportador: '2',
    unidade_carga: '3', tipo_transporte: '1', uf_carregamento: 'PR', municipio_carregamento: LONDRINA, uf_descarregamento: 'SP', municipio_descarregamento: SAO_PAULO, info_rodo_rntrc: RNTRC, info_rodo_tipo_carroceria: '02',
    info_rodo_tipo_rodado: '03', veiculo_placa: 'EXP-1A23', veiculo_uf: 'PR', veiculo_tara: 7500, veiculo_renavan: '12345678900', veiculo_peso_kg: 14000, veiculo_pertence_emissor: 'S', possui_reboque: '0', reboque_proprietario: 'SIM',
    total_nfe: 2, total_cte: 0, total_valor_total_carga: 22300, total_peso_bruto: 1850, total_unidade: '01', NOME_PRODUTO_PREDOMINANTE: 'Materiais elétricos', TIPO_CARGA_PRODUTO_PREDOMINANTE: '05', NCM_PRODUTO_PREDOMINANTE: '',
    responsavel_seguro: '1', situacao_mdfe: 'N', ambiente_mdfe: 2, emissao_mdfe: 1, protocolo_mdfe: 0, CANCELADA: 'N', ERRO_GRAV: 'N', IMPRESSO: 'N', DEVOLVIDA: 'N', QUANTIDADE_EIXOS_VEICULO: 'NENHUM', chave_mdfe: null, ult_motivo_mdfe: null,
  };
  const prestador = {
    tipo_emitente: '1', tipo_transportador: '1', total_nfe: 0, total_cte: 1, total_valor_total_carga: 48900, total_peso_bruto: 6200, NOME_PRODUTO_PREDOMINANTE: 'Cabos elétricos', NCM_PRODUTO_PREDOMINANTE: '85444900',
    CEP_CARREGAMENTO: '86010-000', CEP_DESCARREGAMENTO: '01001-000', CPF_CNPJ_CONTRATANTE: '59.187.242/0001-89', NOME_CONTRATANTE: 'Edificações Vale Norte Ltda',
  };
  const terceiro = {
    tipo_transportador: '1', total_nfe: 1, total_valor_total_carga: 31800, total_peso_bruto: 4100, NCM_PRODUTO_PREDOMINANTE: '85444900', NOME_PRODUTO_PREDOMINANTE: 'Cabos elétricos', CEP_CARREGAMENTO: '86010-000',
    CEP_DESCARREGAMENTO: '01001-000', CPF_CNPJ_CONTRATANTE: '11.222.333/0002-62', NOME_CONTRATANTE: 'Exemplo Londrina Ltda', veiculo_placa: 'TRC-4B56', veiculo_renavan: '98765432100', veiculo_pertence_emissor: 'N',
    veiculo_pertence_emissor_razao: 'Transportes Serra Azul Exemplo Ltda', veiculo_pertence_emissor_cpfcnpj: '59.187.242/0001-89', veiculo_pertence_emissor_inscricao: 'ISENTO', veiculo_pertence_emissor_rntrc: '51230987',
    veiculo_pertence_emissor_uf_veiculo: 'PR', veiculo_pertence_emissor_tipo_proprietario: '2',
  };
  const pagamento = {
    dados: {
      RESPONSAVEL_NOME: 'Exemplo Londrina Ltda', RESPONSAVEL_DOCUMENTO: CNPJ, VALOR_CONTRATO: 2750, FORMA_PAGAMENTO: 'A_PRAZO', VALOR_ADIANTAMENTO: 750, ANTECIPA_ADIANTAMENTO: 'S',
      ANTECIPACAO_PARCELAS: 'PERMITE_COM_CONFIRMACAO', RECEBIMENTO: 'PIX', CHAVE_PIX: 'financeiro@serraazul.exemplo.com.br',
    },
    componentes: [['FRETE', 2600, null], ['VALE_PEDAGIO', 150, 'Pedágio da ida']], parcelas: [[1000, 15], [1000, 30]],
  };
  const completo = { ciot: '580000000902', seguro: true, ctes: [comParcelas] };
  const transmitido = (numero, dias) => {
    const data = u.dia(dias);
    const chaveMdfe = chave(mes(data), CNPJ, '58', serie, numero, 58000000 + numero);
    return { data_emissao: data, data_transmissao: data, hora_transmissao: '09:30:04', chave_mdfe: chaveMdfe, protocolo_mdfe: 941260000000000 + numero, digest_value_mdfe: 'ZGVtbw==', ult_motivo_mdfe: '100 - Autorizado o uso do MDF-e' };
  };
  const mdfes = [
    { numero: 901, dados: {}, notas: [nota(1), nota(2)] },
    { numero: 902, dados: prestador, ...completo },
    { numero: 903, dados: { ...prestador, NCM_PRODUTO_PREDOMINANTE: '', total_unidade: '00', total_peso_bruto: 12 }, ctes: [semParcelas] },
    { numero: 904, dados: { ...prestador, situacao_mdfe: 'R', chave_mdfe: chave(aamm, CNPJ, '58', serie, 904, 58000904), ult_motivo_mdfe: '(684) Rejeição: Obrigatório o preenchimento do grupo de informações do CIOT' }, ...completo },
    { numero: 905, dados: { ...transmitido(905, -3), situacao_mdfe: 'A' }, notas: [nota(3), nota(4)], xml: true },
    { numero: 906, dados: { ...transmitido(906, -8), situacao_mdfe: 'E', DATA_ENCERRAMENTO: u.dia(-6), HORA_ENCERRAMENTO: '17:45:00', ult_motivo_mdfe: '132 - Encerramento de MDF-e homologado' }, notas: [nota(5), nota(6)], xml: true },
    { numero: 907, dados: { ...transmitido(907, -2), situacao_mdfe: 'A' }, notas: [nota(7), nota(8)] },
    { numero: 908, dados: { ...transmitido(908, -1), protocolo_mdfe: 0, digest_value_mdfe: null, situacao_mdfe: 'P', ult_motivo_mdfe: 'Envio sem resposta conclusiva do SysNF. Use consultar na SEFAZ.' }, notas: [nota(9), nota(10)] },
    { numero: 909, dados: { ...transmitido(909, -4), situacao_mdfe: 'A', CANCELADA: 'S', protocolo_mdfe: 941260000009909, ult_motivo_mdfe: '(135) Evento registrado e vinculado ao MDF-e' }, notas: [nota(11), nota(12)], xml: true, protocolo: 941260000000909 },
    { numero: 910, dados: { ...transmitido(910, -1), situacao_mdfe: 'A' }, notas: [nota(13), nota(14)], xml: true },
    { numero: 911, dados: terceiro, notas: [nota(15)], ciot: '580000000911', seguro: true, pagamento },
    { numero: 912, dados: { ...transmitido(912, -5), situacao_mdfe: 'E', DATA_ENCERRAMENTO: u.dia(-4), HORA_ENCERRAMENTO: '16:20:00', ult_motivo_mdfe: 'Serviço paralisado temporariamente' }, notas: [nota(16), nota(17)], xml: true },
  ];

  for (const { numero, dados, notas = [], ctes = [], ciot, seguro, xml, protocolo, pagamento: frete } of mdfes) {
    const [ja] = await u.sql(`SELECT codigo FROM ${T('principal', 'cad_mdfe')} WHERE filial = ? AND serie = ? AND numero_mdfe = ?`, [FILIAL, serie, numero]);
    if (ja) continue;
    const linha = { ...base, ...dados, numero_mdfe: numero, numero_ciot: ciot ? Number(ciot) : 0 };
    const id = await u.inserir('principal', 'cad_mdfe', [linha]);
    await u.inserir('principal', 'cad_mdfe_condutor', [{ codigo_mdfe: id, nome: 'Marcos Antunes Ribeiro', cpfcnpj: '682.483.668-04' }]);
    await u.inserir('principal', 'cad_mdfe_xml', [
      ...notas.map((c) => ({ codigo_mdfe: id, chave_acesso: c, chave_mvto: 0, tipo_doc: 'NFE' })), ...ctes.map((c) => ({ codigo_mdfe: id, chave_acesso: c.chave, chave_mvto: c.id, tipo_doc: 'CTE' })),
    ]);
    if (ciot) await u.inserir('principal', 'cad_mdfe_ciot', [{ codigo_mdfe: id, reponsavel: 'Exemplo Londrina', cpfcnpj: '11.222.333/0002-62', numero: ciot }]);
    if (seguro) await u.inserir('principal', 'mdfe_seguros', [{ CODIGO_MDFE: id, ID_SEGURADORA: idSeguradora, APOLICE: '540026001', AVERBACAO: `AVB-${numero}` }]);
    if (xml) {
      await u.inserir('principal', 'xml_mdfe', [{ FATUR: id, XML_NFE: xmlDoDesktop({ chaveMdfe: linha.chave_mdfe, serie, numero, data: linha.data_emissao, protocolo: protocolo || linha.protocolo_mdfe, notas }) }]);
    }
    if (frete && await u.existeTabela('principal', 'mdfe_pagamento')) {
      const PAGAMENTO_ID = await u.inserir('principal', 'mdfe_pagamento', [{ CODIGO_MDFE: id, ...frete.dados }]);
      await u.inserir('principal', 'mdfe_pagamento_componente', frete.componentes.map(([TIPO, VALOR, DESCRICAO]) => ({ PAGAMENTO_ID, TIPO, VALOR, DESCRICAO })));
      await u.inserir('principal', 'mdfe_pagamento_parcela', frete.parcelas.map(([VALOR, dias], i) => ({ PAGAMENTO_ID, NUMERO: i + 1, VENCIMENTO: u.dia(dias), VALOR })));
    } else if (frete) ctx.avisos.push('MDF-e 911: aplique o script_mdfe_pagamento.sql para ter o pagamento do frete.');
    ctx.contagem['MDF-e (emissão pelo SysNF)'] = (ctx.contagem['MDF-e (emissão pelo SysNF)'] || 0) + 1;
  }
}

/** mdfeProc autorizado de um MDF-e que não está no SAX, para mostrar o "Encerrar por XML". */
function xmlForaDoSax(serie, numero = 950) {
  const data = u.dia(-1);
  const aamm = data.slice(2, 4) + data.slice(5, 7);
  return xmlDoDesktop({
    chaveMdfe: chave(aamm, CNPJ, '58', serie, numero, 58000000 + numero), serie, numero, data, protocolo: 941260000000000 + numero, notas: [chave(aamm, CNPJ, '55', 2, 58150, 58000150)],
  });
}

module.exports = { gerar, xmlForaDoSax };
