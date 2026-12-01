// Conciliadora, fase 2 (prévia da conciliação de cartões): vendas no cartão lançadas no SAX (título, cartao_mvtos e
// contas_cartoes, por SQL: a API não grava lançamento de cartão com título) e os pagamentos que a Conciliadora
// "informa", gravados em demo/conciliadora_pagamentos.json para o simulador (demo/conciliadora_simulada.js).
// Cobre todos os casos da tela: prontos (alguns com NSU sem os zeros à esquerda), prontos com pendência
// (Sicredi sem plano de antecipação; título sem plano financeiro), diferença de valor, vários lançamentos
// possíveis, não localizados e já baixados (lote de conciliação gravado). Tudo fictício.
// Sozinho: node demo/dados/conciliadora_previa.js [--limpar]   (depois de dados/conciliadora.js)
const fs = require('fs');
const path = require('path');
const u = require('./util');

const ARQUIVO = path.join(__dirname, '..', 'conciliadora_pagamentos.json');
const PREFIXO_DOC = 'CV-';
const r2 = (v) => Math.round(v * 100) / 100;

async function limpar() {
  const T = u.T;
  if (await u.existeTabela('principal', 'conciliacao_manual_conciliadora')) await u.sql(`DELETE FROM ${T('principal', 'conciliacao_manual_conciliadora')}`);
  await u.sql(`DELETE i FROM ${T('principal', 'item_conciliacao_conciliadora')} i`);
  await u.sql(`DELETE FROM ${T('principal', 'conciliacao_conciliadora')}`);
  await u.sql(`DELETE cc FROM ${T('financeiro', 'contas_cartoes')} cc JOIN ${T('financeiro', 'ct_receb')} r ON r.CODIGO = cc.CT_RECEB WHERE r.DOCUMENTO LIKE '${PREFIXO_DOC}%'`);
  await u.sql(`DELETE FROM ${T('financeiro', 'cartao_mvtos')} WHERE HISTORICO LIKE 'Venda no cartão%'`);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE '${PREFIXO_DOC}%'`);
  if (fs.existsSync(ARQUIVO)) fs.unlinkSync(ARQUIVO);
}

// Produtos do simulador: [código, nome, modalidade, % taxa]
const PRODUTO = {
  visa: [20, 'Visa Crédito à vista', 'Crédito à Vista', 3.19],
  visaParc: [21, 'Visa Crédito parcelado', 'Crédito Parcelado', 3.79],
  master: [10, 'Mastercard Crédito à vista', 'Crédito à Vista', 3.19],
  elo: [31, 'Elo Débito', 'Débito', 1.49],
};

async function gerar(ctx) {
  const T = u.T;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE '${PREFIXO_DOC}%'`);
  if (ja.qtd > 0) {
    const aviso = 'Conciliadora (prévia): as vendas no cartão já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  // Tabela do vínculo manual (o SAX desktop cria; a engepad, de onde vem a estrutura do demo, não tem): mesma da eletran2015
  await u.sql(`CREATE TABLE IF NOT EXISTS ${T('principal', 'conciliacao_manual_conciliadora')} (
    ID int(10) NOT NULL AUTO_INCREMENT, MOVIMENTO_CARTAO_ID int(10) NOT NULL DEFAULT '0', CONCILIADORA_ID varchar(50) NOT NULL DEFAULT '',
    PRIMARY KEY (ID), UNIQUE KEY UNQ_CONCILIACAO_MANUAL_CONCILIADORA (CONCILIADORA_ID)) ENGINE=InnoDB DEFAULT CHARSET=latin1`);
  const [{ empresa }] = await u.sql(`SELECT MIN(FILIAL) empresa FROM ${T('principal', 'empresas')}`);
  const conta = async (nome) => (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE NOME LIKE ? ORDER BY CODIGO LIMIT 1`, [nome]))[0].c;
  const BB = await conta('Banco do Brasil - conta corrente%');
  const SICREDI = await conta('Sicredi - conta corrente%');
  const [{ plano }] = await u.sql(`SELECT CODIGO plano FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias no balc%' LIMIT 1`);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 30`)).map((l) => l.c);

  // [conta, nº do cartão na conta, produto, bruto, parcela/total, dias da venda até o pagamento, caso, ajuste]
  const VENDAS = [];
  const valores = [189.9, 74.5, 312, 56.8, 1290, 98.7, 245.35, 39.9, 680, 154.2, 87.6, 520, 63.45, 410.1, 129.9, 799, 45, 233.3];
  valores.forEach((v, i) => {
    const prod = i % 4 === 3 ? 'elo' : i % 3 === 2 ? 'master' : 'visa';
    VENDAS.push({ conta: BB, cartao: prod === 'elo' ? 3 : prod === 'master' ? 2 : 1, prod, bruto: v, pagamentoEm: -(i % 6) - 1, caso: i < 3 ? 'zeros' : 'pronto' });
  });
  VENDAS.push({ conta: BB, cartao: 1, prod: 'visaParc', bruto: 600, parcela: 2, total: 3, pagamentoEm: -2, caso: 'pronto' });
  VENDAS.push({ conta: SICREDI, cartao: 1, prod: 'visa', bruto: 480, pagamentoEm: -3, caso: 'antecipado' });
  VENDAS.push({ conta: BB, cartao: 2, prod: 'master', bruto: 365, pagamentoEm: -4, caso: 'sem_plano' });
  VENDAS.push({ conta: BB, cartao: 1, prod: 'visa', bruto: 250, pagamentoEm: -2, caso: 'diferenca', conciliadora: 252.5 });
  VENDAS.push({ conta: BB, cartao: 2, prod: 'master', bruto: 80, pagamentoEm: -1, caso: 'varios', conciliadora: 81 });
  VENDAS.push({ conta: BB, cartao: 1, prod: 'visa', bruto: 142.8, pagamentoEm: -3, caso: 'sem_lancamento' });
  VENDAS.push({ conta: BB, cartao: 3, prod: 'elo', bruto: 66.4, pagamentoEm: -5, caso: 'sem_lancamento' });
  VENDAS.push({ conta: BB, cartao: 1, prod: 'visa', bruto: 215, pagamentoEm: -6, caso: 'baixado' });
  VENDAS.push({ conta: BB, cartao: 3, prod: 'elo', bruto: 92.3, pagamentoEm: -6, caso: 'baixado' });
  VENDAS.push({ conta: BB, cartao: 2, prod: 'master', bruto: 410, pagamentoEm: -6, caso: 'baixado' });

  const pagamentos = [];
  const baixados = [];
  let nsu = 4180;
  let idConciliadora = 91400250;
  for (const [n, v] of VENDAS.entries()) {
    const [codProduto, nomeProduto, modalidade, pct] = PRODUTO[v.prod];
    const parcela = v.parcela || 1;
    const total = v.total || 1;
    const pagamento = u.dia(v.pagamentoEm);
    const venda = u.dia(v.pagamentoEm - (modalidade === 'Débito' ? 1 : 30 * parcela));
    const aut = String(u.inteiro(100000, 999999));
    const nsuTexto = String(nsu += u.inteiro(3, 40));
    const doc = `${PREFIXO_DOC}${7300 + n}`;
    const bruto = v.bruto;
    const taxa = r2(bruto * pct / 100);
    const conciliadora = v.conciliadora || bruto;

    if (v.caso !== 'sem_lancamento') {
      const titulo = await u.inserir('financeiro', 'ct_receb', [{
        FILIAL: empresa, DOCUMENTO: `${doc}-${parcela}`, CLIENTE: u.escolher(clientes), VALOR: bruto, VENCIMENTO: pagamento,
        HISTORICO: `Venda no cartão ${nomeProduto}`, CENTRO_CUSTO: v.caso === 'sem_plano' ? 0 : plano, DEPART: 1, VALOR_PAGO: 0,
        DATA_PGTO: '0000-00-00', TIPO_RECEBIMENTO: 4, VENDEDOR: 1, DATA_LANCAMENTO: venda, PARCELA: `${parcela}/${total}`, COMPETENCIA: venda.slice(0, 8) + '01',
      }]);
      const lancamentos = [{ bruto, nsu: v.caso === 'zeros' ? nsuTexto.padStart(8, '0') : nsuTexto }];
      // "Vários": a mesma venda lançada duas vezes, com valores que não batem com o da Conciliadora
      if (v.caso === 'varios') lancamentos.push({ bruto: 82, nsu: nsuTexto });
      for (const l of lancamentos) {
        const mov = await u.inserir('financeiro', 'cartao_mvtos', [{
          CONTA: v.conta, CARTAO: v.cartao, PARCELA: parcela, VALOR_BRUTO: l.bruto, VALOR_LIQ: r2(l.bruto - taxa), JUROS: pct,
          DATA_LANCAMENTO: venda, DATA_CREDITO: pagamento, HISTORICO: `Venda no cartão - ${doc}`, BAIXADO: v.caso === 'baixado' ? 'S' : 'N',
          CLIENTE: 0, DOC_CARTAO: l.nsu, AUTORIZACAO_CARTAO: aut,
        }]);
        await u.inserir('financeiro', 'contas_cartoes', [{ CT_RECEB: titulo, CARTAO: mov }]);
        if (v.caso === 'baixado') baixados.push({ mov, id: `${idConciliadora + 1}.00` });
      }
    }

    idConciliadora += u.inteiro(1, 9);
    const taxaConciliadora = r2(conciliadora * pct / 100);
    const antecipacao = v.caso === 'antecipado' ? 4.8 : 0;
    pagamentos.push({
      Id: `${idConciliadora}.00`, IdPagamento: 5520000 + n, RefoId: 4321, Empresa: 'Loja Exemplo', NomeLoja: 'Loja Centro', Estabelecimento: 'Loja Centro',
      Cnpj: '00.000.000/0001-00', AdqId: 7, Adquirente: 'Paga Fácil', CodigoProduto: String(codProduto), Produto: nomeProduto,
      IdModalidade: modalidade === 'Débito' ? 2 : 1, Modalidade: total > 1 ? `${modalidade} ${total}x` : modalidade,
      DataVenda: `${venda}T00:00:00`, DataPrevistaPagamento: `${pagamento}T00:00:00`, DataPagamento: `${pagamento}T00:00:00`,
      ResumoVenda: String(880000 + n), Autorizacao: aut, Nsu: nsuTexto, Tid: '', Cartao: `${u.escolher(['4111', '5502', '6362'])}******${u.inteiro(1000, 9999)}`,
      Terminal: `PF${u.inteiro(100, 999)}`, Banco: '001', Agencia: '1234', Conta: '56789-0', Parcela: parcela, TotalParcelas: total,
      ValorBruto: conciliadora, Taxa: pct, ValorTaxa: taxaConciliadora, OutrasDespesas: 0, ValorLiquido: r2(conciliadora - taxaConciliadora),
      ValorLiquidoVenda: r2(conciliadora - taxaConciliadora), ValorTaxaAntecipacao: antecipacao, TaxaAntecipacao: antecipacao ? 1 : 0,
      Status: 1, IdStatus: 1, Observacao: null, Pedido: null,
    });
  }

  // Lote já conciliado (como o desktop grava): os três "já baixados"
  if (baixados.length) {
    const lote = await u.inserir('principal', 'conciliacao_conciliadora', [{
      EMPRESA_ID: empresa, DATA_PAGAMENTO_INICIO: u.dia(-6), DATA_PAGAMENTO_FINAL: u.dia(-6), DATA_PROCESSAMENTO: `${u.dia(-5)} 09:12:00`,
      CONTEUDO_JSON: '[]', STATUS: 'PROCESSADO',
    }]);
    const ids = pagamentos.filter((p, i) => VENDAS[i].caso === 'baixado').map((p) => p.Id);
    await u.inserir('principal', 'item_conciliacao_conciliadora', baixados.map((b, i) => ({
      CONCILIACAO_CONCILIADORA_ID: lote, MOVIMENTO_CARTAO_ID: b.mov, REGISTRO_CONCILIADORA_ID: ids[i],
    })));
  }

  // Ajustes da adquirente (como os da Sicredi na eletran2015: um por maquininha, negativos, sem NSU, "Cancelamento ·
  // Ajuste Taxas e encargos"): aparecem no grupo "Ajustes da adquirente", não como não localizados
  for (const resumo of ['970000101', '970000105', '970000109']) {
    idConciliadora += u.inteiro(1, 9);
    pagamentos.push({
      Id: `${idConciliadora}.00`, IdPagamento: null, RefoId: 4321, Empresa: 'Loja Exemplo', NomeLoja: 'Loja Centro', Estabelecimento: 'Loja Centro',
      Cnpj: '00.000.000/0001-00', AdqId: 7, Adquirente: 'Paga Fácil', CodigoProduto: '21', Produto: 'Visa Débito', IdModalidade: 0, Modalidade: 'Débito',
      IdTipoTransacao: 3, TipoTransacao: 'Cancelamento',
      DataVenda: `${u.dia(-4)}T00:00:00`, DataPrevistaPagamento: `${u.dia(-3)}T00:00:00`, DataPagamento: `${u.dia(-3)}T00:00:00`,
      ResumoVenda: resumo, Autorizacao: '000000', Nsu: null, Tid: null, Cartao: null, Terminal: 'Não Informado', Banco: '001', Agencia: '1234',
      Conta: '56789-0', Parcela: 0, TotalParcelas: 0, ValorBruto: -89.9, Taxa: 0, ValorTaxa: 0, OutrasDespesas: null, ValorLiquido: -89.9,
      ValorLiquidoVenda: -89.9, ValorTaxaAntecipacao: 0, TaxaAntecipacao: 0, Status: 1, IdStatus: 1, Observacao: 'Ajuste Taxas e encargos', Pedido: null,
    });
  }

  fs.writeFileSync(ARQUIVO, JSON.stringify(pagamentos, null, 1));
  if (ctx && ctx.contagem) ctx.contagem['Conciliadora (prévia)'] = `${pagamentos.length} pagamentos`;
  return pagamentos.length;
}

module.exports = { gerar, ARQUIVO };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    const qtd = await gerar();
    console.log(`Conciliadora (prévia): ${qtd} pagamentos no simulador e as vendas no cartão do SAX`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
