// Contábil e Escrita > Escrita fiscal > Apurações > Faturamento detalhado: notas FICTÍCIAS da empresa 21 no mês da data
// base, uma de cada caso que a tela mostra (prints da wiki e da novidade):
//   - compra com o PIS, a COFINS e o ICMS dos itens diferentes dos gravados na nota (aviso de diferença);
//   - compra sem os impostos por item (vale o da nota) e conhecimento de transporte;
//   - venda com ICMS ST, FCP e IPI, com a parcela a receber no projeto 1; venda só de serviço, com ISSQN;
//   - devolução de venda e venda cancelada (aparece e não soma);
//   - venda de janeiro de 2027 com IBS e CBS nos itens.
// Por SQL (notas completas não têm endpoint de inclusão). Reexecutável: recria só as notas marcadas em OBSERVACOES e as
// transações 921 a 923 da empresa 21.
const u = require('./util');

const MARCA = 'Demo faturamento detalhado';
const EMPRESA = 21;
const SERIE = 42;
const [COMPRA, FRETE, SERVICO] = [921, 922, 923];
const [VENDA, DEVOLUCAO] = [3, 8];
const P = (tabela) => u.T('principal', tabela);
const FIN = () => u.T('financeiro', 'ct_receb');
const r2 = (v) => Math.round(v * 100) / 100;

async function limpar() {
  const notas = (await u.sql(`SELECT CODIGO FROM ${P('cad_nf')} WHERE OBSERVACOES = ? AND FILIAL = ?`, [MARCA, EMPRESA])).map((l) => l.CODIGO);
  if (notas.length) {
    // Os impostos IBS/CBS dos produtos saem junto com o item (chave estrangeira)
    for (const tabela of ['mvto_tributos', 'mvto_produtos', 'mvto_servicos']) await u.sql(`DELETE FROM ${P(tabela)} WHERE CHAVE_MVTO IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${FIN()} WHERE CHAVE_MVTO IN (?) AND FILIAL = ?`, [notas, EMPRESA]);
    await u.sql(`DELETE FROM ${P('cad_nf')} WHERE CODIGO IN (?)`, [notas]);
  }
  await u.sql(`DELETE FROM ${P('transacoes')} WHERE FILIAL = ? AND CODIGO IN (?)`, [EMPRESA, [COMPRA, FRETE, SERVICO]]);
}

/** itens: { produto | servico, quantidade, unitario, trib: colunas de mvto_tributos, ibscbs: [IBS estadual, CBS] }; nota: colunas de cad_nf. */
async function nota({ numero, transacao, entrada = false, pessoa, data, cfop, itens = [], valores = {} }) {
  const soma = (tipo) => r2(itens.filter((i) => i[tipo]).reduce((s, i) => s + i.quantidade * i.unitario, 0));
  const linha = {
    FILIAL: EMPRESA, SERIE, NUMERO_NF: numero, TRANSACAO: transacao, CLI_FOR: entrada ? 'F' : 'C', CODIGO_CLI_FOR: pessoa, DATA_EMISSAO: data, DATA_SAIDA_ENTRADA: data, DATA_CADASTRO: data,
    SITUACAO_NFE: entrada ? 'N' : 'A', CFOP: cfop, TOTAL_PRODUTOS: soma('produto'), TOTAL_SERVICOS: soma('servico'), VEND1: 1, CANCELADA: 'N', OBSERVACOES: MARCA, ...valores,
  };
  const codigo = await u.inserir('principal', 'cad_nf', [linha]);
  for (const [n, i] of itens.entries()) {
    const total = r2(i.quantidade * i.unitario);
    const comum = { CHAVE_MVTO: codigo, ITEM: n + 1, CFOP: cfop, QUANTIDADE: i.quantidade, VALOR_UNITARIO: i.unitario, TOTAL: total, VALOR_DESCONTO: 0, DATA_MVTO: data };
    const item = i.produto
      ? await u.inserir('principal', 'mvto_produtos', [{ ...comum, TIPO: 'F', ENT_SAI: entrada ? 'E' : 'S', PRODUTO: i.produto, UNIDADE: 'UN', CST: '000', SETOR: 1, MOV_SALDO: 'N' }])
      : await u.inserir('principal', 'mvto_servicos', [{ ...comum, SERVICO: i.servico }]);
    if (i.trib) await u.inserir('principal', 'mvto_tributos', [{ CHAVE_MVTO: codigo, PROD_SERV: i.produto ? 'P' : 'S', ITEM: n + 1, ENT_SAI: entrada ? 'E' : 'S', PRODUTO: i.produto || i.servico, ...i.trib }]);
    if (i.ibscbs) await u.inserir('principal', 'mvto_produtos_ibscbs', [{ MOVIMENTO_PRODUTO_ID: item, VALOR_BASE_CALCULO: total, VALOR_IBS_ESTADUAL: i.ibscbs[0], VALOR_CBS: i.ibscbs[1] }]);
  }
  return codigo;
}

