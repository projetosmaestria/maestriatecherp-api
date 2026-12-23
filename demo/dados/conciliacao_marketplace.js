// Conciliação marketplace (Mercado Livre), etapa 2: conta cadastrada à mão, parâmetros por tipo, pedidos do Mercado Livre
// fictícios (PEDIDO_PARCEIRO_PRECODE) com nota e título, e o relatório de liberações fictício NO LAYOUT EM PORTUGUÊS do
// painel do Mercado Pago, para importar na tela (Financeiro > Conciliação marketplace > Importar arquivo):
//   demo/reserve-release-9876543210-manual-demo.xlsx  (o número da conta no nome é o da conta cadastrada)
// Casos do arquivo: saldo inicial e totais, venda simples, venda com desconto, com parcelamento, parcelada em 2 títulos,
// devolvida (mediação + reserve_for_dispute + devolução de dinheiro: líquido zero), devolução parcial, cobrança
// MELIPAYMENTS, crédito sem referência, venda sem pedido no SAX, diferença de valor, Full sem título, já baixada e
// devolvida de pedido cancelado antes do faturamento (sem título: "Conciliar devolução" lança as linhas do extrato) e
// venda faturada por outra filial (pedido 113: nota e título da segunda empresa, que fatura pela conta — chamado 52438).
// Tudo fictício. Sozinho: node demo/dados/conciliacao_marketplace.js [--limpar | --comissoes]   (com a API demo no ar)
const fs = require('fs');
const path = require('path');
const u = require('./util');

const NUMERO_CONTA = '9876543210';
const ARQUIVO = path.join(__dirname, '..', `reserve-release-${NUMERO_CONTA}-manual-demo.xlsx`);
const PREFIXO_PEDIDO = '2000090000000'; // + 3 dígitos = 16, como o número do pedido do Mercado Livre
const DOC = 'ML-';
const r2 = (v) => Math.round(v * 100) / 100;
const num = (n) => `${PREFIXO_PEDIDO}${String(n).padStart(3, '0')}`;

const CABECALHO = ['CÓDIGO DE REFERÊNCIA', 'TARIFA DO MERCADO PAGO OU DO MERCADO LIVRE', 'DESCRIÇÃO', 'CUSTO DE ENVIO', 'CUSTO DE OFERECER DESCONTO',
  'VALOR BRUTO DA OPERAÇÃO', 'TARIFA POR OFERECER PARCELAMENTO SEM JUROS', 'DATA DE LIBERAÇÃO', 'VALOR LÍQUIDO DEBITADO', 'VALOR LÍQUIDO CREDITADO', 'ID DO PEDIDO'];

/**
 * Linhas do relatório (formato do painel: valores com ponto, data ISO com -03:00). datas: função (dias) → 'AAAA-MM-DD'.
 * Exportada para os testes (test/marketplace/dados/liberacoes_pt_ficticio.csv foi gerado com datas fixas).
 */
