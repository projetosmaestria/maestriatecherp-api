// Juros, índice financeiro e atualização monetária (Mais ações de Recebimentos e de Pagamentos; prints da wiki e testes de
// tela): atualização por índice ligada, títulos vencidos com índice (simples e capitalizado), um já recebido com o
// cálculo gravado (baixa pela API), um vencido só com juros e títulos em dólar nos dois lados, com cotações cadastradas.
// Fictício e reexecutável (documentos RIX-, RMO- e PMO-).
const u = require('./util');

async function limpar(tabela, prefixos) {
  const T = u.T;
  const codigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', tabela)} WHERE ${prefixos.map((p) => `DOCUMENTO LIKE '${p}%'`).join(' OR ')}`)).map((x) => x.c);
  if (!codigos.length) return;
  if (tabela === 'ct_receb') {
    await u.sql(`DELETE FROM ${T('financeiro', 'item_calculo_indice_financeiro')} WHERE CALCULO_INDICE_FINANCEIRO_ID IN (SELECT ID FROM ${T('financeiro', 'calculo_indice_financeiro')} WHERE CONTA_RECEBER_ID IN (?))`, [codigos]);
    await u.sql(`DELETE FROM ${T('financeiro', 'calculo_indice_financeiro')} WHERE CONTA_RECEBER_ID IN (?)`, [codigos]);
  }
  await u.sql(`DELETE FROM ${T('financeiro', tabela)} WHERE CODIGO IN (?)`, [codigos]);
}

async function gerar(ctx) {
  const T = u.T;
  await limpar('ct_receb', ['RIX-', 'RMO-']);
  await limpar('ct_pagar', ['PMO-']);
  const [igpm] = await u.sql(`SELECT ID id FROM ${T('financeiro', 'indice_financeiro')} WHERE DESCRICAO = 'IGP-M (FGV)' LIMIT 1`);
  const [dolar] = await u.sql(`SELECT ID id FROM ${T('principal', 'moedas')} WHERE SIMBOLO = 'USD' ORDER BY ID LIMIT 1`);
  if (!igpm || !dolar) return ctx.avisos.push('Juros e atualização dos títulos: falta o índice IGP-M (FGV) ou a moeda USD no demo.');
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET ATUALIZAR_TITULOS_INDICE_FINAN = 'S'`);
  // Cotações: o cadastro de moedas é só no desktop
  await u.sql(`DELETE FROM ${T('principal', 'indice_moeda')} WHERE ID_MOEDA = ?`, [dolar.id]);
  await u.inserir('principal', 'indice_moeda', [[-3, 5.38], [-1, 5.47], [0, 5.52]].map(([d, valor]) => ({ DATAHORA: `${u.dia(d)} 09:00:00`, VALOR: valor, ID_MOEDA: dolar.id })));

  const mes = (d) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const [venda] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 6 OFFSET 7`)).map((x) => x.c);
  const receber = [
    { doc: 'RIX-0001', valor: 4800, vencimento: u.dia(-170), historico: 'Contrato 318 - 4ª parcela', indice: 'SIMPLES' },
    { doc: 'RIX-0002', valor: 12500, vencimento: u.dia(-260), historico: 'Contrato 305 - parcela única', indice: 'CAPITALIZADO' },
    { doc: 'RIX-0003', valor: 3200, vencimento: u.dia(-200), historico: 'Contrato 318 - 3ª parcela', indice: 'CAPITALIZADO', baixar: true },
    { doc: 'RIX-0004', valor: 1000, vencimento: u.dia(-30), historico: 'Pedido 2077' },
    { doc: 'RMO-0001', valor: 21520, vencimento: u.dia(25), historico: 'Exportação 41 - 1ª parcela', moeda: [4000, 5.38] },
    { doc: 'RMO-0002', valor: 9720, vencimento: u.dia(55), historico: 'Exportação 41 - 2ª parcela', moeda: [1800, 5.4] },
  ];
  let criados = 0;
  for (const [i, m] of receber.entries()) {
    const codigo = u.idDe(await u.api('POST', '/contas_receber/', {
      filial: 1, cliente: clientes[i % clientes.length], documento: m.doc, parcela: 1, vendedor: 4, valor: m.valor, vencimento: m.vencimento,
      tipo_recebimento: 2, plano_financeiro: venda ? venda.c : 0, competencia: mes(m.vencimento), historico: m.historico,
    }));
    if (!codigo) continue;
    criados++;
    // Índice e moeda vêm do faturamento: não há campo no lançamento manual
    if (m.indice) await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET INDICE_FINANCEIRO_ID = ?, CALCULO_INDICE_FINANCEIRO = ? WHERE CODIGO = ?`, [igpm.id, m.indice, codigo]);
    if (m.moeda) await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET MOEDA_ID = ?, VALOR_MOEDA_CONVERTIDO = ?, indice_moeda = ? WHERE CODIGO = ?`, [dolar.id, ...m.moeda, codigo]);
    if (m.baixar) {
      const data = u.dia(0);
      const p = await u.api('GET', `/baixa_titulos/preparar?tipo=R&data=${data}&codigos=${codigo}`);
      const devido = Math.round(p.titulos.reduce((s, x) => s + x.devido, 0) * 100) / 100;
      await u.api('POST', '/baixa_titulos', { tipo: 'R', data, conta: 5, titulos: [{ codigo }], historico: 'Recebido com correção do índice', formas: { dinheiro: devido } });
    }
  }

  const [base] = await u.sql(`SELECT CENTRO_CUSTO plano, DEPART centro, TIPO_PAGAMENTO tipo FROM ${T('financeiro', 'ct_pagar')} WHERE FILIAL = 1 AND CENTRO_CUSTO > 0 AND TIPO_PAGAMENTO > 0 AND CHAVE_MVTO = 0 ORDER BY CODIGO LIMIT 1`);
  const fornecedores = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 2 OFFSET 2`)).map((x) => x.c);
  for (const [i, m] of [
    { doc: 'PMO-0001', valor: 13450, vencimento: u.dia(18), historico: 'Importação 12 - peças do torno', moeda: [2500, 5.38] },
    { doc: 'PMO-0002', valor: 4704, vencimento: u.dia(40), historico: 'Importação 13 - ferramentas', moeda: [840, 5.6] },
  ].entries()) {
    const codigo = u.idDe(await u.api('POST', '/contas_pagar/', {
      filial: 1, fornecedor: fornecedores[i], documento: m.doc, parcela: 1, valor: m.valor, vencimento: m.vencimento, data_lancamento: u.dia(0),
      centro_custo: base.plano, depart: base.centro, tipo_pagamento: base.tipo, competencia: mes(m.vencimento), historico: m.historico,
    }));
    if (!codigo) continue;
    criados++;
    await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET MOEDA_ID = ?, VALOR_MOEDA_CONVERTIDO = ?, indice_moeda = ? WHERE CODIGO = ?`, [dolar.id, ...m.moeda, codigo]);
  }
  ctx.contagem.titulos_correcao = `${criados} títulos`;
}

module.exports = { gerar };
