// Conciliação de cartões pela planilha da Iugu: conta movimento "Iugu", cartões, vendas parceladas lançadas no SAX com o
// começo do código da fatura no NSU (ou o código inteiro no Controle do cartão) e a planilha de movimento correspondente,
// gravada em demo/iugu_movimento.xls para importar na tela. Cobre os casos da tela: prontos (com centavos de diferença,
// NSU de 7 caracteres e Controle do cartão), título sem plano, diferença de valor, vários lançamentos, parcela que não está no
// SAX, não localizado, tarifa mensal (ajuste) e saque (linha ignorada). Tudo fictício.
// Sozinho: node demo/dados/conciliacao_iugu.js [--limpar]   (depois de dados/conciliadora.js)
const path = require('path');
const crypto = require('crypto');
const XLSX = require('xlsx');
const u = require('./util');

const ARQUIVO = path.join(__dirname, '..', 'iugu_movimento.xls');
const NOME_CONTA = 'Iugu - gateway de pagamentos';
const PREFIXO_DOC = 'IUG-';
const r2 = (v) => Math.round(v * 100) / 100;
// Código fixo por venda (32 caracteres, como o da Iugu)
const codigoDe = (n) => crypto.createHash('md5').update(`saxweb-demo-iugu-${n}`).digest('hex').toUpperCase();

async function limpar() {
  const T = u.T;
  const [conta] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE NOME = ?`, [NOME_CONTA]);
  if (!conta) return;
  const lotes = (await u.sql(`SELECT DISTINCT CONCILIACAO_CONCILIADORA_ID c FROM ${T('principal', 'item_conciliacao_conciliadora')} WHERE REGISTRO_CONCILIADORA_ID LIKE 'IUGU:%'`)).map((l) => l.c);
  if (lotes.length) await u.sql(`DELETE FROM ${T('principal', 'conciliacao_conciliadora')} WHERE ID IN (${lotes.join(',')})`);
  await u.sql(`DELETE FROM ${T('principal', 'conciliacao_conciliadora')} WHERE CONTEUDO_JSON LIKE '%"IUGU:%'`);
  await u.sql(`DELETE FROM ${T('principal', 'conciliacao_manual_conciliadora')} WHERE CONCILIADORA_ID LIKE 'IUGU:%'`);
  await u.sql(`DELETE FROM ${T('financeiro', 'contas_cartoes')} WHERE CT_RECEB IN (SELECT CODIGO FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE '${PREFIXO_DOC}%')`);
  await u.sql(`DELETE FROM ${T('financeiro', 'cartao_mvtos')} WHERE CONTA = ${conta.c}`);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE '${PREFIXO_DOC}%'`);
}