function linhasRelatorio(datas) {
  const quando = (d, h) => `${datas(d)}T${h}.000-03:00`;
  const v2 = (n) => (Math.round(n * 100) / 100).toFixed(2);
  const linhas = [];
  let saldo = 1500;
  const totais = { tarifa: 0, envio: 0, desc: 0, bruto: 0, parc: 0 };
  // [referência, tarifa, descrição, envio, desconto, bruto, parcelamento, dia, hora, pedido]
  const mov = (ref, tarifa, descricao, envio, desconto, bruto, parc, d, h, pedido) => {
    const liquido = r2(bruto + tarifa + envio + desconto + parc);
    saldo = r2(saldo + liquido);
    Object.entries({ tarifa, envio, desc: desconto, bruto, parc }).forEach(([k, x]) => { totais[k] = r2(totais[k] + x); });
    linhas.push([ref, v2(tarifa), descricao, v2(envio), descricao === 'reserve_for_dispute' ? '0' : v2(desconto), v2(bruto), v2(parc), quando(d, h),
      v2(liquido < 0 ? -liquido : 0), v2(liquido > 0 ? liquido : 0), pedido]);
  };
  linhas.push(['', '0.00', '', '0.00', '', v2(1500), '0.00', quando(-12, '00:00:00'), '0.00', v2(1500), '']);
  const P = (n) => num(n);
  mov(P(101), -24.00, 'Pagamento', -18.90, 0, 200.00, 0, -10, '09:14:02', P(101));            // venda simples
  mov(P(102), -19.08, 'Pagamento', -21.45, -10.00, 159.00, 0, -10, '15:40:11', P(102));       // com desconto bancado pelo vendedor
  mov(P(103), -36.00, 'Pagamento', 0, 0, 300.00, -10.81, -9, '11:03:27', P(103));             // com parcelamento sem juros
  mov(P(104), 0, 'Mediação', 0, 0, -120.00, 0, -8, '07:55:53', P(104));                     // devolvida
  mov(P(104), 0, 'reserve_for_dispute', 0, 0, -120.00, 0, -8, '07:55:53', P(104));
  mov(P(104), 0, 'reserve_for_dispute', 0, 0, 120.00, 0, -8, '07:55:53', P(104));
  mov(P(104), -14.40, 'Pagamento', -15.90, 0, 120.00, 0, -8, '07:55:56', P(104));
  mov(P(104), 14.40, 'Devolução de dinheiro', 15.90, 0, 0, 0, -8, '07:56:10', P(104));
  mov(P(105), -30.00, 'Pagamento', -20.00, 0, 250.00, 0, -7, '10:21:45', P(105));            // devolução parcial
  mov(P(105), 6.00, 'Devolução de dinheiro', 0, 0, -50.00, 0, -6, '16:02:33', P(105));
  mov('MELIPAYMENTS-00000000000042', 0, 'Pagamento', 0, 0, -86.50, 0, -6, '08:00:00', '');    // cobrança do Mercado Livre
  mov('', 0, 'Pagamento', 0, 0, 500.00, 0, -5, '13:30:00', '');                               // crédito sem referência
  mov(P(106), -11.99, 'Pagamento', 0, 0, 99.90, 0, -5, '17:45:09', P(106));                   // sem pedido no SAX
  mov(P(107), -22.20, 'Pagamento', -18.90, 0, 185.00, 0, -4, '09:10:00', P(107));            // diferença de valor (título 180)
  mov(P(108), -10.79, 'Pagamento', 0, 0, 89.90, 0, -4, '14:22:18', P(108));                   // Full sem título
  mov(P(109), -7.79, 'Pagamento', 0, 0, 64.90, 0, -3, '10:05:41', P(109));                    // já baixada
  mov(P(110), -15.59, 'Pagamento', -18.90, 0, 129.90, 0, -2, '18:43:41', P(110));            // parcelada em 2 títulos
  mov(P(111), 0, 'Mediação', 0, 0, -259.00, 0, -1, '07:55:53', P(111));                     // devolvida: pedido cancelado sem título
  mov(P(111), 0, 'reserve_for_dispute', 0, 0, -259.00, 0, -1, '07:55:53', P(111));
  mov(P(111), 0, 'reserve_for_dispute', 0, 0, 259.00, 0, -1, '07:55:53', P(111));
  mov(P(111), -31.08, 'Pagamento', -25.55, 0, 259.00, 0, -1, '07:55:56', P(111));
  mov(P(111), 31.08, 'Devolução de dinheiro', 25.55, 0, 0, 0, -1, '07:55:57', P(111));
  mov(P(112), -17.88, 'Pagamento', -21.35, -10.00, 159.00, 0, -1, '15:15:18', P(112));       // desconto do vendedor com título pelo preço cheio
  mov(P(113), -13.26, 'Pagamento', -67.14, 0, 149.99, 0, -1, '16:43:12', P(113));            // nota e título da filial (outra empresa)
  // Totais (sem data): líquido creditado = saldo final; o bruto soma o saldo inicial, como no painel
  linhas.push(['', v2(totais.tarifa), '', v2(totais.envio), '', v2(r2(totais.bruto + 1500)), v2(totais.parc), '', '0.00', v2(saldo), '']);
  return [CABECALHO, ...linhas];
}

