// Relatório de rateios (prints da wiki e testes de tela): títulos fictícios da empresa 1, a receber e a pagar, lançados
// pela API com o rateio gravado pela rota de ratear: por plano e centro de custo, um a receber com projeto, um já pago,
// um agrupado em outro (o rateio repetido no título gerado) e um em que a soma do rateio não fecha com o valor.
// Reexecutável (apaga e recria o que gerou: documentos RAT-).
const u = require('./util');

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  for (const [tabela, coluna] of [['ct_receb', 'RECEBER_ID'], ['ct_pagar', 'PAGAR_ID']]) {
    const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', tabela)} WHERE DOCUMENTO LIKE 'RAT-%'`)).map((x) => x.c);
    if (!antigos.length) continue;
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_rateio')} WHERE ${coluna} IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('financeiro', tabela)} WHERE CODIGO IN (?)`, [antigos]);
  }

  const plano = async (nome) => { const [p] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE ? ORDER BY CODIGO LIMIT 1`, [`${nome}%`]); return p ? p.c : 0; };
  const [energia, aluguel, escritorio, honorarios, combustivel, vendas] = await Promise.all(['Energia elétrica', 'Aluguel', 'Material de escritório', 'Honorários contábeis', 'Combustível', 'Venda de mercadorias'].map(plano));
  const [LOJA, DEPOSITO, ADM, ENTREGAS] = [1, 2, 3, 4];
  const [projeto] = await u.sql(`SELECT p.ID_PROJETO p, a.ID_ATIVIDADE a FROM ${T('publico', 'projeto')} p JOIN ${T('publico', 'projeto_atividades')} a ON a.LIG_ID_PROJETO = p.ID_PROJETO ORDER BY p.ID_PROJETO, a.ID_ATIVIDADE LIMIT 1`);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND NOME LIKE '%Ltda%' ORDER BY CODIGO LIMIT 3`)).map((x) => x.c);
  const fornecedores = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 5`)).map((x) => x.c);
  const linha = (p, centro, valor, comProjeto) => ({ plano: p, centro, valor, projeto: comProjeto && projeto ? projeto.p : 0, atividade: comProjeto && projeto ? projeto.a : 0 });

  // Lançamento sempre dentro do mês (o período padrão da tela)
  const hoje = new Date(`${u.dia(0)}T12:00:00`).getDate();
  const lancado = (d) => u.dia(-Math.min(d, hoje - 1));
  const titulos = [
    ['receber', 'RAT-5101', clientes[0], 8400, 12, 18, [linha(vendas, LOJA, 5880), linha(vendas, ENTREGAS, 2520)]],
    ['receber', 'RAT-5102', clientes[1], 12500, 9, 21, [linha(vendas, LOJA, 7500, true), linha(vendas, DEPOSITO, 5000, true)]],
    ['receber', 'RAT-5103', clientes[2], 3260, 4, 26, [linha(vendas, LOJA, 1630), linha(vendas, ENTREGAS, 1630)]],
    ['pagar', 'RAT-7201', fornecedores[0], 2380, 14, 6, [linha(energia, LOJA, 1190), linha(energia, DEPOSITO, 714), linha(energia, ADM, 476)]],
    ['pagar', 'RAT-7202', fornecedores[1], 6500, 11, 9, [linha(aluguel, LOJA, 3900), linha(aluguel, DEPOSITO, 2600)]],
    ['pagar', 'RAT-7203', fornecedores[2], 984.5, 8, 12, [linha(escritorio, ADM, 590.7), linha(escritorio, LOJA, 393.8)]],
    ['pagar', 'RAT-7204', fornecedores[3], 1800, 7, 13, [linha(honorarios, ADM, 1800)]],
    ['pagar', 'RAT-7205', fornecedores[4], 1450, 5, 15, [linha(combustivel, ENTREGAS, 1160), linha(combustivel, LOJA, 290)]],
    ['pagar', 'RAT-7206', fornecedores[4], 1450, 5, 25, [linha(combustivel, ENTREGAS, 1160), linha(combustivel, LOJA, 290)]],
  ];
  const codigos = {};
  for (const [tipo, documento, pessoa, valor, dias, prazo, rateios] of titulos) {
    const vencimento = u.dia(prazo);
    const r = await u.api('POST', `/contas_${tipo}/`, {
      filial: 1, [tipo === 'receber' ? 'cliente' : 'fornecedor']: pessoa, documento, parcela: 1, vendedor: 4, valor, vencimento,
      [tipo === 'receber' ? 'tipo_recebimento' : 'tipo_pagamento']: 2, plano_financeiro: rateios[0].plano, centro_custo: rateios[0].centro,
      competencia: `${vencimento.slice(5, 7)}/${vencimento.slice(0, 4)}`, historico: 'Título fictício com rateio',
    });
    codigos[documento] = u.idDe(r);
    await u.api('PUT', `/contas_${tipo}/${codigos[documento]}/rateios`, { linhas: rateios });
    await u.sql(`UPDATE ${T('financeiro', tipo === 'receber' ? 'ct_receb' : 'ct_pagar')} SET DATA_LANCAMENTO = ? WHERE CODIGO = ?`, [lancado(dias), codigos[documento]]);
  }
  // Já pago
  await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET DATA_PGTO = ?, VALOR_PAGO = VALOR WHERE CODIGO = ?`, [u.dia(0), codigos['RAT-7202']]);
  // Valor do título alterado fora do rateio: a soma das linhas (984,50) não fecha com os 1.034,50
  await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET VALOR = 1034.50 WHERE CODIGO = ?`, [codigos['RAT-7203']]);
  // RAT-7205 agrupado no RAT-7206 (os dois com o mesmo rateio, como grava o agrupamento de títulos)
  await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET AGRUP_DESTINO = 951 WHERE CODIGO = ?`, [codigos['RAT-7205']]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_rateio')} SET AGRUP_DESTINO = 951 WHERE PAGAR_ID = ?`, [codigos['RAT-7205']]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET AGRUP_ORIGEM = 951 WHERE CODIGO = ?`, [codigos['RAT-7206']]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_rateio')} SET AGRUP_ORIGEM = 951 WHERE PAGAR_ID = ?`, [codigos['RAT-7206']]);
  ctx.contagem.relatorio_rateios = `${titulos.length} títulos com rateio`;
}

module.exports = { gerar };
