// Compras: histórico de notas fiscais de entrada (últimos 9 meses), saídas por requisição e orçamentos de
// compra em aberto para a tela de aprovação do aplicativo. Tudo fictício. Lê fornecedores, produtos e
// colaboradores do próprio banco demo, então pode rodar sozinho (node demo/dados/compras.js).
const u = require('./util');

const DIA = 86400000;
const dataIso = (d) => new Date(d).toISOString().slice(0, 10);
const diasAtras = (n) => dataIso(Date.now() - n * DIA);

// [produto, fornecedor habitual, preço base, quantidade base, intervalo médio de compra (dias), consumo por semana]
const ITENS = [
  [1, 1, 38.9, 100, 21, 30],     // Cimento CP II-E 32 50 kg — Cimentex
  [9, 2, 22.4, 40, 30, 9],       // Tubo PVC soldável 25 mm — Hidrotec
  [11, 2, 1.85, 200, 30, 45],    // Joelho PVC 90° 25 mm — Hidrotec
  [14, 4, 289.0, 10, 45, 2],     // Cabo PP 2 x 2,5 mm² — Brilho Elétrica
  [15, 4, 46.5, 20, 40, 4],      // Disjuntor DIN bipolar 32 A — Brilho Elétrica
  [25, 3, 84.9, 12, 35, 3],      // Esmalte sintético 3,6 L — Tintas Aurora
  [41, 3, 109.9, 20, 28, 5],     // Tinta acrílica premium 3,6 L — Tintas Aurora
  [29, 5, 17.8, 50, 25, 14],     // Prego 17 x 27 — Ferrabrás
  [23, 11, 259.0, 3, 90, 0.3],   // Esmerilhadeira 4.1/2" — Fixapro
];

// Variação determinística (o demo sai igual a cada geração)
const variar = (base, k, faixa) => base * (1 + faixa * Math.sin(k * 1.7 + base));

// Orçamentos em aberto: [fornecedor, dias desde o cadastro, observação, itens [produto, quantidade, preço]]
const ORCAMENTOS = [
  [7, 2, 'Fornecedor novo com preço menor no cimento; confirmar prazo de entrega.', [[1, 120, 34.9], [2, 60, 27.5]]],
  [2, 3, '', [[9, 40, 23.6], [11, 200, 1.92]]],
  [4, 1, 'Pedido para a obra do Residencial Ipê — cliente pediu urgência.', [[14, 30, 318.0], [15, 20, 48.9]]],
  [3, 5, '', [[25, 12, 82.5], [41, 20, 129.9], [26, 6, 95.0]]],
  [11, 8, '', [[23, 2, 239.0], [24, 1, 529.0]]],
  [6, 4, 'Cotação feita por telefone com o vendedor.', [[29, 80, 16.9], [30, 10, 12.4]]],
];

async function gerar() {
  const T = u.T;
  const [transacao] = await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'transacoes')} WHERE ENT_SAI = 'E' AND GERA_FINANCEIRO = 'S' ORDER BY CODIGO LIMIT 1`);
  const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`);
  const comprador = 3; // Rafael Tavares Lima (compras)
  if (!transacao || !serie) return console.warn('compras: sem transação de entrada ou série; nada gerado');
  let numero = 7001;

  // Histórico de compras (uma nota por compra) e saídas por requisição
  for (const [k, [produto, fornecedor, preco, qtde, intervalo, consumo]] of ITENS.entries()) {
    for (let dias = 270 - (k * 7) % intervalo, n = 0; dias > 15; dias -= Math.round(variar(intervalo, n, 0.25)), n++) {
      const data = diasAtras(dias);
      // A cada 4 compras, uma foi feita em outro fornecedor
      const forn = n % 4 === 3 ? ((fornecedor + 5) % 12) + 1 : fornecedor;
      const quantidade = Math.max(1, Math.round(variar(qtde, n + k, 0.35)));
      const unitario = Math.round(variar(preco, n * 3 + k, 0.08) * 100) / 100;
      const total = Math.round(quantidade * unitario * 100) / 100;
      const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = ?, SERIE = ?, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'F',
          CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N',
          TOTAL_PRODUTOS = ?, TOTAL_NF = ?, VAL_PROD_MANIP = ?, VEND1 = ?, OBSERVACOES = ''`,
        [transacao.FILIAL, serie.CODIGO, numero++, transacao.CODIGO, forn, data, dataIso(Date.parse(data) + 2 * DIA), data, total, total, total, comprador]);
      await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} SET CHAVE_MVTO = ?, ITEM = 1, TIPO = 'F', ENT_SAI = 'E', PRODUTO = ?,
          UNIDADE = 'UN', CFOP = '1.102', QUANTIDADE = ?, VALOR_UNITARIO = ?, TOTAL = ?, SETOR = 1, DATA_MVTO = ?, MOV_SALDO = 'N'`,
        [r.insertId, produto, quantidade, unitario, total, data]);
    }
    // Requisições de saída semanais nos últimos 6 meses
    if (consumo > 0) {
      for (let semana = 26; semana >= 1; semana--) {
        const quantidade = Math.max(0, Math.round(variar(consumo, semana + k, 0.5)));
        if (!quantidade) continue;
        await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} SET CHAVE_MVTO = 0, ITEM = 1, TIPO = 'Q', ENT_SAI = 'S', PRODUTO = ?,
            UNIDADE = 'UN', QUANTIDADE = ?, VALOR_UNITARIO = 0, TOTAL = 0, SETOR = 1, DATA_MVTO = ?, MOV_SALDO = 'N'`,
          [produto, quantidade, diasAtras(semana * 7)]);
      }
    }
  }

  // Orçamentos de compra em aberto (aguardando aprovação)
  for (const [fornecedor, dias, observacao, itens] of ORCAMENTOS) {
    const total = Math.round(itens.reduce((s, [, q, p]) => s + q * p, 0) * 100) / 100;
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_comp')} SET FILIAL = 1, FORNECEDOR = ?, FORMA_PAGAMENTO = 3, QTDE_PGTO = 2,
        PRIMEIRO_PGTO = 30, INTERVALO_PGTO = 30, TOTAL_PRODUTOS = ?, TOTAL_GERAL = ?, DATA_CADASTRO = ?, COMPRADOR = ?,
        SOLICITANTE = ?, SITUACAO = 'EA', OBSERVACOES = '', OBSERVACOES2 = '', DATA_RECEB = ?`,
      [fornecedor, total, total, diasAtras(dias), comprador, dias % 2 ? 2 : 0, diasAtras(dias - 10)]);
    const orcamento = r.insertId;
    await u.inserir('principal', 'pro_comp', itens.map(([produto, quantidade, unitario], i) => ({
      ORDEM: orcamento, SEQUENCIA: i + 1, PRODUTO: produto, UNIDADE: 'UND', QUANTIDADE: quantidade, UNITARIO: unitario, DESCONTO: 0, APROVADO: 'A',
    })));
    const parcela = Math.round((total / 2) * 100) / 100;
    await u.inserir('principal', 'par_comp', [1, 2].map((p) => ({
      ORDEM: orcamento, PARCELA: p, VALOR: p === 1 ? parcela : Math.round((total - parcela) * 100) / 100, VENCIMENTO: diasAtras(dias - 30 * p), TIPO_RECEB: 2,
    })));
    if (observacao) {
      await u.inserir('principal', 'observacao_compras', [{
        ORCAMENTO_ID: orcamento, USUARIO_ID: comprador, DATA_CADASTRO: diasAtras(dias), HORA_CADASTRO: '10:15:00', OBSERVACAO: observacao,
      }]);
    }
  }
}

