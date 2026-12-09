// Pagamentos > Alteração dinâmica (prints da wiki e testes de tela): títulos a pagar em aberto variados — manuais pela
// API (com histórico real), um de faturamento (nota de entrada), um em remessa de pagamento agendado no banco, um na
// alçada de aprovação, um com rateio, um agrupado em outro título, um pago em parte, um sem vencimento e um de outra
// empresa —; a Juliana Prado (4) com a 152.01 e a consulta de pagamentos (115.01 e 115.23), sem as 143.03/.04/.05, e o
// Marcos Antunes (5) consultando os pagamentos sem a 152 (prints do "Acesso Negado"). Tudo fictício.
// Reexecutável (apaga e recria o que gerou: documentos PAD-).
const u = require('./util');

async function gerar(ctx) {
  const T = u.T;
  // 1. Limpeza do que esta etapa gerou antes
  const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'PAD-%'`)).map((x) => x.c);
  if (antigos.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_rateio')} WHERE PAGAR_ID IN (?)`, [antigos]);
    if (await u.existeTabela('financeiro', 'aprovacao_titulo')) await u.sql(`DELETE FROM ${T('financeiro', 'aprovacao_titulo')} WHERE PAGAR_ID IN (?)`, [antigos]);
    if (await u.existeTabela('financeiro', 'pagamento_titulo')) await u.sql(`DELETE FROM ${T('financeiro', 'pagamento_titulo')} WHERE PAGAR_ID IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (?)`, [antigos]);
  }

  // 2. Títulos manuais pela API (empresa 1)
  const planos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' AND (NOME LIKE '%despes%' OR NOME LIKE '%compra%' OR NOME LIKE '%servi%' OR NOME LIKE '%aluguel%') ORDER BY CODIGO LIMIT 3`)).map((x) => x.c);
  if (!planos.length) planos.push(...(await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' ORDER BY CODIGO LIMIT 3`)).map((x) => x.c));
  const centros = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 3`)).map((x) => x.c);
  const fornecedores = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 8 OFFSET 2`)).map((x) => x.c);
  const competencia = (d) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const lista = [
    { documento: 'PAD-0301', valor: 1850, vencimento: u.dia(9), tipo: 2, historico: 'Manutenção do ar-condicionado da loja' },
    { documento: 'PAD-0302', valor: 640.9, vencimento: u.dia(14), tipo: 3, historico: 'Material de escritório - dezembro' },
    { documento: 'PAD-0303', valor: 3200, vencimento: u.dia(-2), tipo: 2, historico: 'Frete das entregas da semana' },
    { documento: 'PAD-0304', valor: 4780.5, vencimento: u.dia(20), tipo: 6, historico: 'Boleto agendado no banco (remessa de pagamento)' },
    { documento: 'PAD-0305', valor: 9600, vencimento: u.dia(25), tipo: 2, historico: 'Reforma do depósito (aguardando aprovação por alçada)' },
    { documento: 'PAD-0306', valor: 2500, vencimento: u.dia(30), tipo: 3, historico: 'Consultoria rateada entre loja e depósito' },
    { documento: 'PAD-0307', valor: 980, vencimento: u.dia(11), tipo: 3, historico: 'Parcela agrupada em outro título' },
    { documento: 'PAD-0308', valor: 1200, vencimento: u.dia(5), tipo: 2, historico: 'Aluguel de empilhadeira (pago em parte)' },
    { documento: 'PAD-0309', valor: 455, vencimento: u.dia(16), tipo: 3, historico: 'Título lançado sem vencimento no desktop' },
    { documento: 'PAD-0310', valor: 7340, vencimento: u.dia(18), tipo: 2, historico: 'Compra de mercadorias (nota de entrada)' },
  ];
  const criados = [];
  for (const [i, m] of lista.entries()) {
    const r = await u.api('POST', '/contas_pagar/', {
      filial: 1, fornecedor: fornecedores[i % fornecedores.length], documento: m.documento, valor: m.valor, vencimento: m.vencimento,
      tipo_pagamento: m.tipo, centro_custo: planos[i % planos.length], depart: centros[i % centros.length] || 0,
      competencia: competencia(m.vencimento), historico: m.historico, data_lancamento: u.dia(-10),
    });
    criados.push({ ...m, codigo: u.idDe(r) });
  }
  const porDoc = (d) => criados.find((c) => c.documento === d).codigo;
  // Uma alteração real para o histórico
  await u.api('PUT', `/contas_pagar/${porDoc('PAD-0302')}`, { vencimento: u.dia(15) });
  // Aprovados (a Juliana tem a 115.23, mas o Marcos não precisa ver só os aprovados)
  await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET LIBERADO_PAGAMENTO = 'S' WHERE DOCUMENTO LIKE 'PAD-%' AND DOCUMENTO <> 'PAD-0305'`);
  // Situações gravadas pelo desktop ou por outras rotinas
  await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET AGRUP_DESTINO = 903 WHERE CODIGO = ?`, [porDoc('PAD-0307')]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET VALOR_PAGO = 500, DATA_PGTO = ? WHERE CODIGO = ?`, [u.dia(-1), porDoc('PAD-0308')]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET VENCIMENTO = '0000-00-00' WHERE CODIGO = ?`, [porDoc('PAD-0309')]);
  const [nota] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} ORDER BY CODIGO DESC LIMIT 1`).catch(() => []);
  if (nota) await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET CHAVE_MVTO = ? WHERE CODIGO = ?`, [nota.c, porDoc('PAD-0310')]);
  else ctx.avisos.push('Alteração dinâmica dos pagamentos: sem nota fiscal no demo para o título de faturamento (PAD-0310 fica manual).');
  // Remessa de pagamento: agendado no banco
  if (await u.existeTabela('financeiro', 'pagamento_titulo')) {
    await u.inserir('financeiro', 'pagamento_titulo', [{ PAGAR_ID: porDoc('PAD-0304'), FORMA: 'BOLETO', SITUACAO: 'AG', DATA_AGENDADA: u.dia(20), ATUALIZADO_EM: `${u.dia(-1)} 09:00:00`, ATUALIZADO_POR: 1 }]);
  }
  // Alçada: aguardando aprovação
  if (await u.existeTabela('financeiro', 'aprovacao_titulo')) {
    await u.inserir('financeiro', 'aprovacao_titulo', [{
      PAGAR_ID: porDoc('PAD-0305'), FILIAL: 1, SITUACAO: 'A', REABRIR: 'N', VALOR: 9600, FORNECEDOR: fornecedores[4 % fornecedores.length],
      PLANO_ID: planos[4 % planos.length], CENTRO_CUSTO_ID: centros[4 % centros.length] || 0, CRIADO_EM: `${u.dia(-2)} 10:00:00`, ATUALIZADO_EM: `${u.dia(-2)} 10:00:00`,
    }]);
  }
  // Rateio 60% / 40%
  if (planos.length > 1) {
    await u.inserir('financeiro', 'ct_rateio', [
      { PAGAR_ID: porDoc('PAD-0306'), RECEBER_ID: 0, PLANO_ID: planos[0], CENTROCUSTO_ID: centros[0] || 0, PROJETO_ID: 0, ATIVIDADE_ID: 0, VALOR: 1500, PERCENTUAL: 60, USUARIO_ID: 1 },
      { PAGAR_ID: porDoc('PAD-0306'), RECEBER_ID: 0, PLANO_ID: planos[1], CENTROCUSTO_ID: centros[1] || 0, PROJETO_ID: 0, ATIVIDADE_ID: 0, VALOR: 1000, PERCENTUAL: 40, USUARIO_ID: 1 },
    ]);
  }
  // Um da empresa 2, que a Juliana não tem liberada (não aparece para ela; pela API, 404)
  const r2 = await u.api('POST', '/contas_pagar/', {
    filial: 2, fornecedor: fornecedores[0], documento: 'PAD-0311', valor: 1130, vencimento: u.dia(12), tipo_pagamento: 2, centro_custo: planos[0],
    depart: centros[0] || 0, competencia: competencia(u.dia(12)), historico: 'Despesa da filial de Londrina',
  }, { tolerar: true });
  if (r2) criados.push({ documento: 'PAD-0311', codigo: u.idDe(r2) });

  // 3. Permissões: Juliana com a 152.01 e a consulta (sem as 143); Marcos consulta os pagamentos sem a 152
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR IN (4, 5) AND (OPCOES LIKE '152.%' OR OPCOES LIKE '143.%' OR OPCOES IN ('115.01', '115.23'))`);
  await u.inserir('principal', 'permissoes', [
    ...['152.01', '115.01', '115.23'].map((o) => ({ VENDEDOR: 4, OPCOES: o })),
    ...['115.01', '115.23'].map((o) => ({ VENDEDOR: 5, OPCOES: o })),
  ]);

  ctx.contagem.pagar_alteracao = `${criados.length} títulos PAD-`;
}

module.exports = { gerar };