async function limpar() {
  const T = u.T;
  const [c] = await u.sql(`SELECT ID id FROM ${T('principal', 'marketplace_conta')} WHERE USUARIO_EXTERNO_ID = ?`, [NUMERO_CONTA]);
  if (c) {
    await u.sql(`DELETE FROM ${T('principal', 'marketplace_lancamento')} WHERE CONTA_ID = ?`, [c.id]);
    // MySQL 5.6: DELETE com apelido exige banco selecionado; subconsulta no lugar do JOIN
    for (const t of ['conciliacao_mktp_conta_receber', 'conciliacao_mktp_conciliacao_sax']) {
      await u.sql(`DELETE FROM ${T('principal', t)} WHERE CONCILIACAO_FINANCEIRO_MKTP_ID IN (SELECT ID FROM ${T('principal', 'conciliacao_financeiro_marketplace')} WHERE MARKETPLACE_CONTA_ID = ?)`, [c.id]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'conciliacao_financeiro_marketplace')} WHERE MARKETPLACE_CONTA_ID = ?`, [c.id]);
    for (const t of ['marketplace_movimento', 'marketplace_arquivo', 'marketplace_parametro']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE CONTA_ID = ?`, [c.id]);
    await u.sql(`DELETE FROM ${T('principal', 'marketplace_conta')} WHERE ID = ?`, [c.id]);
  }
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE '${DOC}%' OR DOCUMENTO LIKE '${PREFIXO_PEDIDO}%'`);
  await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE PEDIDO IN (SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE PEDIDO_PARCEIRO_PRECODE LIKE '${PREFIXO_PEDIDO}%')`);
  await u.sql(`DELETE FROM ${T('principal', 'comissao_marketplace')} WHERE PEDIDO_ID IN (SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE PEDIDO_PARCEIRO_PRECODE LIKE '${PREFIXO_PEDIDO}%')`);
  await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE PEDIDO_PARCEIRO_PRECODE LIKE '${PREFIXO_PEDIDO}%'`);
}

/** INSERT ... SELECT copiando uma linha existente (todas as colunas, menos as sobrescritas e a chave). */
async function copiar(banco, tabela, chave, origem, sobrescrever) {
  const cols = (await u.sql('SELECT COLUMN_NAME c, EXTRA e FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION',
    [`${u.PREFIXO}_${banco}`, tabela])).filter((x) => x.c !== chave || !/auto_increment/.test(x.e)).map((x) => x.c);
  const valores = [];
  const sel = cols.map((c) => {
    if (Object.prototype.hasOwnProperty.call(sobrescrever, c)) { valores.push(sobrescrever[c]); return '?'; }
    return `\`${c}\``;
  });
  const r = await u.sql(`INSERT INTO ${u.T(banco, tabela)} (${cols.map((c) => `\`${c}\``).join(',')}) SELECT ${sel.join(',')} FROM ${u.T(banco, tabela)} WHERE \`${chave}\` = ? LIMIT 1`,
    [...valores, origem]);
  return r.insertId;
}

/**
 * Comissão calculada dos pedidos (comissao_marketplace) e o parâmetro REGRAS_COMISSAO_MARKETPLACE ligado, para o aviso
 * "Comissão difere": 101 confere, 102 com a comissão menor que a tarifa do relatório, 103 sem a comissão das tarifas.
 */
