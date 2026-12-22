// Transferir plano financeiro (prints da wiki e testes de tela): um plano antigo, inativo, com recebimentos, pagamentos e
// lançamentos de conta fictícios da empresa 1, e o plano novo que o substitui. Tem títulos pagos com o lançamento da baixa
// conciliado, um lançamento que pagou dois títulos, outro que pagou um título de um terceiro plano, um título com rateio,
// um descontado no banco, um de nota fiscal e tarifas sem título. Reexecutável (documentos TPL-, históricos "TPL:").
const u = require('./util');

const ANTIGO = 'Entregas (plano antigo)';
const NOVO = 'Fretes e entregas';

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  const fin = (t) => T('financeiro', t);
  const lancados = (await u.sql(`SELECT CODIGO c FROM ${fin('mv_conta')} WHERE HISTORICO LIKE 'TPL:%'`)).map((x) => x.c);
  if (lancados.length) {
    await u.sql(`DELETE FROM ${fin('contas_mvtos')} WHERE MVTO_CONTA IN (?)`, [lancados]);
    await u.sql(`DELETE FROM ${fin('mv_conta')} WHERE CODIGO IN (?)`, [lancados]);
  }
  for (const [tabela, coluna] of [['ct_receb', 'RECEBER_ID'], ['ct_pagar', 'PAGAR_ID']]) {
    const antigos = (await u.sql(`SELECT CODIGO c FROM ${fin(tabela)} WHERE DOCUMENTO LIKE 'TPL-%'`)).map((x) => x.c);
    if (!antigos.length) continue;
    await u.sql(`DELETE FROM ${fin('ct_rateio')} WHERE ${coluna} IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${fin(tabela)} WHERE CODIGO IN (?)`, [antigos]);
  }

  // Planos: o antigo (inativo) e o novo, no grupo das despesas comerciais
  const plano = async (nome, cod, ativo) => {
    const [p] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME = ? LIMIT 1`, [nome]);
    if (p) { await u.sql(`UPDATE ${T('principal', 'plano_financeiro')} SET ATIVO = ? WHERE CODIGO = ?`, [ativo, p.c]); return p.c; }
    await u.sql(`INSERT INTO ${T('principal', 'plano_financeiro')} (NOME, COD_CONTABIL, TIPO, ATIVO, RECEITA_DESPESA) VALUES (?, ?, 'O', ?, 'D')`, [nome, cod, ativo]);
    return plano(nome, cod, ativo);
  };
  const antigo = await plano(ANTIGO, '03.04.090', 'S');
  await plano(NOVO, '03.04.091', 'S');
  const [combustivel] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Combustível%' LIMIT 1`);

  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND NOME LIKE '%Ltda%' ORDER BY CODIGO LIMIT 3`)).map((x) => x.c);
  const fornecedores = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 5`)).map((x) => x.c);
  // Sempre dentro do mês (o período padrão da tela)
  const hoje = new Date(`${u.dia(0)}T12:00:00`).getDate();
  const noMes = (d) => u.dia(-Math.min(d, hoje - 1));
  const titulos = [
    ['receber', 'TPL-101', clientes[0], 380, 16], ['receber', 'TPL-102', clientes[1], 245.5, 12], ['receber', 'TPL-103', clientes[2], 610, 9], ['receber', 'TPL-104', clientes[0], 190, 5],
    ['pagar', 'TPL-201', fornecedores[0], 1250, 18], ['pagar', 'TPL-202', fornecedores[1], 890, 15], ['pagar', 'TPL-203', fornecedores[1], 430, 15], ['pagar', 'TPL-204', fornecedores[2], 720.4, 11],
    ['pagar', 'TPL-205', fornecedores[3], 1600, 8], ['pagar', 'TPL-206', fornecedores[4], 980, 6], ['pagar', 'TPL-207', fornecedores[2], 355, 10, combustivel.c],
  ];
  const cod = {};
  for (const [tipo, documento, pessoa, valor, dias, outroPlano] of titulos) {
    const vencimento = u.dia(12);
    const r = await u.api('POST', `/contas_${tipo}/`, {
      filial: 1, [tipo === 'receber' ? 'cliente' : 'fornecedor']: pessoa, documento, parcela: 1, vendedor: 4, valor, vencimento,
      [tipo === 'receber' ? 'tipo_recebimento' : 'tipo_pagamento']: 2, plano_financeiro: outroPlano || antigo, centro_custo: tipo === 'receber' ? 1 : (outroPlano || antigo), depart: 1,
      competencia: `${vencimento.slice(5, 7)}/${vencimento.slice(0, 4)}`, historico: tipo === 'receber' ? 'Frete cobrado do cliente' : 'Frete das entregas',
    });
    cod[documento] = u.idDe(r);
    await u.sql(`UPDATE ${fin(tipo === 'receber' ? 'ct_receb' : 'ct_pagar')} SET DATA_LANCAMENTO = ?, CENTRO_CUSTO = ? WHERE CODIGO = ?`, [noMes(dias), outroPlano || antigo, cod[documento]]);
  }

  // Situações: descontado no banco, com rateio e de nota fiscal
  await u.sql(`UPDATE ${fin('ct_receb')} SET DATA_DESCONTO = ? WHERE CODIGO = ?`, [noMes(3), cod['TPL-103']]);
  await u.api('PUT', `/contas_pagar/${cod['TPL-205']}/rateios`, { linhas: [{ plano: antigo, centro: 1, valor: 960 }, { plano: antigo, centro: 2, valor: 640 }] });
  const [nota] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} ORDER BY CODIGO DESC LIMIT 1`).catch(() => []);
  if (nota) await u.sql(`UPDATE ${fin('ct_pagar')} SET CHAVE_MVTO = ? WHERE CODIGO = ?`, [nota.c, cod['TPL-206']]);

  // Baixas: [conta, tipo, valor, dias, histórico, conciliado, títulos]
  const lancamentos = [
    [4, 'C', 380, 14, 'TPL: Frete recebido do cliente', 'S', [['R', 'TPL-101']]],
    [4, 'D', 1250, 13, 'TPL: Pagamento da transportadora', 'S', [['P', 'TPL-201']]],
    [5, 'D', 1320, 10, 'TPL: Pagamento de dois fretes na mesma transferência', 'S', [['P', 'TPL-202'], ['P', 'TPL-203']]],
    [4, 'D', 1075.4, 7, 'TPL: Frete e combustível pagos juntos', 'N', [['P', 'TPL-204'], ['P', 'TPL-207']]],
    [4, 'D', 18.9, 9, 'TPL: Tarifa de envio da transportadora', 'S', []],
    [5, 'D', 42, 4, 'TPL: Pedágio das entregas', 'N', []],
  ];
  for (const [conta, tipo, valor, dias, historico, conciliado, pagos] of lancamentos) {
    const dia = noMes(dias);
    const [m] = [await u.sql(`INSERT INTO ${fin('mv_conta')} (CONTA, DATA_MVTO, CREDITO_DEBITO, VALOR, HISTORICO, CENTRO_CUSTO, CONCILIADO, DATA_CONCILIACAO, COMPETENCIA)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [conta, dia, tipo, valor, historico, antigo, conciliado, conciliado === 'S' ? dia : '0000-00-00', `${dia.slice(5, 7)}/${dia.slice(0, 4)}`])];
    for (const [t, doc] of pagos) {
      await u.sql(`INSERT INTO ${fin('contas_mvtos')} (CT_PAGAR_RECEB, MVTO_CONTA, PAGAR_RECEB, COD_BAIXA) VALUES (?, ?, ?, ?)`, [cod[doc], m.insertId, t, 990000 + m.insertId]);
      await u.sql(`UPDATE ${fin(t === 'R' ? 'ct_receb' : 'ct_pagar')} SET VALOR_PAGO = VALOR, DATA_PGTO = ? WHERE CODIGO = ?`, [dia, cod[doc]]);
    }
  }
  await plano(ANTIGO, '03.04.090', 'N');
  ctx.contagem.transferir_plano = `${titulos.length} títulos e ${lancamentos.length} lançamentos no plano antigo`;
}

module.exports = { gerar };
