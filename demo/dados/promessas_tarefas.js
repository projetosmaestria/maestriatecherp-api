// Promessas do cliente (Mais ações de Clientes, Recebimentos e Cobranças) e tarefas dos títulos (Recebimentos e
// Pagamentos; prints da wiki e testes de tela): dois clientes com promessa vencida e a vencer, promessa no histórico de
// cobrança de um título e tarefas abertas, atrasada e concluída. Fictício e reexecutável (documentos PRT- e PTP-).
const u = require('./util');

async function limpar(tabela, prefixo, tipo) {
  const codigos = (await u.sql(`SELECT CODIGO c FROM ${u.T('financeiro', tabela)} WHERE DOCUMENTO LIKE '${prefixo}%'`)).map((x) => x.c);
  if (!codigos.length) return;
  await u.sql(`DELETE FROM ${u.T('publico', 'projeto_tarefa')} WHERE CRM_TIPO = ? AND CRM_ID IN (?)`, [tipo, codigos]);
  if (tabela === 'ct_receb') await u.sql(`DELETE FROM ${u.T('financeiro', 'hist_cob')} WHERE CODIGO_CR IN (?)`, [codigos]);
  await u.sql(`DELETE FROM ${u.T('financeiro', tabela)} WHERE CODIGO IN (?)`, [codigos]);
}

async function gerar(ctx) {
  const T = u.T;
  await limpar('ct_receb', 'PRT-', 'R');
  await limpar('ct_pagar', 'PTP-', 'G');
  await u.sql(`DELETE FROM ${T('principal', 'promessa_cliente')}`);
  const mes = (d) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 3 OFFSET 2`)).map((x) => x.c);
  const [venda] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);

  const receber = [];
  for (const m of [
    { doc: 'PRT-0001', cliente: 0, valor: 1840, dias: -22, historico: 'Pedido 4810 - 1ª parcela' },
    { doc: 'PRT-0002', cliente: 0, valor: 1840, dias: 8, historico: 'Pedido 4810 - 2ª parcela' },
    { doc: 'PRT-0003', cliente: 1, valor: 965.4, dias: -9, historico: 'Pedido 4823' },
    { doc: 'PRT-0004', cliente: 2, valor: 2300, dias: 15, historico: 'Pedido 4831' },
  ]) {
    const vencimento = u.dia(m.dias);
    receber.push(u.idDe(await u.api('POST', '/contas_receber/', {
      filial: 1, cliente: clientes[m.cliente], documento: m.doc, parcela: 1, vendedor: 4, valor: m.valor, vencimento, tipo_recebimento: 2,
      plano_financeiro: venda ? venda.c : 0, competencia: mes(vencimento), historico: m.historico,
    })));
  }
  // Promessas passadas: a tela não aceita, por isso vão direto ao banco
  await u.inserir('principal', 'promessa_cliente', [
    { CLIENTE_ID: clientes[0], DATA: `${u.dia(-15)} 10:20:00`, USUARIO_ID: 4, DESCRICAO: 'Pediu prazo até receber do cliente dele.', PROMESSA_PAGAMENTO: `${u.dia(-6)} 00:00:00` },
    { CLIENTE_ID: clientes[1], DATA: `${u.dia(-7)} 15:05:00`, USUARIO_ID: 4, DESCRICAO: 'Vai pagar com o fechamento da semana.', PROMESSA_PAGAMENTO: `${u.dia(-2)} 00:00:00` },
  ]);
  await u.api('POST', `/cliente/${clientes[0]}/promessas`, { promessa: u.dia(5), descricao: 'Novo combinado: paga as duas parcelas juntas.' });
  if (receber[0]) {
    await u.inserir('financeiro', 'hist_cob', [{ CODIGO_CR: receber[0], DATA_LANCAMENTO: u.dia(-12), HORA_LANCAMENTO: '09:40:00', historico_cobranca: 'Falei com o financeiro: pagamento prometido para a semana seguinte.', PROMESSADEPAGAMENTO: `${u.dia(-4)} 00:00:00`, COD_USUARIO: 4 }]);
    await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET PROMESSADEPAGAMENTO = ? WHERE CODIGO = ?`, [`${u.dia(-4)} 00:00:00`, receber[0]]);
  }

  const [base] = await u.sql(`SELECT CENTRO_CUSTO plano, DEPART centro, TIPO_PAGAMENTO tipo FROM ${T('financeiro', 'ct_pagar')} WHERE FILIAL = 1 AND CENTRO_CUSTO > 0 AND TIPO_PAGAMENTO > 0 AND CHAVE_MVTO = 0 ORDER BY CODIGO LIMIT 1`);
  const fornecedores = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 2 OFFSET 1`)).map((x) => x.c);
  const pagar = [];
  for (const [i, m] of [
    { doc: 'PTP-0001', valor: 780, dias: 6, historico: 'Manutenção do ar-condicionado' },
    { doc: 'PTP-0002', valor: 3420.5, dias: 12, historico: 'Embalagens do mês' },
  ].entries()) {
    const vencimento = u.dia(m.dias);
    pagar.push(u.idDe(await u.api('POST', '/contas_pagar/', {
      filial: 1, fornecedor: fornecedores[i], documento: m.doc, parcela: 1, valor: m.valor, vencimento, data_lancamento: u.dia(0),
      centro_custo: base.plano, depart: base.centro, tipo_pagamento: base.tipo, competencia: mes(vencimento), historico: m.historico,
    })));
  }

  const tarefa = async (tipo, titulo, dados) => {
    if (!titulo) return null;
    const r = await u.api('POST', '/projeto_tarefa/titulos', { tipo, titulos: [titulo], responsavel_id: 4, ...dados });
    return r && r.tarefas ? r.tarefas[0] : null;
  };
  await tarefa('R', receber[0], { titulo: 'Ligar e confirmar o pagamento combinado', inicio_previsto: u.dia(-6), fim_previsto: u.dia(-3), prioridade: 3 });
  const feita = await tarefa('R', receber[0], { titulo: 'Enviar a segunda via do boleto', fim_previsto: u.dia(-8) });
  if (feita) await u.api('PUT', `/projeto_tarefa/${feita}/situacao`, { situacao: 'C', observacao_conclusao: 'Segunda via enviada por e-mail.' });
  await tarefa('R', receber[1], { fim_previsto: u.dia(7) });
  await tarefa('G', pagar[0], { titulo: 'Conferir a nota do serviço antes de pagar', fim_previsto: u.dia(4), prioridade: 3 });
  ctx.contagem.promessas_tarefas = `${receber.filter(Boolean).length + pagar.filter(Boolean).length} títulos`;
}

module.exports = { gerar };
