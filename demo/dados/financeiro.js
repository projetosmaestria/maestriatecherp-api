// Financeiro: ajustes no catálogo de bancos, contas movimento e plano financeiro (pela API, com auditoria);
// contas a pagar/receber, lançamentos de conta e baixas (por SQL — não há endpoint de inclusão), o extrato
// OFX de exemplo coerente com esses lançamentos e, se as tabelas existirem, variáveis e modelos de DRE.
const fs = require('fs');
const path = require('path');
const u = require('./util');

// [código, descrição, tipo O/T, tipo_conta A/P/R, receita/despesa]
const PLANO = [
  ['01', 'Receitas', 'T', 'R', 'R'],
  ['01.01', 'Receitas operacionais', 'T', 'R', 'R'],
  ['01.01.001', 'Venda de mercadorias no balcão', 'O', 'R', 'R'], ['01.01.002', 'Venda para construtoras', 'O', 'R', 'R'],
  ['01.01.003', 'Venda pelo site', 'O', 'R', 'R'], ['01.01.004', 'Taxa de entrega', 'O', 'R', 'R'],
  ['01.02', 'Receitas financeiras', 'T', 'R', 'R'],
  ['01.02.001', 'Juros recebidos', 'O', 'R', 'R'], ['01.02.002', 'Descontos obtidos', 'O', 'R', 'R'], ['01.02.003', 'Rendimento de aplicações', 'O', 'R', 'R'],
  ['02', 'Custos', 'T', 'R', 'D'],
  ['02.01', 'Custo das mercadorias', 'T', 'R', 'D'],
  ['02.01.001', 'Compra de mercadorias para revenda', 'O', 'R', 'D'], ['02.01.002', 'Frete sobre compras', 'O', 'R', 'D'],
  ['03', 'Despesas operacionais', 'T', 'R', 'D'],
  ['03.01', 'Despesas com pessoal', 'T', 'R', 'D'],
  ['03.01.001', 'Salários', 'O', 'R', 'D'], ['03.01.002', 'Encargos sociais (INSS e FGTS)', 'O', 'R', 'D'],
  ['03.01.003', 'Vale-transporte e alimentação', 'O', 'R', 'D'], ['03.01.004', 'Comissões de vendedores', 'O', 'R', 'D'],
  ['03.02', 'Despesas administrativas', 'T', 'R', 'D'],
  ['03.02.001', 'Aluguel', 'O', 'R', 'D'], ['03.02.002', 'Energia elétrica', 'O', 'R', 'D'], ['03.02.003', 'Telefone e internet', 'O', 'R', 'D'],
  ['03.02.004', 'Honorários contábeis', 'O', 'R', 'D'], ['03.02.005', 'Material de escritório', 'O', 'R', 'D'], ['03.02.006', 'Seguros', 'O', 'R', 'D'],
  ['03.03', 'Despesas com veículos', 'T', 'R', 'D'],
  ['03.03.001', 'Combustível', 'O', 'R', 'D'], ['03.03.002', 'Manutenção de veículos', 'O', 'R', 'D'], ['03.03.003', 'IPVA e licenciamento', 'O', 'R', 'D'],
  ['03.04', 'Despesas comerciais', 'T', 'R', 'D'],
  ['03.04.001', 'Propaganda e marketing', 'O', 'R', 'D'], ['03.04.002', 'Taxas de cartão', 'O', 'R', 'D'],
  ['03.05', 'Despesas financeiras', 'T', 'R', 'D'],
  ['03.05.001', 'Tarifas bancárias', 'O', 'R', 'D'], ['03.05.002', 'Juros pagos', 'O', 'R', 'D'],
  ['04', 'Impostos', 'T', 'R', 'D'],
  ['04.01', 'Impostos sobre vendas', 'T', 'R', 'D'], ['04.01.001', 'Simples Nacional', 'O', 'R', 'D'],
  ['05', 'Movimentações entre contas', 'T', 'A', ''], ['05.01', 'Transferências entre contas', 'O', 'A', ''],
];

