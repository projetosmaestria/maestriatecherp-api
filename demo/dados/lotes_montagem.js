// Compras e Estoque > Lotes de montagem (tela refeita em 18/11/2026; API /lote_montagem, estoque pela rotina única).
// Pela API (o histórico de alterações e o log de estoque ficam reais):
//   aberto com pedido e responsáveis, aberto alterado (quantidade e responsável), aberto da empresa 2 (Loja Londrina),
//   finalizado, finalizado e reaberto; direto no banco (simulando o SAX desktop): um aberto com produção parcial (a
//   baixa da montagem pelo desktop marca PRODUZIDO; aqui sem movimento de estoque) e um lote automático do faturamento,
//   finalizado e sem setor (ORIGEM 0), e um lote automático de rotina (cad_lote.AUTOMATICO, aberto, com componente
//   pendente); a colaboradora Carla (2) só consulta (063.01), para os prints do "Acesso negado".
// Reexecutável: apaga antes os lotes que ele criou (observação "Demo:" nos produtos), devolvendo o estoque pelo log de
// estoque (o demo grava direto no banco, fora da regra da rotina única). Não mexe nos lotes de dados/lotes_series.js.
//   node demo/dados/lotes_montagem.js
const u = require('./util');

const MARCA = 'Demo: ';

