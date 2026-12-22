// Situações de cobrança dos títulos (Mais ações de Recebimentos e de Pagamentos; prints da wiki e testes de tela):
// recebimentos em cartório, em protesto, em caução e perdido e um livre; pagamentos com aceite, sem aceite e perdido;
// um anexo em cada lado. Tudo pela API, para o histórico ter as mudanças. Fictício e reexecutável (documentos RSI- e PSI-).
const u = require('./util');

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').toString('base64');

async function limpar(tabela, prefixo, vinculo, coluna) {
  const T = u.T;
  const codigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', tabela)} WHERE DOCUMENTO LIKE '${prefixo}%'`)).map((x) => x.c);
  if (!codigos.length) return;
  const anexos = (await u.sql(`SELECT ANEXO_ID a FROM ${T('principal', vinculo)} WHERE ${coluna} IN (?)`, [codigos])).map((x) => x.a);
  await u.sql(`DELETE FROM ${T('principal', vinculo)} WHERE ${coluna} IN (?)`, [codigos]);
  if (anexos.length) await u.sql(`DELETE FROM ${T('principal', 'anexo')} WHERE ID IN (?)`, [anexos]);
  if (tabela === 'ct_receb') await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb_cartorio')} WHERE CT_RECEB_ID IN (?)`, [codigos]);
  await u.sql(`DELETE FROM ${T('financeiro', tabela)} WHERE CODIGO IN (?)`, [codigos]);
}

async function gerar(ctx) {
  const T = u.T;
  await limpar('ct_receb', 'RSI-', 'anexo_conta_receber', 'CONTA_RECEBER_ID');
  await limpar('ct_pagar', 'PSI-', 'anexo_conta_pagar', 'CONTA_PAGAR_ID');
  const mes = (d) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;

  const [venda] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 6 OFFSET 7`)).map((x) => x.c);
  const receber = [
    { valor: 3480, vencimento: u.dia(-75), historico: 'Pedido 2041 - parcela única', acoes: [{ acao: 'cartorio_enviar', data: u.dia(-20) }] },
    { valor: 1290.4, vencimento: u.dia(-90), historico: 'Pedido 1987 - 2ª parcela', acoes: [{ acao: 'cartorio_enviar', data: u.dia(-40) }, { acao: 'protesto_enviar', data: u.dia(-12) }] },
    { valor: 8650, vencimento: u.dia(20), historico: 'Pedido 2102 - garantia do financiamento', acoes: [{ acao: 'caucao_enviar', data: u.dia(-5) }] },
    { valor: 742.15, vencimento: u.dia(-320), historico: 'Pedido 1610', acoes: [{ acao: 'perdido_marcar', data: u.dia(-30), motivo: 'Empresa encerrou as atividades; cobrança sem retorno.' }] },
    { valor: 2115.6, vencimento: u.dia(-45), historico: 'Pedido 2068 - 1ª parcela', acoes: [], anexo: 'Comprovante de entrega' },
    { valor: 2115.6, vencimento: u.dia(-15), historico: 'Pedido 2068 - 2ª parcela', acoes: [] },
  ];
  let criados = 0;
  for (const [i, m] of receber.entries()) {
    const codigo = u.idDe(await u.api('POST', '/contas_receber/', {
      filial: 1, cliente: clientes[i % clientes.length], documento: `RSI-${String(i + 1).padStart(4, '0')}`, parcela: 1, vendedor: 4, valor: m.valor, vencimento: m.vencimento,
      tipo_recebimento: 2, plano_financeiro: venda ? venda.c : 0, competencia: mes(m.vencimento), historico: m.historico,
    }));
    if (!codigo) continue;
    criados++;
    for (const a of m.acoes) await u.api('POST', '/contas_receber/situacoes', { ...a, codigos: [codigo], confirmar: true });
    if (m.anexo) await u.api('POST', `/contas_receber/${codigo}/anexos`, { arquivos: [{ nome: 'comprovante.pdf', descricao: m.anexo, conteudo: PDF }] });
  }

  const [base] = await u.sql(`SELECT CENTRO_CUSTO plano, DEPART centro, TIPO_PAGAMENTO tipo FROM ${T('financeiro', 'ct_pagar')} WHERE FILIAL = 1 AND CENTRO_CUSTO > 0 AND TIPO_PAGAMENTO > 0 AND CHAVE_MVTO = 0 ORDER BY CODIGO LIMIT 1`);
  const fornecedores = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 4 OFFSET 2`)).map((x) => x.c);
  const pagar = [
    { valor: 1875.9, vencimento: u.dia(12), historico: 'Manutenção do compressor', acoes: [{ acao: 'aceite_dar', tipo_pagamento: base.tipo, perc_multa: 2, perc_juros: 1 }], anexo: 'Nota do serviço' },
    { valor: 640, vencimento: u.dia(18), historico: 'Material de limpeza', acoes: [] },
    { valor: 2310.75, vencimento: u.dia(25), historico: 'Frete de compra', acoes: [] },
    { valor: 415, vencimento: u.dia(-200), historico: 'Assinatura cancelada', acoes: [{ acao: 'perdido_marcar', data: u.dia(-60), motivo: 'Serviço cancelado; o fornecedor desistiu da cobrança.' }] },
  ];
  for (const [i, m] of pagar.entries()) {
    const codigo = u.idDe(await u.api('POST', '/contas_pagar/', {
      filial: 1, fornecedor: fornecedores[i % fornecedores.length], documento: `PSI-${String(i + 1).padStart(4, '0')}`, parcela: 1, valor: m.valor, vencimento: m.vencimento, data_lancamento: u.dia(0),
      centro_custo: base.plano, depart: base.centro, tipo_pagamento: base.tipo, competencia: mes(m.vencimento), historico: m.historico,
    }));
    if (!codigo) continue;
    criados++;
    for (const a of m.acoes) await u.api('POST', '/contas_pagar/situacoes', { ...a, codigos: [codigo], confirmar: true });
    if (m.anexo) await u.api('POST', `/contas_pagar/${codigo}/anexos`, { arquivos: [{ nome: 'nota.pdf', descricao: m.anexo, conteudo: PDF }] });
  }
  ctx.contagem.titulos_situacoes = `${criados} títulos`;
}

module.exports = { gerar };