// [nome, tipo, banco, agência, conta, titular, ativa]
const CONTAS = [
  ['Caixa da loja', 'C', null, '', '', '', 'S'], ['Caixa das entregas', 'C', null, '', '', '', 'S'], ['Cofre', 'C', null, '', '', '', 'S'],
  ['Banco do Brasil - conta corrente', 'B', '001-9', '3456-7', '45678-9', 'Comercial Exemplo Ltda', 'S'],
  ['Sicredi - conta corrente', 'B', '748-X', '0812', '12345-6', 'Comercial Exemplo Ltda', 'S'],
  ['Caixa Econômica - conta corrente', 'B', '104-X', '1980', '00098765-4', 'Comercial Exemplo Ltda', 'S'],
  ['Itaú - conta corrente', 'B', '341-7', '7788', '23456-1', 'Comercial Exemplo Ltda', 'S'],
  ['Bradesco - conta corrente', 'B', '237-2', '2211-3', '0076543-2', 'Comercial Exemplo Ltda', 'S'],
  ['Banco Inter - conta digital', 'B', '077-9', '0001', '9876543-0', 'Comercial Exemplo Ltda', 'S'],
  ['Sicoob - conta corrente', 'B', '756-0', '4321', '55667-8', 'Comercial Exemplo Ltda', 'S'],
  ['Santander - conta antiga', 'B', '033-7', '1122', '13000456-7', 'Comercial Exemplo Ltda', 'N'],
  ['Aplicação automática BB', 'F', '001-9', '3456-7', '45678-9', 'Comercial Exemplo Ltda', 'S'],
  ['Cartões a receber', 'F', null, '', '', '', 'S'],
  ['Cheques a depositar', 'F', null, '', '', '', 'N'],
  ['Transferências entre contas', 'T', null, '', '', '', 'S'],
];

const r2 = (v) => Math.round(v * 100) / 100;