// Orçamentos já decididos, gravados pela API como o SAX Web faz (POST /orcamentos_compra e depois /aprovar ou
// /reprovar com origem 'web'), para a listagem e a visualização mostrarem os dois casos com histórico real.
// [fornecedor, forma de pagamento [código, parcelas, 1ª em dias, intervalo], status, observação,
//  itens [produto, quantidade, preço], decisão, motivo]
const DECIDIDOS = [
  [1, [3, 2, 30, 30], 12, 'Reposição quinzenal de cimento para o depósito.', [[1, 100, 37.9], [2, 40, 28.4]], 'aprovar', ''],
  [4, [2, 1, 30, 30], 12, '', [[14, 15, 335.0]], 'reprovar', 'Preço do cabo bem acima da última compra; pedir nova cotação a outro fornecedor.'],
];

async function gerarDecididos(ctx) {
  let qtd = 0;
  for (const [fornecedor, [forma, parcelasQtd, primeiro, intervalo], status, observacoes, itens, decisao, motivo] of DECIDIDOS) {
    const total = Math.round(itens.reduce((s, [, q, p]) => s + q * p, 0) * 100) / 100;
    const valor = Math.floor((total / parcelasQtd) * 100) / 100;
    const corpo = {
      filial: 1, fornecedor, comprador: 3, solicitante: 0, setor: 2, centro_custo: 0, status,
      data_recebimento: u.dia(7), contato: '', numero_pedido_fornecedor: '', observacoes,
      tipo_frete: 'F', valor_frete: 0, outras_despesas: 0, forma_pagamento: forma,
      primeiro_pgto: primeiro, intervalo_pgto: intervalo, tipo_recebimento: 2,
      itens: itens.map(([produto, quantidade, unitario]) => ({ produto, item_unidade: 1, quantidade, unitario, desconto: 0, complemento: '' })),
      parcelas: Array.from({ length: parcelasQtd }, (_, i) => ({
        vencimento: u.dia(primeiro + intervalo * i),
        valor: i === parcelasQtd - 1 ? Math.round((total - valor * (parcelasQtd - 1)) * 100) / 100 : valor,
      })),
    };
    const criado = await u.api('POST', '/orcamentos_compra/', corpo, { tolerar: true });
    const codigo = u.idDe(criado);
    if (!codigo) continue;
    await u.api('POST', `/orcamentos_compra/${codigo}/${decisao}`, decisao === 'reprovar' ? { origem: 'web', motivo } : { origem: 'web' }, { tolerar: true });
    qtd++;
  }
  if (ctx && ctx.contagem) ctx.contagem['Orçamentos de compra decididos'] = qtd;
  return qtd;
}

module.exports = { gerar: async (ctx) => { await gerar(ctx); await gerarDecididos(ctx); }, gerarDecididos };

// node demo/dados/compras.js              gera tudo (notas, requisições e orçamentos)
// node demo/dados/compras.js --decididos  só os orçamentos aprovado e reprovado (precisa da API demo no ar)
if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  const soDecididos = process.argv.includes('--decididos');
  (async () => {
    if (!soDecididos) await gerar();
    await u.prepararApi();
    const qtd = await gerarDecididos();
    console.log(`compras: dados gerados (${qtd} orçamentos decididos)`);
    if (u.falhas.length) u.falhas.forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