async function comissoesDaConferencia() {
  const T = u.T;
  const [col] = await u.sql("SELECT COUNT(*) q FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'parametros' AND COLUMN_NAME = 'REGRAS_COMISSAO_MARKETPLACE'", [`${u.PREFIXO}_principal`]);
  if (!col.q) await u.sql(`ALTER TABLE ${T('principal', 'parametros')} ADD COLUMN REGRAS_COMISSAO_MARKETPLACE ENUM('S','N') DEFAULT 'N'`);
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET REGRAS_COMISSAO_MARKETPLACE = 'S'`);
  const itens = [[101, 'PRODUTO', 200, 24], [101, 'FRETE', 200, 18.9], [102, 'PRODUTO', 159, 17.49], [102, 'FRETE', 159, 21.45], [102, 'DESCONTO', 159, 10],
    [103, 'PRODUTO', 300, 36], [107, 'PRODUTO', 185, 22.2], [107, 'FRETE', 185, 18.9], [109, 'PRODUTO', 64.9, 7.79],
    [110, 'PRODUTO', 129.9, 15.59], [110, 'FRETE', 129.9, 18.9], [112, 'PRODUTO', 159, 17.88], [112, 'FRETE', 159, 21.35], [112, 'DESCONTO', 159, 10],
    [113, 'PRODUTO', 149.99, 13.26], [113, 'FRETE', 149.99, 67.14]];
  // Quem recebe a comissão é um vendedor (cad_vend), como nas demais comissões de marketplace do demo
  const [vend] = await u.sql(`SELECT COALESCE((SELECT MIN(VENDEDOR_MARKETPLACE_ID) FROM ${T('principal', 'comissao_marketplace')}), (SELECT MIN(CODIGO) FROM ${T('publico', 'cad_vend')})) c`);
  for (const [n, tipo, base, valor] of itens) {
    const [p] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE PEDIDO_PARCEIRO_PRECODE = ?`, [num(n)]);
    if (!p) continue;
    await u.sql(`DELETE FROM ${T('principal', 'comissao_marketplace')} WHERE PEDIDO_ID = ? AND TIPO = ?`, [p.c, tipo]);
    await u.inserir('principal', 'comissao_marketplace', [{ PEDIDO_ID: p.c, TIPO: tipo, VENDEDOR_MARKETPLACE_ID: vend.c, VALOR_BASE_CALCULO: base, VALOR_COMISSAO: valor, DATA_CADASTRO: `${u.dia(-10)} 08:00:00`, TIPO_LANCAMENTO_ID: 0 }]);
  }
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'marketplace_lancamento'))) {
    const aviso = 'Conciliação marketplace: aplique scripts_banco/script_conciliacao_marketplace.sql nos bancos demo antes';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cad_orca')} WHERE PEDIDO_PARCEIRO_PRECODE LIKE '${PREFIXO_PEDIDO}%'`);
  if (ja.qtd > 0) {
    const aviso = 'Conciliação marketplace: os pedidos do Mercado Livre já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const [{ empresa }] = await u.sql(`SELECT MIN(FILIAL) empresa FROM ${T('principal', 'empresas')}`);
  // Filial que também fatura as vendas da conta (chamado 52438); sem outra empresa no demo, a própria
  const [{ filial }] = await u.sql(`SELECT IFNULL(MIN(FILIAL), ?) filial FROM ${T('principal', 'empresas')} WHERE FILIAL > ?`, [empresa, empresa]);

  // Conta movimento "Mercado Pago" (cópia de uma conta digital, saldos zerados)
  let [mp] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE NOME = 'Mercado Pago - Mercado Livre'`);
  if (!mp) {
    const [base] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE NOME LIKE 'Banco Inter%' LIMIT 1`);
    const id = await copiar('financeiro', 'ct_mvto', 'CODIGO', base.c, { NOME: 'Mercado Pago - Mercado Livre', SALDO_SISTEMA: 0, SALDO_CONCILIADO: 0, FILIAL: empresa, BANCO: '323', AGENCIA: '0001', CONTA: NUMERO_CONTA });
    mp = { c: id };
  }
  const [banco] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE NOME LIKE 'Sicredi - conta corrente%' LIMIT 1`);

  // Fornecedor "Mercado Livre" (cópia de um fornecedor do demo, com CNPJ fictício)
  let [forn] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE NOME_FANTASIA = 'Mercado Livre (demonstração)'`);
  if (!forn) {
    const [base] = await u.sql(`SELECT MIN(CODIGO) c FROM ${T('publico', 'cad_forn')}`);
    const cols = (await u.sql("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_forn'", [`${u.PREFIXO}_publico`])).map((x) => x.c);
    const sobre = { RAZAO_SOCIAL: 'Mercado Livre Exemplo Intermediações Ltda', NOME_FANTASIA: 'Mercado Livre (demonstração)' };
    if (cols.includes('CNPJ')) sobre.CNPJ = '11.444.777/0001-61';
    if (cols.includes('EMAIL')) sobre.EMAIL = 'financeiro@marketplace.exemplo.com.br';
    const id = await copiar('publico', 'cad_forn', 'CODIGO', base.c, sobre);
    forn = { c: id };
  }

  // Planos financeiros próprios (cópias de planos analíticos do demo)
  const plano = async (nome, baseNome) => {
    const [ja2] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME = ?`, [nome]);
    if (ja2) return ja2.c;
    const [base] = await u.sql(`SELECT CODIGO c, COD_CONTABIL cod FROM ${T('principal', 'plano_financeiro')} WHERE NOME = ? LIMIT 1`, [baseNome]);
    // Código contábil é único: mesmo grupo do plano de origem, com um número livre a partir de 9xx
    const grupo = String(base.cod || '').replace(/\.[^.]*$/, '');
    let cod = '';
    for (let n = 901; n < 999 && !cod; n++) {
      const tentativa = `${grupo}.${n}`;
      const [uso] = await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'plano_financeiro')} WHERE COD_CONTABIL = ?`, [tentativa]);
      if (!uso.q) cod = tentativa;
    }
    return copiar('principal', 'plano_financeiro', 'CODIGO', base.c, { NOME: nome, COD_CONTABIL: cod, SAXWEB_ID: null, PROJURIS_ID: null, IMPORTACAO_ID: null });
  };
  const P = {
    tarifa: await plano('Tarifas do Mercado Livre', 'Tarifas bancárias'),
    frete: await plano('Fretes de envio do Mercado Livre', 'Tarifas bancárias'),
    parcelamento: await plano('Custo do parcelamento sem juros', 'Tarifas bancárias'),
    venda: await plano('Venda de mercadorias no Mercado Livre', 'Venda de mercadorias no balcão'),
    outras: await plano('Outras receitas do Mercado Pago', 'Venda de mercadorias no balcão'),
    devolucao: await plano('Devoluções de vendas do Mercado Livre', 'Tarifas bancárias'),
    desconto: await plano('Descontos de campanhas do Mercado Livre', 'Tarifas bancárias'),
  };
  const [centro] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE NOME = 'Vendas externas' LIMIT 1`);
  const [tipoPix] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE NOME = 'PIX' LIMIT 1`);

  // Pedidos do Mercado Livre (cópia de um pedido do demo), nota (cópia de uma nota) e títulos
  const [pedBase] = await u.sql(`SELECT MIN(CODIGO) c FROM ${T('principal', 'cad_orca')} WHERE FILIAL = ?`, [empresa]);
  const [nfBase] = await u.sql(`SELECT MIN(CODIGO) c FROM ${T('principal', 'cad_nf')} WHERE IFNULL(CANCELADA, 'N') <> 'S'`);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 12`)).map((l) => l.c);
  const cols = (await u.sql("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_nf'", [`${u.PREFIXO}_principal`])).map((x) => x.c);
  let numeroNf = 990100;
  // [pedido, títulos (valores), full, baixado, situação, empresa]
  const PEDIDOS = [
    [101, [200.00]], [102, [149.00]], [103, [300.00]], [104, [120.00]], [105, [250.00]],
    [107, [180.00]], [108, [], true], [109, [64.90], false, true], [110, [64.95, 64.95]], [111, [], false, false, 'CA'],
    [112, [159.00]], [113, [149.99], false, false, null, filial],
  ];
  for (const [i, [n, titulos, full, baixado, situacao, daEmpresa]] of PEDIDOS.entries()) {
    const cliente = clientes[i % clientes.length];
    const emp = daEmpresa || empresa;
    const pedido = await copiar('principal', 'cad_orca', 'CODIGO', pedBase.c, {
      PEDIDO_PARCEIRO_PRECODE: num(n), MARKETPLACE: 'S', MERCADOLIVRE_FULFILLMENT: full ? 'S' : 'N', FILIAL: emp, CLIENTE: cliente, SITUACAO: situacao || 'FI',
    });
    if (!titulos.length) continue;
    const sobreNf = { PEDIDO: pedido, CANCELADA: 'N', FILIAL: emp };
    if (cols.includes('NUMERO')) sobreNf.NUMERO = numeroNf++;
    if (cols.includes('CLIENTE')) sobreNf.CLIENTE = cliente;
    const nota = await copiar('principal', 'cad_nf', 'CODIGO', nfBase.c, sobreNf);
    for (const [p, valor] of titulos.entries()) {
      const venc = u.dia(-12 + p * 30);
      await u.inserir('financeiro', 'ct_receb', [{
        FILIAL: emp, DOCUMENTO: `${DOC}${n}-${p + 1}`, CLIENTE: cliente, VALOR: valor, VENCIMENTO: venc, HISTORICO: `Venda Mercado Livre ${num(n)}`,
        CENTRO_CUSTO: P.venda, DEPART: centro.c, TIPO_RECEBIMENTO: tipoPix.c, COMPETENCIA: `${venc.slice(5, 7)}/${venc.slice(0, 4)}`, DATA_LANCAMENTO: u.dia(-15),
        CHAVE_MVTO: nota, PARCELA: p + 1, VALOR_PAGO: baixado ? valor : 0, DATA_PGTO: baixado ? u.dia(-3) : '0000-00-00', PROVISAO: 'N',
        IMPRESSO: 'N', EM_REMESSA: 'N', PARCIAL: 'N', DESCONTO: 0, JUROS: 0, ACRESCIMO: 0, AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, COD_CAIXA: 0,
      }]);
    }
  }

  // Conta e parâmetros pela API (histórico real em Log de usuário)
  const conta = await u.api('POST', '/conciliacao_marketplace/contas', {
    empresa, numero: NUMERO_CONTA, apelido: 'Loja oficial no Mercado Livre', conta_movimento: mp.c, conta_saque: banco.c, fornecedor: forn.c, tipo_pagamento: tipoPix.c, tolerancia: '0.05',
    empresas_faturamento: filial !== empresa ? [filial] : [],
  });
  const contaId = u.idDe(conta, 'id');
  const t = (pl, extra = {}) => ({ plano: pl, centro: centro.c, ...extra });
  await u.api('PUT', `/conciliacao_marketplace/contas/${contaId}/parametros`, {
    tipos: {
      comissao: t(P.tarifa), frete: t(P.frete), parcelamento: t(P.parcelamento), impostos: t(P.tarifa), cupom: t(P.desconto),
      venda: t(P.venda, { tipo_pagamento: tipoPix.c }), cobranca: t(P.tarifa), credito_avulso: t(P.outras), devolucao: t(P.devolucao), outro: t(P.outras),
    },
  });

  // Relatório fictício em XLSX (o mesmo formato do painel do Mercado Pago)
  const XLSX = require('xlsx');
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, XLSX.utils.aoa_to_sheet(linhasRelatorio((d) => u.dia(d))), 'Sheet0');
  XLSX.writeFile(livro, ARQUIVO);

  await comissoesDaConferencia();
  if (ctx && ctx.contagem) ctx.contagem['Conciliação marketplace'] = `${PEDIDOS.length} pedidos, conta ${NUMERO_CONTA}`;
  return PEDIDOS.length;
}

module.exports = { copiar, gerar, linhasRelatorio, NUMERO_CONTA, ARQUIVO, num };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    if (process.argv.includes('--so-csv')) {
      // Gera o CSV fixo dos testes (datas de outubro de 2026)
      const base = new Date('2026-10-21T12:00:00');
      const datas = (d) => { const x = new Date(base.getTime() + d * 86400000); return x.toISOString().slice(0, 10); };
      const csv = linhasRelatorio(datas).map((l) => l.map((c) => (/[",;\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\n');
      fs.writeFileSync(path.join(__dirname, '..', '..', 'test', 'marketplace', 'dados', 'liberacoes_pt_ficticio.csv'), `${csv}\n`);
      console.log('CSV dos testes gravado');
      return;
    }
    if (process.argv.includes('--comissoes')) { // só a conferência das comissões, sem mexer nos pedidos
      await comissoesDaConferencia();
      console.log('Comissões dos pedidos do Mercado Livre e parâmetro da conferência gravados');
      return;
    }
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`Conciliação marketplace: ${qtd} pedidos do Mercado Livre e o arquivo ${path.basename(ARQUIVO)}`);
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
