// Contas a receber > Alteração dinâmica (prints da wiki e testes de tela): títulos em aberto variados da vendedora
// Juliana Prado (4) — manuais pela API (com histórico real), de nota fiscal com comissão (uma já paga), descontado, com
// bloqueto em remessa, com rateio, agrupado em outro título, sem vencimento e um de outra empresa —, o módulo Projeto
// liberado (empresas_liberacao) para a troca de projeto, a Juliana com a 153.01 e sem a 153.02 (o vendedor dos títulos
// de nota fica) e sem as 141.03/.04/.05, e o Marcos Antunes (5) consultando todos os recebimentos sem a 153 (prints do
// "Acesso Negado"). Tudo fictício. Reexecutável (apaga e recria o que gerou: documentos RAD-).
const u = require('./util');

async function gerar(ctx) {
  const T = u.T;
  // 1. Limpeza do que esta etapa gerou antes
  const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'RAD-%'`)).map((x) => x.c);
  if (antigos.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_rateio')} WHERE RECEBER_ID IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('principal', 'comis_pgto')} WHERE COD_REC IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (?)`, [antigos]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'comis_pgto')} WHERE COD_REC > 0 AND DATA_CADASTRO = '2026-01-02' AND SINCRONIZADO = 9`);

  // 2. Módulo Projeto liberado (o desktop grava a liberação vinda da Xkey; aqui só o Projeto e os módulos básicos)
  if (await u.existeTabela('principal', 'empresas_liberacao')) {
    await u.sql(`DELETE FROM ${T('principal', 'empresas_liberacao')}`);
    await u.inserir('principal', 'empresas_liberacao', [{
      LIG_ID_EMPRESA: 1, VERIFICACAO_DATA: u.dia(0), VERIFICACAO_HORA: '08:00:00', HASH: 'demo', VENDA: 'True', COMPRA: 'True', FINANCEIRO: 'True', PROJETO: 'True',
    }]);
  }

  // 3. Títulos manuais pela API (empresa 1, Juliana como vendedora)
  const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);
  const [servico] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' AND CODIGO <> ? ORDER BY NOME LIKE '%servi%' DESC, CODIGO LIMIT 1`, [plano.c]);
  const centros = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 3`)).map((x) => x.c);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 8 OFFSET 12`)).map((x) => x.c);
  const [conta] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} ORDER BY CODIGO LIMIT 1`);
  const lista = [
    { documento: 'RAD-0201', valor: 1240, vencimento: u.dia(10), tipo: 2, historico: 'Manutenção preventiva - novembro' },
    { documento: 'RAD-0202', valor: 860.4, vencimento: u.dia(20), tipo: 2, historico: 'Venda de acessórios (pedido balcão)' },
    { documento: 'RAD-0203', valor: 2315.75, vencimento: u.dia(-3), tipo: 3, historico: 'Instalação de esquadrias - medição 2' },
    { documento: 'RAD-0204', valor: 3900, vencimento: u.dia(30), tipo: 2, historico: 'Duplicata descontada no banco' },
    { documento: 'RAD-0205', valor: 1575, vencimento: u.dia(15), tipo: 2, historico: 'Boleto já enviado ao banco', bloqueto: '00098765' },
    { documento: 'RAD-0206', valor: 5000, vencimento: u.dia(45), tipo: 6, historico: 'Projeto de reforma - entrada (rateada)' },
    { documento: 'RAD-0207', valor: 720, vencimento: u.dia(8), tipo: 3, historico: 'Parcela agrupada em outro título' },
    { documento: 'RAD-0208', valor: 410, vencimento: u.dia(12), tipo: 3, historico: 'Título lançado sem vencimento no desktop' },
  ];
  const criados = [];
  for (const [i, m] of lista.entries()) {
    const r = await u.api('POST', '/contas_receber/', {
      filial: 1, cliente: clientes[i % clientes.length], documento: m.documento, vendedor: 4, valor: m.valor, vencimento: m.vencimento,
      tipo_recebimento: m.tipo, plano_financeiro: plano.c, centro_custo: centros[i % centros.length] || 0,
      competencia: `${m.vencimento.slice(5, 7)}/${m.vencimento.slice(0, 4)}`, historico: m.historico, num_bloqueto: m.bloqueto || '',
    });
    criados.push({ ...m, codigo: u.idDe(r) });
  }
  const porDoc = (d) => criados.find((c) => c.documento === d).codigo;
  // Uma alteração real para o histórico
  await u.api('PUT', `/contas_receber/${porDoc('RAD-0202')}`, { vencimento: u.dia(22) });
  // Descontado no banco, enviado ao banco, agrupado em outro e sem vencimento (situações gravadas pelo desktop)
  if (conta) await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET CONTA_DESCONTO = ?, DATA_DESCONTO = ? WHERE CODIGO = ?`, [conta.c, u.dia(-2), porDoc('RAD-0204')]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET EM_REMESSA = 'S', IMPRESSO = 'S' WHERE CODIGO = ?`, [porDoc('RAD-0205')]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET AGRUP_DESTINO = 902 WHERE CODIGO = ?`, [porDoc('RAD-0207')]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET VENCIMENTO = '0000-00-00' WHERE CODIGO = ?`, [porDoc('RAD-0208')]);
  // Rateio 70% vendas / 30% serviços
  if (plano && servico) {
    await u.inserir('financeiro', 'ct_rateio', [
      { PAGAR_ID: 0, RECEBER_ID: porDoc('RAD-0206'), PLANO_ID: plano.c, CENTROCUSTO_ID: centros[0] || 0, PROJETO_ID: 0, ATIVIDADE_ID: 0, VALOR: 3500, PERCENTUAL: 70, USUARIO_ID: 1 },
      { PAGAR_ID: 0, RECEBER_ID: porDoc('RAD-0206'), PLANO_ID: servico.c, CENTROCUSTO_ID: centros[1] || 0, PROJETO_ID: 0, ATIVIDADE_ID: 0, VALOR: 1500, PERCENTUAL: 30, USUARIO_ID: 1 },
    ]);
  }
  // Um da empresa 2, que a Juliana não tem liberada (não aparece para ela; pela API, 404)
  const r2 = await u.api('POST', '/contas_receber/', {
    filial: 2, cliente: clientes[0], documento: 'RAD-0209', vendedor: 4, valor: 990, vencimento: u.dia(18), tipo_recebimento: 2, plano_financeiro: plano.c,
    centro_custo: centros[0] || 0, competencia: `${u.dia(18).slice(5, 7)}/${u.dia(18).slice(0, 4)}`, historico: 'Venda na filial de Londrina',
  }, { tolerar: true });
  if (r2) criados.push({ documento: 'RAD-0209', codigo: u.idDe(r2) });

  // 4. Títulos de nota fiscal em aberto da Juliana, com a comissão gerada no faturamento (uma já paga)
  const livre = `VALOR_PAGO = 0 AND IFNULL(AGRUP_DESTINO, 0) = 0 AND IFNULL(AGRUP_ORIGEM, 0) = 0 AND CHAVE_MVTO > 0 AND FILIAL = 1 AND TRIM(NUM_BLOQUETO) = ''
    AND CARTORIO <= '1900-01-01' AND CAUCAO <= '1900-01-01' AND INADIMPLENCIA <= '1900-01-01' AND VENCIMENTO > ?`;
  const notas = await u.sql(`SELECT CODIGO, CHAVE_MVTO, VALOR, VENCIMENTO FROM ${T('financeiro', 'ct_receb')} WHERE ${livre}
    AND CODIGO NOT IN (SELECT COD_REC FROM ${T('principal', 'comis_pgto')}) ORDER BY VENCIMENTO, CODIGO LIMIT 3`, [u.dia(0)]);
  for (const [i, t] of notas.entries()) {
    await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET VENDEDOR = 4 WHERE CODIGO = ?`, [t.CODIGO]);
    const comissao = Math.round(Number(t.VALOR) * 3) / 100; // 3%
    await u.inserir('principal', 'comis_pgto', [{
      COD_NF: t.CHAVE_MVTO, VEND: 4, COD_REC: t.CODIGO, DATA_CADASTRO: '2026-01-02', VENCIMENTO: t.VENCIMENTO, BASE: t.VALOR, COMISSAO: comissao,
      comis_paga: i === 2 ? comissao : 0, DATA_PGTO: i === 2 ? u.dia(-1) : '0000-00-00', LIBERADO: i === 2 ? 'S' : 'N', TIPO_LIB: 'A', SINCRONIZADO: 9,
    }]);
  }

  // 5. Permissões: Juliana com a 153.01 (sem a 153.02 e sem as 141.03/.04/.05); Marcos consulta todos os recebimentos sem a 153
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR IN (4, 5) AND (OPCOES LIKE '153.%' OR (VENDEDOR = 5 AND (OPCOES LIKE '102.%' OR OPCOES IN ('141.07', '154.01'))))`);
  await u.inserir('principal', 'permissoes', [
    { VENDEDOR: 4, OPCOES: '153.01' },
    ...['102.01', '102.14', '102.39', '141.07', '154.01'].map((o) => ({ VENDEDOR: 5, OPCOES: o })),
  ]);

  ctx.contagem.receber_alteracao = `${criados.length} manuais, ${notas.length} de nota com comissão`;
}

module.exports = { gerar };