async function limpar() {
  const T = u.T;
  const linhas = await u.sql(`SELECT DISTINCT LOTE CODIGO FROM ${T('principal', 'pro_lote')} WHERE OBSERVACAO LIKE ?`, [`${MARCA}%`]);
  for (const { CODIGO: codigo } of linhas) {
    // Desfaz no saldo o que a rotina aplicou (log de estoque: quantidade no setor de cada movimento)
    const logs = await u.sql(`SELECT PRODUTO, SETOR, QUANTIDADE_SETOR FROM ${T('xlog', 'log_estoque')} WHERE DOC_TIPO = 'LOTE_MONTAGEM' AND DOC_CHAVE = ?`, [String(codigo)]);
    for (const l of logs) {
      await u.sql(`UPDATE ${T('principal', 'prod_setor')} SET ESTOQUE = ESTOQUE - ? WHERE PRODUTO = ? AND SETOR = ? AND LIG_COD_REFERENCIA = 0`, [l.QUANTIDADE_SETOR, l.PRODUTO, l.SETOR]);
    }
    await u.sql(`DELETE FROM ${T('xlog', 'log_estoque')} WHERE DOC_TIPO = 'LOTE_MONTAGEM' AND DOC_CHAVE = ?`, [String(codigo)]);
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE LOTE_MONTAGEM_ID = ?`, [codigo]);
    for (const t of ['lotes_series_comp_lote', 'lotes_series_lote', 'comp_lote', 'pro_lote', 'resp_lote']) {
      await u.sql(`DELETE FROM ${T('principal', t)} WHERE LOTE = ?`, [codigo]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'cad_lote')} WHERE CODIGO = ?`, [codigo]);
    await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'cad_lote' AND REGISTRO_ID = ?`, [String(codigo)]).catch(() => {});
  }
  return linhas.length;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await limpar();
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, '063.01')`);

  const criar = (corpo) => u.api('POST', '/lote_montagem', corpo, { tolerar: true });
  const [pedido] = await u.sql(`SELECT o.CODIGO FROM ${T('principal', 'cad_orca')} o JOIN ${T('publico', 'cad_clie')} c ON c.CODIGO = o.CLIENTE
    WHERE o.SITUACAO IN ('AP', 'AI') AND o.FILIAL = 1 AND c.CODIGO < 9000 ORDER BY o.CODIGO LIMIT 1`);
  const codigos = {};

  // Aberto: quadro de distribuição para um pedido e kit de iluminação, com dois responsáveis
  codigos.aberto = await criar({
    setor: 2, responsaveis: [3, 5],
    produtos: [
      { produto: 147, quantidade: 2, pedido: pedido ? pedido.CODIGO : 0, observacao: `${MARCA}quadros para a obra do pedido` },
      { produto: 149, quantidade: 3, observacao: `${MARCA}kits para a loja` },
    ],
  });

  // Aberto e alterado depois (quantidade e responsável), para o histórico de alterações
  codigos.alterado = await criar({ setor: 2, responsaveis: [5], produtos: [{ produto: 148, quantidade: 4, observacao: `${MARCA}cavaletes de entrada` }] });
  if (codigos.alterado && codigos.alterado.codigo) {
    const atual = await u.api('GET', `/lote_montagem/${codigos.alterado.codigo}`, undefined, { tolerar: true });
    if (atual) {
      await u.api('PUT', `/lote_montagem/${atual.codigo}`, {
        setor: atual.origem, responsaveis: [5, 6],
        produtos: atual.produtos.map((p) => ({ item: p.item, produto: p.produto, quantidade: 6, observacao: p.observacao })),
      }, { tolerar: true });
    }
  }

  // Aberto da empresa 2 (Loja Londrina): só aparece para quem tem a empresa 2 liberada
  codigos.empresa2 = await criar({ setor: 7, responsaveis: [6], produtos: [{ produto: 149, quantidade: 2, observacao: `${MARCA}kits da loja de Londrina` }] });

  // Finalizado (movimenta o estoque) e finalizado + reaberto
  for (const [chave, corpo] of [
    ['finalizado', { setor: 2, responsaveis: [3], produtos: [{ produto: 148, quantidade: 2, observacao: `${MARCA}cavaletes montados` }, { produto: 149, quantidade: 1, observacao: `${MARCA}kit de mostruário` }] }],
    ['reaberto', { setor: 2, responsaveis: [5], produtos: [{ produto: 147, quantidade: 1, observacao: `${MARCA}quadro de reposição` }] }],
  ]) {
    const r = await criar(corpo);
    codigos[chave] = r;
    if (r && r.codigo) await u.api('POST', `/lote_montagem/${r.codigo}/efetivar`, {}, { tolerar: true });
  }
  if (codigos.reaberto && codigos.reaberto.codigo) await u.api('POST', `/lote_montagem/${codigos.reaberto.codigo}/reabrir`, {}, { tolerar: true });

  // Produção parcial (como a baixa da montagem do desktop: 2 de 5 produzidos; aqui sem movimento de estoque)
  codigos.parcial = await criar({ setor: 2, responsaveis: [3, 6], produtos: [{ produto: 149, quantidade: 5, observacao: `${MARCA}kits produzidos em etapas` }] });
  if (codigos.parcial && codigos.parcial.codigo) {
    await u.sql(`UPDATE ${T('principal', 'pro_lote')} SET PRODUZIDO = 2 WHERE LOTE = ?`, [codigos.parcial.codigo]);
    await u.sql(`UPDATE ${T('principal', 'comp_lote')} SET QTDE_MONTADA = QUANTIDADE * 2 / 5 WHERE LOTE = ?`, [codigos.parcial.codigo]);
  }

  // Dois abertos pequenos, com saldo dos componentes, para o "Finalizar selecionados"
  codigos.juntos1 = await criar({ setor: 2, responsaveis: [5], produtos: [{ produto: 147, quantidade: 1, observacao: `${MARCA}quadro para finalizar em conjunto` }] });
  codigos.juntos2 = await criar({ setor: 2, responsaveis: [6], produtos: [{ produto: 147, quantidade: 1, observacao: `${MARCA}quadro para finalizar em conjunto` }] });

  // Lote automático do faturamento (parâmetro "Montagem no faturamento" do desktop): finalizado, sem setor
  const codigoAuto = await u.inserir('principal', 'cad_lote', [{ DATA_ABERTURA: u.dia(-6), HORA_ABERTURA: '15:20:00', DATA_FECHAMENTO: u.dia(-6), HORA_FECHAMENTO: '15:20:00', USUARIO: 1, SITUACAO: 'F', ORIGEM: 0 }]);
  await u.inserir('principal', 'pro_lote', [{ LOTE: codigoAuto, ITEM: 1, PEDIDO: pedido ? pedido.CODIGO : 0, PRODUTO: 148, QTDE: 1, PRODUZIDO: 1, OBSERVACAO: `${MARCA}montado no faturamento` }]);
  codigos.automatico = { codigo: codigoAuto };

  // Lote automático de rotina (serviço de montagem, cad_lote.AUTOMATICO, script_lote_montagem_automatico.sql): aberto,
  // um item montado e um componente pendente; oculto na listagem por padrão e só para consulta na tela. Gravado direto
  // no banco, sem movimento de estoque (como a produção parcial acima)
  try {
    const codigoRotina = await u.inserir('principal', 'cad_lote', [{ DATA_ABERTURA: u.dia(0), HORA_ABERTURA: '12:05:00', USUARIO: 1, SITUACAO: 'A', ORIGEM: 2, AUTOMATICO: 'S' }]);
    await u.inserir('principal', 'pro_lote', [{ LOTE: codigoRotina, ITEM: 1, PRODUTO: 149, QTDE: 2, PRODUZIDO: 2, OBSERVACAO: `${MARCA}produção automática na venda` }]);
    const eng = await u.sql(`SELECT SEQ, SUBPRODUTO, QUANTIDADE FROM ${T('publico', 'com_prod')} WHERE PRODUTO = 149 ORDER BY SEQ`);
    if (eng.length) {
      await u.inserir('principal', 'comp_lote', eng.map((e, i) => ({
        LOTE: codigoRotina, ITEM: 1, SEQ: e.SEQ, SUBPRODUTO: e.SUBPRODUTO, QUANTIDADE: e.QUANTIDADE * 2, QTDE_SEPARADA: 0,
        QTDE_MONTADA: i === eng.length - 1 ? e.QUANTIDADE : e.QUANTIDADE * 2, // o último componente fica com metade pendente
      })));
    }
    codigos.rotina = { codigo: codigoRotina };
  } catch (e) {
    ctx.avisos.push(`lote automático de rotina não gerado (falta o script_lote_montagem_automatico.sql?): ${e.message}`);
  }

  const resumo = Object.entries(codigos).map(([k, v]) => `${k} ${v && v.codigo ? v.codigo : '-'}`).join(', ');
  if (ctx.contagem) ctx.contagem['lotes de montagem'] = Object.values(codigos).filter((v) => v && v.codigo).length;
  return resumo;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    const resumo = await gerar(ctx);
    console.log(`Lotes de montagem: ${resumo}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
