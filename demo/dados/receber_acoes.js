// Dados da tela de Contas a receber (listagem, prévia, "Mais ações" e posts da wiki): competência no formato do desktop
// (MM/AAAA), títulos lançados à mão pela API (com histórico de alterações real), um título com bloqueto e linha
// digitável, títulos em cartório, caução e perdido (filtro avançado), um agrupamento (dois títulos agrupados em um),
// rateio, históricos de cobrança com promessa, um título duplicado e a vendedora Juliana Prado (colaboradora 4) com
// acesso só aos próprios recebimentos (102.01 sem 102.14) e sem Novo/Excluir, para os prints de "Acesso Negado".
// Tudo fictício. Reexecutável (apaga e recria o que gerou: documentos RCB-; cartório, caução e perdido são zerados antes).
const u = require('./util');


async function gerar(ctx) {
  const T = u.T;
  // 1. Competência como o desktop grava (MM/AAAA); o gerador antigo gravava AAAA-MM
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET COMPETENCIA = CONCAT(SUBSTRING(COMPETENCIA, 6, 2), '/', SUBSTRING(COMPETENCIA, 1, 4)) WHERE COMPETENCIA REGEXP '^[0-9]{4}-[0-9]{2}'`);

  // 2. Limpeza do que esta etapa gerou antes
  const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'RCB-%'`)).map((x) => x.c);
  if (antigos.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'hist_cob')} WHERE CODIGO_CR IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_rateio')} WHERE RECEBER_ID IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (?)`, [antigos]);
  }
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET AGRUP_DESTINO = 0 WHERE AGRUP_DESTINO = 901`);
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET HISTORICO = REPLACE(CAST(HISTORICO AS CHAR), ' [demo:cobranca]', '') WHERE CAST(HISTORICO AS CHAR) LIKE '%[demo:cobranca]%'`);
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET CARTORIO = '0000-00-00', CAUCAO = '0000-00-00', INADIMPLENCIA = '0000-00-00' WHERE CARTORIO > '1900-01-01' OR CAUCAO > '1900-01-01' OR INADIMPLENCIA > '1900-01-01'`);
  await u.sql(`DELETE FROM ${T('financeiro', 'hist_cob')} WHERE historico_cobranca LIKE '%[demo]%'`).catch(() => {});

  // 3. Títulos lançados à mão pela API (empresa 1, plano de vendas, tipos boleto/PIX/transferência)
  const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);
  const [servico] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE '%servi%' ORDER BY CODIGO LIMIT 1`);
  const centros = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} ORDER BY CODIGO LIMIT 3`)).map((x) => x.c);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 12`)).map((x) => x.c);
  const manuais = [
    { documento: 'RCB-0101', cliente: clientes[0], vendedor: 4, valor: 1850, vencimento: u.dia(12), tipo: 2, historico: 'Locação de andaimes - outubro', bloqueto: '00012345' },
    { documento: 'RCB-0102', cliente: clientes[1], vendedor: 4, valor: 640.5, vencimento: u.dia(-9), tipo: 3, historico: 'Reembolso de frete combinado com o cliente' },
    { documento: 'RCB-0103', cliente: clientes[2], vendedor: 1, valor: 3200, vencimento: u.dia(3), tipo: 6, historico: 'Serviço de corte e dobra de vergalhões', servico: true },
    { documento: 'RCB-0104', cliente: clientes[3], vendedor: 1, valor: 980, vencimento: u.dia(-35), tipo: 2, historico: 'Acordo de renegociação - parcela 1/2' },
    { documento: 'RCB-0105', cliente: clientes[3], vendedor: 1, valor: 980, vencimento: u.dia(25), tipo: 2, historico: 'Acordo de renegociação - parcela 2/2' },
    { documento: 'RCB-0106', cliente: clientes[4], vendedor: 4, valor: 455.9, vencimento: u.dia(0), tipo: 3, historico: 'Venda de sobras de obra (sem nota)' },
    { documento: 'RCB-0107', cliente: clientes[5], vendedor: 1, valor: 12500, vencimento: u.dia(40), tipo: 6, historico: 'Contrato de fornecimento - entrada', servico: true },
  ];
  const criados = [];
  for (const [i, m] of manuais.entries()) {
    const r = await u.api('POST', '/contas_receber/', {
      filial: 1, cliente: m.cliente, documento: m.documento, vendedor: m.vendedor, valor: m.valor, vencimento: m.vencimento,
      tipo_recebimento: m.tipo, plano_financeiro: (m.servico && servico ? servico.c : plano.c), centro_custo: centros[i % centros.length] || 0,
      competencia: `${m.vencimento.slice(5, 7)}/${m.vencimento.slice(0, 4)}`, historico: m.historico, num_bloqueto: m.bloqueto || '',
    });
    criados.push({ ...m, codigo: u.idDe(r) });
  }
  // Alterações reais para o histórico (vencimento prorrogado e valor corrigido)
  const [a, b2] = criados;
  await u.api('PUT', `/contas_receber/${a.codigo}`, { vencimento: u.dia(15), historico: 'Locação de andaimes - outubro (vencimento prorrogado a pedido do cliente)' });
  await u.api('PUT', `/contas_receber/${b2.codigo}`, { valor: 690.5 });
  // Boleto com linha digitável (o boleto é registrado no banco pelo desktop)
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET LINHA_DIGITAVEL = '00190000090012345678901234567894198760000185000', EM_REMESSA = 'S', IMPRESSO = 'S' WHERE CODIGO = ?`, [a.codigo]);
  // Duplicado (documento com *)
  await u.api('POST', `/contas_receber/${criados[4].codigo}/duplicar`, {});

  // 4. Cobrança: históricos com promessa de pagamento, cartório, caução e perdido
  const vencido = criados[3].codigo;
  for (const h of ['Liguei para o financeiro do cliente; pediram o boleto atualizado por e-mail.', 'Cliente confirmou o pagamento para a próxima semana.']) {
    await u.api('POST', `/contas_receber/${vencido}/historico_cobranca`, { historico: h, promessa: h.includes('próxima') ? u.dia(7) : undefined });
  }
  await u.api('POST', `/contas_receber/${criados[1].codigo}/historico_cobranca`, { historico: 'Enviado lembrete pelo WhatsApp.' });
  const pendentesNf = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_receb')} WHERE CHAVE_MVTO > 0 AND VALOR_PAGO = 0 AND VENCIMENTO < ? ORDER BY VENCIMENTO LIMIT 3`, [u.dia(-20)])).map((x) => x.c);
  const marcas = [['CARTORIO', u.dia(-6)], ['CAUCAO', u.dia(-4)], ['INADIMPLENCIA', u.dia(-2)]];
  for (const [i, c] of pendentesNf.entries()) {
    await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET ${marcas[i][0]} = ? WHERE CODIGO = ?`, [marcas[i][1], c]);
  }

  // 5. Agrupamento: dois títulos de faturamento em aberto do mesmo cliente agrupados em um (gerado por agrupamento)
  const livre = `VALOR_PAGO = 0 AND IFNULL(AGRUP_DESTINO, 0) = 0 AND IFNULL(AGRUP_ORIGEM, 0) = 0 AND CHAVE_MVTO > 0 AND CARTORIO <= '1900-01-01' AND CAUCAO <= '1900-01-01' AND INADIMPLENCIA <= '1900-01-01'`;
  const [dono] = await u.sql(`SELECT CLIENTE c FROM ${T('financeiro', 'ct_receb')} WHERE ${livre} GROUP BY CLIENTE HAVING COUNT(*) >= 2 ORDER BY CLIENTE LIMIT 1`);
  if (dono) {
    const dois = await u.sql(`SELECT * FROM ${T('financeiro', 'ct_receb')} WHERE ${livre} AND CLIENTE = ? ORDER BY VENCIMENTO, CODIGO LIMIT 2`, [dono.c]);
    const total = Math.round((Number(dois[0].VALOR) + Number(dois[1].VALOR)) * 100) / 100;
    await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET AGRUP_DESTINO = 901 WHERE CODIGO IN (?, ?)`, [dois[0].CODIGO, dois[1].CODIGO]);
    const x = dois[0];
    await u.sql(`INSERT INTO ${T('financeiro', 'ct_receb')} (FILIAL, DOCUMENTO, CLIENTE, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, TIPO_RECEBIMENTO,
        COMPETENCIA, VENDEDOR, DATA_LANCAMENTO, CHAVE_MVTO, PARCELA, AGRUP_ORIGEM, AGRUP_DESTINO)
      VALUES (?, 'RCB-AGRUP', ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?, 0, 1, 901, 0)`,
    [x.FILIAL, x.CLIENTE, total, u.dia(20), `Título gerado por agrupamento (origem: ${dois[0].CODIGO}, ${dois[1].CODIGO})`, x.CENTRO_CUSTO, x.DEPART, x.TIPO_RECEBIMENTO,
      `${u.dia(20).slice(5, 7)}/${u.dia(20).slice(0, 4)}`, x.VENDEDOR, u.dia(-1)]);
  }

  // 6. Rateio do contrato (60% vendas / 40% serviços)
  const contrato = criados[6];
  if (contrato.codigo && plano && servico) {
    await u.inserir('financeiro', 'ct_rateio', [
      { PAGAR_ID: 0, RECEBER_ID: contrato.codigo, PLANO_ID: plano.c, CENTROCUSTO_ID: centros[0] || 0, PROJETO_ID: 0, ATIVIDADE_ID: 0, VALOR: 7500, PERCENTUAL: 60, USUARIO_ID: 1 },
      { PAGAR_ID: 0, RECEBER_ID: contrato.codigo, PLANO_ID: servico.c, CENTROCUSTO_ID: centros[1] || 0, PROJETO_ID: 0, ATIVIDADE_ID: 0, VALOR: 5000, PERCENTUAL: 40, USUARIO_ID: 1 },
    ]);
  }

  // 7. Juliana Prado (4): consulta só os próprios recebimentos (sem 102.14), vê os de faturamento e os manuais,
  //    consulta e inclui históricos de cobrança; sem Novo (102.02), Alterar (102.03), Excluir (102.04) nem Baixar (102.08)
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 4 AND (OPCOES LIKE '102.%' OR OPCOES IN ('141.07', '154.01', '142.02'))`);
  await u.inserir('principal', 'permissoes', ['102.01', '102.05', '102.06', '141.07', '154.01'].map((o) => ({ VENDEDOR: 4, OPCOES: o })));

  ctx.contagem.contas_receber_acoes = `${criados.length} manuais, agrupamento, ${pendentesNf.length} em cobrança`;
}

module.exports = { gerar };
