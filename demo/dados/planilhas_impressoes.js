// Planilhas, impressões e consulta do Financeiro (prints da wiki e testes de tela): dois pagamentos baixados juntos com um
// cheque próprio, dois cheques de terceiros e dinheiro (detalhes da baixa, Excel e CSV de cheques, impressão do cheque), um
// dos cheques recebido num caixa (relatório do caixa) e a conta do talão com o texto de impressão do cheque.
// Fictício e reexecutável (documentos PBX-; os cheques de terceiros têm a marca no histórico).
const u = require('./util');

const MARCA = '[demo planilhas]';
const CONTA_TALAO = 4;

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  const [feito] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'PBX-%' AND VALOR_PAGO > 0`);
  const e = (tamanho, marca) => `${marca}[${String(tamanho).padStart(3, '0')}]`.padEnd(tamanho);
  await u.api('PUT', `/contas_movimento/${CONTA_TALAO}/cheque`, {
    espacamento: '6', condensado: false, negrito: false,
    configuracao: ['', `${' '.repeat(54)}${e(15, '»A0')}`, '', `${' '.repeat(12)}${e(56, '»A1')}`, '', `${' '.repeat(3)}${e(62, '»A2')}`, '', `${' '.repeat(3)}${e(50, '»A3')}`, '',
      `${' '.repeat(26)}${e(18, '»A4')} ${e(9, '»A5').replace('009', '002')}${e(12, '»A6')}${e(8, '»A9').replace('008', '004')}`].map((l) => l.trimEnd()).join('\n'),
  });
  if (feito.qtd) { ctx.contagem.planilhas_impressoes = 'já gerado'; return; }

  const [base] = await u.sql(`SELECT CENTRO_CUSTO plano, DEPART centro, TIPO_PAGAMENTO tipo FROM ${T('financeiro', 'ct_pagar')} WHERE FILIAL = 1 AND CENTRO_CUSTO > 0 AND TIPO_PAGAMENTO > 0 AND CHAVE_MVTO = 0 ORDER BY CODIGO LIMIT 1`);
  const [fornecedor] = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1 OFFSET 4`)).map((x) => x.c);
  const [folha] = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'che_emit')} WHERE CONTA = ? AND SITUACAO = 'A' AND VALOR = 0 ORDER BY CODIGO LIMIT 1`, [CONTA_TALAO])).map((x) => x.c);
  if (!base || !fornecedor || !folha) { ctx.avisos.push('Planilhas e impressões: falta fornecedor ou folha de cheque em branco no demo.'); return; }

  // Sobras de uma geração interrompida
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'PBX-%'`);
  await u.sql(`DELETE FROM ${T('financeiro', 'cheques')} WHERE HISTORICO LIKE ? AND SITUACAO = 'C'`, [`%${MARCA}%`]);
  const titulos = [];
  for (const [doc, valor, prazo, historico] of [['PBX-0001', 2480, -3, 'Manutenção da empilhadeira'], ['PBX-0002', 1320.5, 2, 'Peças da empilhadeira']]) {
    const codigo = u.idDe(await u.api('POST', '/contas_pagar/', {
      filial: 1, fornecedor, documento: doc, parcela: 1, valor, vencimento: u.dia(prazo), data_lancamento: u.dia(-20),
      centro_custo: base.plano, depart: base.centro, tipo_pagamento: base.tipo, competencia: `${u.dia(prazo).slice(5, 7)}/${u.dia(prazo).slice(0, 4)}`, historico,
    }));
    titulos.push(codigo);
  }
  await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET LIBERADO_PAGAMENTO = 'S' WHERE CODIGO IN (?)`, [titulos]);
  const clientes = await u.sql(`SELECT CODIGO, NOME FROM ${T('publico', 'cad_clie')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 2 OFFSET 5`);
  const [sessao] = await u.sql(`SELECT MAX(CODIGO) c FROM ${T('financeiro', 'mov_caixa')}`);
  await u.inserir('financeiro', 'cheques', [['620301', '237', '0456', '22871-0', 780, 10], ['000458', '104', '1290', '3391-5', 520.5, 18]].map(([numero, banco, agencia, conta, valor, venc], i) => ({
    CONTA_ORIGEM: 5, CONTA_DESTINO: 0, CLIENTE: clientes[i].CODIGO, NUM_CHEQUE: numero, BANCO: banco, AGENCIA: agencia, CONTA: conta, VALOR: valor, JUROS: 0, VENCIMENTO: u.dia(venc), EMITENTE: clientes[i].NOME,
    HISTORICO: `Cheque recebido ${MARCA}`, SITUACAO: 'C', COD_CAIXA: i === 0 ? sessao.c || 0 : 0, ALINEA: 0, DATA_CADASTRO: u.dia(-6), FORNEC_PAGO: 0, CONTA_DEPOSITO: 0, CONTA_DESCONTO: 0, FILIAL_DEPOSITO: 0,
  })));
  const recebidos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'cheques')} WHERE HISTORICO LIKE ? AND SITUACAO = 'C' ORDER BY CODIGO`, [`%${MARCA}%`])).map((x) => x.c);
  await u.api('POST', '/baixa_titulos', {
    tipo: 'P', data: u.dia(0), conta: 5, titulos: titulos.map((codigo) => ({ codigo })), historico: 'Pagamento da manutenção da empilhadeira',
    formas: { dinheiro: 500, cheques_emitidos: [{ folha, valor: 2000, vencimento: u.dia(15) }], cheques_recebidos: recebidos },
  });
  ctx.contagem.planilhas_impressoes = '2 pagamentos com 3 cheques';
}

module.exports = { gerar };