async function gerar(ctx) {
  await limpar();
  await u.inserir('principal', 'transacoes', [
    { FILIAL: EMPRESA, CODIGO: COMPRA, NOME: 'Compra para revenda', NATUREZA: 'Compra para revenda', TIPO: 'C', ENT_SAI: 'E', CLI_FOR: 'F' },
    { FILIAL: EMPRESA, CODIGO: FRETE, NOME: 'Conhecimento de transporte', NATUREZA: 'Aquisição de transporte', TIPO: 'H', ENT_SAI: 'E', CLI_FOR: 'F' },
    { FILIAL: EMPRESA, CODIGO: SERVICO, NOME: 'Prestação de serviço', NATUREZA: 'Prestação de serviço', TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C' },
  ]);
  const mes = u.dia(0).slice(0, 7);
  const dia = (d) => `${mes}-${d}`;

  // O fornecedor destacou PIS, COFINS e ICMS de um jeito e o crédito calculado nos itens é outro
  await nota({ numero: 70411, transacao: COMPRA, entrada: true, pessoa: 7, data: dia('02'), cfop: '1.102', valores: { TOTAL_NF: 4850, BASE_ICMS: 4850, VALOR_ICMS: 582, PIS_DEST: 70.42, COFINS_DEST: 324.37 }, itens: [
    { produto: 2, quantidade: 100, unitario: 24.5, trib: { BASE_ICMS: 2450, VALOR_ICMS: 294, VALOR_PIS: 40.43, VALOR_COFINS: 186.2 } },
    { produto: 21, quantidade: 60, unitario: 40, trib: { BASE_ICMS: 2400, VALOR_ICMS: 168, VALOR_PIS: 39.6, VALOR_COFINS: 182.4 } }] });
  await nota({ numero: 70412, transacao: COMPRA, entrada: true, pessoa: 4, data: dia('03'), cfop: '1.102', valores: { TOTAL_NF: 1323, VALOR_IPI: 63, BASE_ICMS: 1260, VALOR_ICMS: 151.2 }, itens: [{ produto: 21, quantidade: 30, unitario: 42 }] });
  await nota({ numero: 9180, transacao: FRETE, entrada: true, pessoa: 17, data: dia('04'), cfop: '1.353', valores: { TOTAL_NF: 380, BASE_ICMS: 380, VALOR_ICMS: 45.6 } });
  const comProjeto = await nota({ numero: 3301, transacao: VENDA, pessoa: 2, data: dia('05'), cfop: '6.401', valores: { TOTAL_NF: 3437.6, VALOR_FRETE: 120, VALOR_IPI: 150, BASE_ICMS: 3000, VALOR_ICMS: 360, BASE_ICMS_SUB: 4200, VALOR_ICMS_SUB: 144, BASE_FCP: 3000, VALOR_FCP: 60, DESC_PROD: 0, VALOR_FCPST: 23.6, BASE_FCPST: 1180, PIS_DEST: 49.5, COFINS_DEST: 228 }, itens: [
    { produto: 2, quantidade: 100, unitario: 30, trib: { BASE_ICMS: 3000, VALOR_ICMS: 360, BASE_SUBST: 4200, VALOR_SUBST: 144, BASE_IPI: 3000, VALOR_IPI: 150, BASE_FCP: 3000, VALOR_FCP: 60, BASE_FCPST: 1180, VALOR_FCPST: 23.6, VALOR_PIS: 49.5, VALOR_COFINS: 228 } }] });
  await u.inserir('financeiro', 'ct_receb', [{ FILIAL: EMPRESA, CHAVE_MVTO: comProjeto, CLIENTE: 2, DOCUMENTO: '3301', PARCELA: '1', VENCIMENTO: u.dia(30), DATA_LANCAMENTO: dia('05'), VALOR: 3437.6, ID_PROJETO: 1, PARCIAL: 'N', TIPO_RECEBIMENTO: 1 }]);
  await nota({ numero: 3302, transacao: SERVICO, pessoa: 4, data: dia('08'), cfop: '5.933', valores: { TOTAL_NF: 1140, DESC_SERV: 60, BASE_ISSQN: 1140, ISSQN: 57 }, itens: [{ servico: 9, quantidade: 1, unitario: 1200, trib: { BASE_ISS: 1140, VALOR_ISS: 57 } }] });
  await nota({ numero: 3303, transacao: VENDA, pessoa: 4, data: dia('09'), cfop: '6.102', valores: { TOTAL_NF: 890, BASE_ICMS: 890, VALOR_ICMS: 106.8, CANCELADA: 'S', SITUACAO_NFE: 'C' }, itens: [{ produto: 2, quantidade: 20, unitario: 44.5, trib: { BASE_ICMS: 890, VALOR_ICMS: 106.8 } }] });
  await nota({ numero: 3304, transacao: DEVOLUCAO, pessoa: 2, data: dia('11'), cfop: '2.202', valores: { TOTAL_NF: 300, BASE_ICMS: 300, VALOR_ICMS: 36 }, itens: [{ produto: 2, quantidade: 10, unitario: 30, trib: { BASE_ICMS: 300, VALOR_ICMS: 36 } }] });
  await nota({ numero: 3320, transacao: VENDA, pessoa: 4, data: '2027-01-05', cfop: '6.102', valores: { TOTAL_NF: 2000, BASE_ICMS: 2000, VALOR_ICMS: 240 }, itens: [{ produto: 2, quantidade: 50, unitario: 40, trib: { BASE_ICMS: 2000, VALOR_ICMS: 240 }, ibscbs: [2, 176] }] });

  const [{ q }] = await u.sql(`SELECT COUNT(*) q FROM ${P('cad_nf')} WHERE OBSERVACOES = ?`, [MARCA]);
  ctx.contagem['Notas do faturamento detalhado'] = Number(q);
}

if (require.main === module) {
  (async () => { const ctx = { contagem: {}, avisos: [] }; await gerar(ctx); console.log(ctx.contagem); })()
    .then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