async function gerar(ctx) {
  const id = { plano: {}, conta: [] };
  const clientes = ctx.pessoas.cliente.map((c) => c.codigo);
  const fornecedores = ctx.pessoas.fornecedor.map((f) => f.codigo);

  // Bancos: o catálogo FEBRABAN já vem copiado; algumas alterações para o histórico
  await u.api('PUT', `/banco/${encodeURIComponent('002-7')}`, { ativo: 'N' }, { tolerar: true });
  await u.api('PUT', `/banco/${encodeURIComponent('077-9')}`, { nome: 'BANCO INTER S.A.' }, { tolerar: true });
  await u.api('PUT', `/banco/${encodeURIComponent('756-0')}`, { nome: 'BANCO COOPERATIVO SICOOB S.A.' }, { tolerar: true });

  // Formas de pagamento: uma cadastrada e alterada pela API (histórico real) e uma usada como padrão de clientes
  // (exclusão bloqueada por uso)
  const cartao = await u.api('POST', '/forma_pagamento/', {
    descricao: 'Cartão em 3x', num_parcelas: 3, dias_entrada: 30, intervalo: 30, acrescimo: 0, desconto: 0, desc_maximo: 5, site: 'S',
    taxas: [{ tipo_rec: 4, taxa: 3.49 }],
  }, { tolerar: true });
  if (cartao && cartao.codigo) {
    await u.api('PUT', `/forma_pagamento/${cartao.codigo}`, { acrescimo: 1.5, taxas: [{ tipo_rec: 4, taxa: 3.99 }] }, { tolerar: true });
    await u.api('PUT', `/forma_pagamento/${cartao.codigo}`, { descricao: 'Cartão de crédito em 3x', codigo_externo: 'CC3X' }, { tolerar: true });
  }
  await u.sql(`UPDATE ${u.T('publico', 'cad_clie')} SET FORMA_PAGAMENTO_PADRAO_ID = 2 WHERE CODIGO IN (?)`, [clientes.slice(0, 8)]);

  // Plano financeiro
  for (const [cod, nome, tipo, tipoConta, rd] of PLANO) {
    const r = await u.api('POST', '/plano_financeiro', { cod_contabil: cod, nome, tipo, tipo_conta: tipoConta, receita_despesa: rd, plano_contas: 'P', ativo: 'S', total_result: 'S', cod_relacional: '' });
    id.plano[cod] = u.idDe(r);
  }
  await u.api('PUT', `/plano_financeiro/${id.plano['03.02.004']}`, { nome: 'Honorários contábeis e jurídicos' });
  await u.api('PUT', `/plano_financeiro/${id.plano['01.01.003']}`, { nome: 'Venda pelo site e marketplaces' });
  await u.api('PUT', `/plano_financeiro/${id.plano['03.02.005']}`, { ativo: 'N' });
  // Transações passam a apontar para o plano de contas
  const venda = id.plano['01.01.001']; const compra = id.plano['02.01.001'];
  await u.sql(`UPDATE ${u.T('principal', 'transacoes')} SET CENTRO_CUSTO = IF(ENT_SAI = 'S', ?, ?)`, [venda, compra]);

  // Contas movimento. Se a API não conseguir gravar (ex.: o model tem colunas OPEN_FINANCE que ainda não
  // existem na tabela de origem), grava por SQL para a conciliação ter as contas, e avisa.
  let porSql = false;
  for (const [nome, tipo, banco, agencia, conta, titular, ativa] of CONTAS) {
    const corpo = {
      filial: ctx.empresa, nome, tipo_conta: tipo, banco: banco || '000-0', agencia, conta, titular, ativo: ativa, ativa,
      // O model exige estes campos (a tela não os envia — ver README, "Problemas conhecidos")
      saldo_sistema: 0, saldo_conciliado: 0, impressora: 0, sexto_oitavo: 'S', condensado: 'N', negrito: 'N', id_interna: 0,
    };
    const r = porSql ? null : await u.api('POST', '/contas_movimento', corpo, { tolerar: true });
    if (r) { id.conta.push(u.idDe(r)); continue; }
    porSql = true;
    id.conta.push(await u.inserir('financeiro', 'ct_mvto', [{ FILIAL: ctx.empresa, NOME: nome, BANCO: corpo.banco, AGENCIA: agencia, CONTA: conta, TITULAR: titular, TIPO_CONTA: tipo, SALDO_SISTEMA: 0, SALDO_CONCILIADO: 0, IMPRESSORA: 0, SEXTO_OITAVO: 'S', CONDENSADO: 'N', NEGRITO: 'N', ID_INTERNA: 0, ATIVA: ativa }]));
  }
  if (porSql) {
    for (let k = u.falhas.length - 1; k >= 0; k--) if (u.falhas[k].startsWith('POST /contas_movimento')) u.falhas.splice(k, 1);
    ctx.avisos.push('Contas movimento gravadas por SQL (sem histórico): a API não grava em ct_mvto porque a tabela não tem as colunas OPEN_FINANCE/OPENFINANCE_HASH/OPENFINANCE_ID do model');
  } else {
    await u.api('PUT', `/contas_movimento/${id.conta[4]}`, { agencia: '0812', conta: '12345-6', titular: 'Comercial Exemplo Ltda - matriz' });
    await u.api('PUT', `/contas_movimento/${id.conta[13]}`, { ativa: 'N', ativo: 'N' });
  }
  const BB = id.conta[3]; const SICREDI = id.conta[4]; const CAIXA = id.conta[0];
  await u.sql(`UPDATE ${u.T('financeiro', 'ct_mvto')} SET BANKID = '001', BRANCHID = '3456-7', ACCTID = '45678-9' WHERE CODIGO = ?`, [BB]);

  // ---------- títulos, lançamentos e baixas (SQL) ----------
  let doc = 4100;
  const receber = []; const pagar = []; const lanc = []; const vinculos = [];
  const novoLanc = (l) => { lanc.push({ CONCILIADO: 'N', DATA_CONCILIACAO: '0000-00-00', LANCAMENTO_DIRETO: 'N', ID_PROJETO: 0, ID_ATIVIDADE: 0, LIG_ID_CENTROCUSTO: 1, DEPART: 0, ...l }); return lanc.length; };
  // Contas a receber: 45 títulos (vencidos pagos, recentes pagos sem conciliar, em aberto)
  for (let i = 0; i < 45; i++) {
    const venc = u.dia(u.inteiro(-75, 40));
    const valor = r2(u.inteiro(80, 4800) + u.inteiro(0, 99) / 100);
    const parcela = u.chance(0.4) ? `${u.inteiro(1, 3)}/3` : '1/1';
    const t = { FILIAL: 1, DOCUMENTO: `${doc++}-${parcela.split('/')[0]}`, CLIENTE: u.escolher(clientes), VALOR: valor, VENCIMENTO: venc, HISTORICO: `Venda de mercadorias - pedido ${7000 + i}`, CENTRO_CUSTO: id.plano[u.escolher(['01.01.001', '01.01.001', '01.01.002', '01.01.003'])], DEPART: 1, VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', TIPO_RECEBIMENTO: u.escolher([2, 2, 3, 4]), VENDEDOR: u.escolher([1, 2]), DATA_LANCAMENTO: u.dia(-90 + i), PARCELA: parcela, COMPETENCIA: venc.slice(0, 7) + '-01' };
    receber.push(t);
    const pago = venc < u.dia(-3) ? u.chance(0.85) : false;
    if (pago) {
      const dataPg = venc;
      t.VALOR_PAGO = valor; t.DATA_PGTO = dataPg;
      const conta = t.TIPO_RECEBIMENTO === 4 ? id.conta[12] : u.chance(0.7) ? BB : SICREDI;
      const conc = dataPg < u.dia(-10);
      const n = novoLanc({ CONTA: conta, DATA_MVTO: dataPg, CREDITO_DEBITO: 'C', VALOR: valor, HISTORICO: `Recebimento doc. ${t.DOCUMENTO}`, CENTRO_CUSTO: t.CENTRO_CUSTO, CONCILIADO: conc ? 'S' : 'N', DATA_CONCILIACAO: conc ? dataPg : '0000-00-00', COMPETENCIA: t.COMPETENCIA });
      vinculos.push({ tipo: 'R', titulo: receber.length, lanc: n });
    }
  }
  // Contas a pagar: 35 títulos
  const despesas = [['02.01.001', 'Compra de mercadorias - NF'], ['02.01.002', 'Frete - CT-e'], ['03.02.001', 'Aluguel do galpão'], ['03.02.002', 'Energia elétrica'],
    ['03.02.003', 'Internet e telefonia'], ['03.02.004', 'Honorários contábeis'], ['03.03.001', 'Combustível da frota'], ['03.03.002', 'Manutenção do caminhão'],
    ['03.04.001', 'Anúncios e panfletos'], ['03.02.006', 'Seguro do estoque'], ['04.01.001', 'DAS - Simples Nacional']];
  for (let i = 0; i < 35; i++) {
    const [plano, hist] = i < 14 ? despesas[0] : u.escolher(despesas);
    const venc = u.dia(u.inteiro(-70, 35));
    const valor = r2(plano === '02.01.001' ? u.inteiro(900, 18000) : u.inteiro(90, 3500) + u.inteiro(0, 99) / 100);
    const forn = plano === '02.01.001' ? u.escolher(fornecedores.slice(0, 17)) : plano === '02.01.002' ? fornecedores[18] : plano === '03.02.004' ? fornecedores[20] : plano === '03.02.002' ? fornecedores[21] : plano === '03.02.003' ? fornecedores[22] : plano === '03.03.001' ? fornecedores[23] : plano === '03.02.006' ? fornecedores[27] : u.escolher(fornecedores);
    const t = { FILIAL: 1, DOCUMENTO: `${u.inteiro(10000, 99999)}/${u.inteiro(1, 3)}`, FORNECEDOR: forn, COMPRADOR: 3, VALOR: valor, VENCIMENTO: venc, HISTORICO: `${hist} ${u.inteiro(1000, 9999)}`, CENTRO_CUSTO: id.plano[plano], DEPART: 3, VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', DATA_LANCAMENTO: u.dia(-80 + i), PARCELA: '1/1', TIPO_PAGAMENTO: u.escolher([2, 3, 6]), COMPETENCIA: venc.slice(0, 7) + '-01', LIBERADO_PAGAMENTO: 'S' };
    pagar.push(t);
    if (venc < u.dia(-2) && u.chance(0.85)) {
      t.VALOR_PAGO = valor; t.DATA_PGTO = venc;
      const conc = venc < u.dia(-10);
      const n = novoLanc({ CONTA: u.chance(0.75) ? BB : SICREDI, DATA_MVTO: venc, CREDITO_DEBITO: 'D', VALOR: valor, HISTORICO: `Pagamento doc. ${t.DOCUMENTO}`, CENTRO_CUSTO: t.CENTRO_CUSTO, CONCILIADO: conc ? 'S' : 'N', DATA_CONCILIACAO: conc ? venc : '0000-00-00', COMPETENCIA: t.COMPETENCIA, LIG_ID_CENTROCUSTO: 3 });
      vinculos.push({ tipo: 'P', titulo: pagar.length, lanc: n });
    }
  }
  // Lançamentos diretos: tarifas, transferências, sangrias do caixa, rendimentos
  for (let m = -2; m <= 0; m++) {
    const base = u.dia(m * 30);
    const ini = base.slice(0, 8) + '05';
    if (ini > u.dia(0)) continue;
    const tarifa = novoLanc({ CONTA: BB, DATA_MVTO: ini, CREDITO_DEBITO: 'D', VALOR: 89.9, HISTORICO: 'Tarifa de pacote de serviços', CENTRO_CUSTO: id.plano['03.05.001'], LANCAMENTO_DIRETO: 'S', CONCILIADO: m < 0 ? 'S' : 'N', DATA_CONCILIACAO: m < 0 ? ini : '0000-00-00', COMPETENCIA: ini.slice(0, 8) + '01' });
    void tarifa;
    const d10 = base.slice(0, 8) + '10';
    if (d10 <= u.dia(0)) {
      novoLanc({ CONTA: CAIXA, DATA_MVTO: d10, CREDITO_DEBITO: 'D', VALOR: 3500, HISTORICO: 'Depósito do caixa no Banco do Brasil', CENTRO_CUSTO: id.plano['05.01'], LANCAMENTO_DIRETO: 'S', CONCILIADO: 'S', DATA_CONCILIACAO: d10, COMPETENCIA: d10.slice(0, 8) + '01' });
      novoLanc({ CONTA: BB, DATA_MVTO: d10, CREDITO_DEBITO: 'C', VALOR: 3500, HISTORICO: 'Depósito do caixa da loja', CENTRO_CUSTO: id.plano['05.01'], LANCAMENTO_DIRETO: 'S', CONCILIADO: m < 0 ? 'S' : 'N', DATA_CONCILIACAO: m < 0 ? d10 : '0000-00-00', COMPETENCIA: d10.slice(0, 8) + '01' });
    }
    const d28 = base.slice(0, 8) + '28';
    if (d28 <= u.dia(0)) novoLanc({ CONTA: id.conta[11], DATA_MVTO: d28, CREDITO_DEBITO: 'C', VALOR: r2(150 + u.inteiro(0, 9000) / 100), HISTORICO: 'Rendimento da aplicação automática', CENTRO_CUSTO: id.plano['01.02.003'], LANCAMENTO_DIRETO: 'S', CONCILIADO: 'S', DATA_CONCILIACAO: d28, COMPETENCIA: d28.slice(0, 8) + '01' });
  }
  for (let i = 0; i < 6; i++) {
    const d = u.dia(-i * 4);
    novoLanc({ CONTA: CAIXA, DATA_MVTO: d, CREDITO_DEBITO: 'C', VALOR: r2(u.inteiro(600, 2800) + u.inteiro(0, 99) / 100), HISTORICO: 'Vendas à vista no balcão', CENTRO_CUSTO: id.plano['01.01.001'], LANCAMENTO_DIRETO: 'S', CONCILIADO: i > 2 ? 'S' : 'N', DATA_CONCILIACAO: i > 2 ? d : '0000-00-00', COMPETENCIA: d.slice(0, 8) + '01' });
  }

  const idReceb = await u.inserir('financeiro', 'ct_receb', receber);
  const idPagar = await u.inserir('financeiro', 'ct_pagar', pagar);
  const idLanc = await u.inserir('financeiro', 'mv_conta', lanc);
  await u.inserir('financeiro', 'contas_mvtos', vinculos.map((v) => ({ CT_PAGAR_RECEB: (v.tipo === 'R' ? idReceb : idPagar) + v.titulo - 1, MVTO_CONTA: idLanc + v.lanc - 1, PAGAR_RECEB: v.tipo, COD_BAIXA: 0 })));
  // Saldos das contas pelos lançamentos
  await u.sql(`UPDATE ${u.T('financeiro', 'ct_mvto')} c SET
      SALDO_SISTEMA = (SELECT COALESCE(SUM(IF(m.CREDITO_DEBITO = 'C', m.VALOR, -m.VALOR)), 0) FROM ${u.T('financeiro', 'mv_conta')} m WHERE m.CONTA = c.CODIGO),
      SALDO_CONCILIADO = (SELECT COALESCE(SUM(IF(m.CREDITO_DEBITO = 'C', m.VALOR, -m.VALOR)), 0) FROM ${u.T('financeiro', 'mv_conta')} m WHERE m.CONTA = c.CODIGO AND m.CONCILIADO = 'S')`);

  // ---------- extrato OFX de exemplo (conta do Banco do Brasil) ----------
  const inicio = u.dia(-14); const fim = u.dia(-1);
  const transacoes = [];
  // Lançamentos ainda não conciliados da conta: aparecem no extrato com a mesma data e valor
  lanc.forEach((l) => { if (l.CONTA === BB && l.CONCILIADO === 'N' && l.DATA_MVTO >= inicio && l.DATA_MVTO <= fim) transacoes.push({ data: l.DATA_MVTO, valor: l.CREDITO_DEBITO === 'C' ? l.VALOR : -l.VALOR, memo: l.CREDITO_DEBITO === 'C' ? `PIX RECEBIDO - ${l.HISTORICO.toUpperCase()}` : `PAGAMENTO DE BOLETO - ${l.HISTORICO.toUpperCase()}` }); });
  // Títulos em aberto que o cliente pagou mas ainda não foram baixados no sistema
  receber.filter((t) => !t.VALOR_PAGO && t.VENCIMENTO >= inicio && t.VENCIMENTO <= fim).slice(0, 4)
    .forEach((t) => transacoes.push({ data: t.VENCIMENTO, valor: t.VALOR, memo: `LIQUIDACAO DE COBRANCA ${t.DOCUMENTO}` }));
  pagar.filter((t) => !t.VALOR_PAGO && t.VENCIMENTO >= inicio && t.VENCIMENTO <= fim).slice(0, 2)
    .forEach((t) => transacoes.push({ data: t.VENCIMENTO, valor: -t.VALOR, memo: `PAGTO TITULO ${t.DOCUMENTO}` }));
  // Movimentos só do banco (sem lançamento no sistema)
  transacoes.push({ data: u.dia(-6), valor: -12.5, memo: 'TARIFA PIX ENVIADO' });
  transacoes.push({ data: u.dia(-4), valor: -45.0, memo: 'TARIFA EMISSAO DE BOLETOS' });
  transacoes.push({ data: u.dia(-2), valor: 18.37, memo: 'RENDIMENTO POUPANCA EMPRESARIAL' });
  transacoes.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  const ofxData = (d) => d.replace(/-/g, '') + '120000[-3:BRT]';
  const saldo = r2(25000 + transacoes.reduce((s, t) => s + t.valor, 0));
  const linhas = transacoes.map((t, i) => [
    '<STMTTRN>', `<TRNTYPE>${t.valor < 0 ? 'DEBIT' : 'CREDIT'}`, `<DTPOSTED>${ofxData(t.data)}`, `<TRNAMT>${t.valor.toFixed(2)}`,
    `<FITID>DEMO${t.data.replace(/-/g, '')}${String(i + 1).padStart(3, '0')}`, `<CHECKNUM>${String(100000 + i)}`, `<MEMO>${t.memo.slice(0, 60)}`, '</STMTTRN>',
  ].join('\r\n')).join('\r\n');
  const ofx = [
    'OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:USASCII', 'CHARSET:1252', 'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE', '',
    '<OFX>', '<SIGNONMSGSRSV1>', '<SONRS>', '<STATUS>', '<CODE>0', '<SEVERITY>INFO', '</STATUS>', `<DTSERVER>${ofxData(u.dia(0))}`, '<LANGUAGE>POR', '</SONRS>', '</SIGNONMSGSRSV1>',
    '<BANKMSGSRSV1>', '<STMTTRNRS>', '<TRNUID>1', '<STATUS>', '<CODE>0', '<SEVERITY>INFO', '</STATUS>', '<STMTRS>', '<CURDEF>BRL',
    '<BANKACCTFROM>', '<BANKID>001', '<BRANCHID>3456-7', '<ACCTID>45678-9', '<ACCTTYPE>CHECKING', '</BANKACCTFROM>',
    '<BANKTRANLIST>', `<DTSTART>${ofxData(inicio)}`, `<DTEND>${ofxData(fim)}`, linhas, '</BANKTRANLIST>',
    '<LEDGERBAL>', `<BALAMT>${saldo.toFixed(2)}`, `<DTASOF>${ofxData(fim)}`, '</LEDGERBAL>', '</STMTRS>', '</STMTTRNRS>', '</BANKMSGSRSV1>', '</OFX>', '',
  ].join('\r\n');
  fs.writeFileSync(path.join(__dirname, '..', 'extrato_exemplo.ofx'), ofx);

  // ---------- DRE (só se as tabelas já existirem no banco) ----------
  let dre = 'tabelas do DRE ausentes — ignorado';
  if (await u.existeTabela('financeiro', 'dre_variavel') && await u.existeTabela('financeiro', 'dre_modelo')) {
    const vars = [['Custo das mercadorias vendidas (CMV)', 'cmv', 'Custo médio dos produtos vendidos no período'], ['Estoque inicial', 'estoque_inicial', 'Valor do estoque no primeiro dia do período'],
      ['Estoque final', 'estoque_final', 'Valor do estoque no último dia do período'], ['Devoluções de vendas', 'devolucoes', 'Total das notas de devolução de clientes'],
      ['Impostos sobre vendas', 'impostos_vendas', 'ICMS, PIS e COFINS destacados nas vendas'], ['Depreciação', 'depreciacao', 'Depreciação mensal do imobilizado'],
      ['Pró-labore dos sócios', 'pro_labore', 'Retirada mensal dos sócios'], ['Provisão de férias e 13º', 'provisao_ferias', 'Provisão mensal sobre a folha'],
      ['Comissões a pagar', 'comissoes', 'Comissões apuradas dos vendedores'], ['Fretes sobre vendas', 'fretes_vendas', 'Custo das entregas aos clientes'],
      ['Perdas e quebras de estoque', 'perdas_estoque', 'Ajustes negativos de inventário'], ['Bonificações concedidas', 'bonificacoes', 'Mercadorias entregues em bonificação'],
      ['Juros de financiamento', 'juros_financiamento', 'Juros do financiamento do caminhão'], ['Receitas de serviços', 'receitas_servicos', 'Cortes, montagem e entrega'],
      ['Meta de faturamento', 'meta_faturamento', 'Meta mensal definida pela diretoria']];
    const idVar = [];
    for (const [i, [nome, identificador, descricao]] of vars.entries()) {
      const r = await u.api('POST', '/dre_variavel', { nome, identificador, descricao, ativo: i === 14 ? 'N' : 'S' }, { tolerar: true });
      idVar.push(u.idDe(r));
    }
    if (idVar[5]) await u.api('PUT', `/dre_variavel/${idVar[5]}`, { nome: 'Depreciação do imobilizado', identificador: 'depreciacao', descricao: 'Depreciação mensal de veículos e equipamentos', ativo: 'S' }, { tolerar: true });
    const contas = (prefixo) => PLANO.filter(([c, , t]) => t === 'O' && c.startsWith(prefixo)).map(([c]) => c);
    const modelos = [
      ['DRE gerencial mensal', 'Resultado do mês por grupo de contas', [
        { nome: 'Receita bruta', tipo: 'contas', sinal: '+', contas: contas('01.01'), destaque: 'S' },
        { nome: 'Impostos sobre vendas', tipo: 'contas', sinal: '-', contas: contas('04') },
        { nome: 'Receita líquida', tipo: 'formula', sinal: '+', destaque: 'S', formula: [{ bloco_ordem: 1, operador: '+' }, { bloco_ordem: 2, operador: '-' }] },
        { nome: 'CMV', tipo: 'variavel', sinal: '-', variavel_id: idVar[0] },
        { nome: 'Lucro bruto', tipo: 'formula', sinal: '+', destaque: 'S', formula: [{ bloco_ordem: 3, operador: '+' }, { bloco_ordem: 4, operador: '-' }] },
        { nome: 'Despesas com pessoal', tipo: 'contas', sinal: '-', contas: contas('03.01') },
        { nome: 'Despesas administrativas', tipo: 'contas', sinal: '-', contas: contas('03.02') },
        { nome: 'Despesas com veículos', tipo: 'contas', sinal: '-', contas: contas('03.03') },
        { nome: 'Resultado operacional', tipo: 'formula', sinal: '+', destaque: 'S', formula: [{ bloco_ordem: 5, operador: '+' }, { bloco_ordem: 6, operador: '-' }, { bloco_ordem: 7, operador: '-' }, { bloco_ordem: 8, operador: '-' }] },
      ]],
      ['DRE simplificado', 'Receitas menos despesas, sem CMV', [
        { nome: 'Receitas', tipo: 'contas', sinal: '+', contas: contas('01'), destaque: 'S' },
        { nome: 'Despesas', tipo: 'contas', sinal: '-', contas: [...contas('02'), ...contas('03'), ...contas('04')] },
        { nome: 'Resultado', tipo: 'formula', sinal: '+', destaque: 'S', formula: [{ bloco_ordem: 1, operador: '+' }, { bloco_ordem: 2, operador: '-' }] },
      ]],
      ['DRE para a contabilidade', 'Modelo no formato pedido pelo escritório contábil', [
        { nome: 'Receita operacional bruta', tipo: 'contas', sinal: '+', contas: contas('01.01'), destaque: 'S' },
        { nome: 'Deduções', tipo: 'variavel', sinal: '-', variavel_id: idVar[4] },
        { nome: 'Custo das mercadorias', tipo: 'contas', sinal: '-', contas: contas('02') },
        { nome: 'Despesas operacionais', tipo: 'contas', sinal: '-', contas: contas('03') },
        { nome: 'Lucro antes dos impostos', tipo: 'formula', sinal: '+', destaque: 'S', formula: [1, 2, 3, 4].map((o) => ({ bloco_ordem: o, operador: o === 1 ? '+' : '-' })) },
      ]],
    ];
    const idMod = [];
    for (const [i, [nome, descricao, blocos]] of modelos.entries()) {
      const r = await u.api('POST', '/dre_modelo', { nome, descricao, ativo: 'S', blocos: blocos.map((b, k) => ({ ordem: k + 1, ...b })) }, { tolerar: true });
      idMod.push(u.idDe(r));
      void i;
    }
    if (idMod[1]) await u.api('PUT', `/dre_modelo/${idMod[1]}`, { nome: 'DRE simplificado (caixa)', descricao: 'Receitas menos despesas, sem CMV', ativo: 'N', blocos: modelos[1][2].map((b, k) => ({ ordem: k + 1, ...b })) }, { tolerar: true });
    dre = `${vars.length} variáveis e ${modelos.length} modelos`;
    Object.assign(ctx.contagem, { dre_variaveis: vars.length, dre_modelos: modelos.length });
  } else {
    ctx.avisos.push('DRE: tabelas dre_variavel/dre_modelo não existem no banco de origem — variáveis e modelos não gerados');
  }

  ctx.financeiro = id;
  Object.assign(ctx.contagem, {
    bancos: '322 (catálogo FEBRABAN)', contas_movimento: CONTAS.length, plano_financeiro: PLANO.length,
    contas_receber: receber.length, contas_pagar: pagar.length, lancamentos_conta: lanc.length, extrato_ofx: `${transacoes.length} transações`,
  });
  void dre;
}

module.exports = { gerar };