async function gerar(ctx) {
  const T = u.T;
  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE '${PREFIXO_DOC}%'`);
  if (qtd > 0) {
    const aviso = 'Iugu: as vendas já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const [{ empresa }] = await u.sql(`SELECT MIN(FILIAL) empresa FROM ${T('principal', 'empresas')}`);
  // Taxa com a mesma configuração da conta que já integra com a Conciliadora
  const [taxa] = await u.sql(`SELECT FORNECEDOR_CONCILIADORA_ID f, PLANO_FINANCEIR_CONCILIADORA_ID p, CENTRO_CUSTO_CONCILIADORA_ID c, TIPO_PAGAMENTO_CONCILIADORA_ID t
    FROM ${T('financeiro', 'ct_mvto')} WHERE FORNECEDOR_CONCILIADORA_ID > 0 ORDER BY CODIGO LIMIT 1`);
  let [conta] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE NOME = ?`, [NOME_CONTA]);
  if (!conta) {
    conta = { c: await u.inserir('financeiro', 'ct_mvto', [{
      NOME: NOME_CONTA, FILIAL: empresa, ATIVA: 'S', FORNECEDOR_CONCILIADORA_ID: taxa ? taxa.f : 0, PLANO_FINANCEIR_CONCILIADORA_ID: taxa ? taxa.p : 0,
      CENTRO_CUSTO_CONCILIADORA_ID: taxa ? taxa.c : 0, TIPO_PAGAMENTO_CONCILIADORA_ID: taxa ? taxa.t : 0,
    }]) };
    await u.inserir('financeiro', 'ct_cartao', [
      { CONTA: conta.c, CARTAO: 1, NOME: 'Iugu - 1x', JUROS: 2.75, TIPO_CAR: 'C', TIPO_FIN: 'L', INTER_PARCELAS: 30, ATIVO: 'S' },
      { CONTA: conta.c, CARTAO: 2, NOME: 'Iugu - 2x a 6x', JUROS: 3.75, TIPO_CAR: 'C', TIPO_FIN: 'L', INTER_PARCELAS: 30, ATIVO: 'S' },
    ]);
  }
  const [{ plano }] = await u.sql(`SELECT CODIGO plano FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias no balc%' LIMIT 1`);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 30`)).map((l) => l.c);

  // [parcela, total, bruto na Iugu, bruto no SAX, dias, caso]
  const VENDAS = [
    [6, 6, 64, 64, -12, 'pronto'], [4, 6, 64, 64, -12, 'pronto'], [2, 2, 189.99, 190, -11, 'pronto'], [1, 3, 135.02, 135, -9, 'nsu7'],
    [2, 3, 134.99, 135, -9, 'controle'], [1, 1, 340, 340, -8, 'pronto'], [3, 6, 64, 64, -8, 'pronto'], [1, 4, 97.01, 97, -7, 'pronto'],
    [2, 4, 96.99, 97, -6, 'sem_plano'], [2, 3, 134.99, 145, -5, 'diferenca'], [1, 2, 88, 88, -5, 'varios'], [3, 6, 64, 64, -4, 'parcela'],
    [1, 2, 219.99, 220, -3, 'sem_lancamento'],
  ];
  const linhas = [];
  let ref = 4700000100;
  for (const [n, [parcela, total, iugu, sax, dias, caso]] of VENDAS.entries()) {
    const codigo = codigoDe(n);
    const pagamento = u.dia(dias);
    const pct = total > 1 ? 3.75 : 2.75;
    const texto = `Fatura ${codigo} Parcela: ${total > 1 ? `${parcela}/${total}` : 'Unica'}`;
    ref += 13 + n;
    linhas.push([pagamento, iugu, texto, 'Fatura', codigo, ref], [pagamento, -r2(iugu * pct / 100), `Tarifas - ${texto}`, 'Fatura', codigo, ref]);
    if (caso === 'sem_lancamento') continue;
    const venda = u.dia(dias - 30 * parcela);
    const parcelaSax = caso === 'parcela' ? parcela - 1 : parcela;
    for (let copia = 0; copia < (caso === 'varios' ? 2 : 1); copia++) {
      const titulo = await u.inserir('financeiro', 'ct_receb', [{
        FILIAL: empresa, DOCUMENTO: `${PREFIXO_DOC}${8100 + n}-${parcelaSax}`, CLIENTE: u.escolher(clientes), VALOR: sax, VENCIMENTO: pagamento,
        HISTORICO: 'Venda no site', CENTRO_CUSTO: caso === 'sem_plano' ? 0 : plano, DEPART: 1, VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', TIPO_RECEBIMENTO: 4,
        VENDEDOR: 1, DATA_LANCAMENTO: venda, PARCELA: `${parcelaSax}/${total}`, COMPETENCIA: `${venda.slice(0, 8)}01`,
      }]);
      const mov = await u.inserir('financeiro', 'cartao_mvtos', [{
        CONTA: conta.c, CARTAO: total > 1 ? 2 : 1, PARCELA: parcelaSax, VALOR_BRUTO: sax, VALOR_LIQ: r2(sax * (1 - pct / 100)), JUROS: pct,
        DATA_LANCAMENTO: venda, DATA_CREDITO: pagamento, HISTORICO: `Venda no site - ${PREFIXO_DOC}${8100 + n}`, BAIXADO: 'N', CLIENTE: 0,
        DOC_CARTAO: caso === 'controle' ? String(3000 + n) : codigo.slice(0, caso === 'nsu7' ? 7 : 6), CONTROLE_CARTAO: caso === 'controle' ? codigo : null,
        AUTORIZACAO_CARTAO: '',
      }]);
      await u.inserir('financeiro', 'contas_cartoes', [{ CT_RECEB: titulo, CARTAO: mov }]);
    }
  }
  linhas.push([u.dia(-2), -89.9, 'Tarifas - Debito ref. utilizacao do meio de pagamento, servicos e/ou produto da iugu - Competencia mensal', 'Tarifa', codigoDe('mensal'), ref + 40]);
  linhas.push([u.dia(-1), -450, 'Saque para a conta bancaria', 'Saque', codigoDe('saque'), ref + 41]);

  let saldo = 35040;
  const aba = [['Data', 'Saldo Inicial', 'Valor', 'Saldo Final', 'Histórico', 'Tipo de Movimentação', 'Código', 'Referência', 'E-mail', 'Nome Cliente']];
  for (const [data, valor, historico, tipo, codigo, referencia] of linhas) {
    const inicial = saldo;
    saldo += Math.round(valor * 100);
    const serie = Math.round((Date.parse(`${data}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000);
    aba.push([{ t: 'n', v: serie, z: 'dd/mm/yyyy' }, inicial / 100, valor, saldo / 100, historico, tipo, codigo, referencia, 'cliente@exemplo.com.br', null]);
  }
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, XLSX.utils.aoa_to_sheet(aba), 'Worksheet1');
  XLSX.writeFile(livro, ARQUIVO, { bookType: 'biff8' });
  if (ctx && ctx.contagem) ctx.contagem['Iugu (planilha)'] = `${VENDAS.length} faturas`;
  return VENDAS.length;
}

module.exports = { gerar, ARQUIVO };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    console.log(`Iugu: ${await gerar()} faturas em ${ARQUIVO}`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
