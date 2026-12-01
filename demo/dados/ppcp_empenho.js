// PPCP > Ajuste de empenho (tela de operação por OP, permissão 1038; API /ordens_producao/:id/empenho*), tudo PELA API
// para o histórico ter inclusões e alterações reais:
//   1. OP aberta da "Grade de proteção para janela" (4 un., lote L-2611-EMP, responsável Rafael) com a tinta (controla
//      lote) incluída nos componentes; uma perda APONTADA na operação (baixa 1 tubo do estoque na hora), o ajuste parcial
//      (tubo, eletrodo e tinta com um lote dentro da validade; os demais sem utilizado), uma perda registrada no ajuste (tubo → sucata,
//      solda com defeito), uma segunda gravação (eletrodo 1 → 2) e um componente incluído (tubo 30 x 30); a tentativa de
//      excluir o tubo com baixa responde 409 (conferida aqui);
//   2. OP encerrada (Grade, 2 un., lote L-2611-EMPE, responsável Rafael): ajuste gravado e encerramento pela API
//      (POST /ordens_producao/:id/encerrar) — o ajuste dela abre só para consulta;
//   3. produto destino das perdas "Sucata de aço (kg)" (cópia do cadastro de um produto do demo);
//   4. Rafael (3) com só a 1038.01 (Consultar) no grupo 1038, para os avisos de "Acesso Negado" dos botões.
// Roda depois de dados/ppcp.js e dados/lotes_series.js (tinta com lotes no setor Loja). Reexecutável: as OPs só são
// criadas quando ainda não existe OP com o lote L-2611-EMP.
//   node demo/dados/ppcp_empenho.js
const u = require('./util');

const LOTE_ABERTA = 'L-2611-EMP';
const LOTE_ENCERRADA = 'L-2611-EMPE';
const RAFAEL = 3;

/** Produto destino das perdas: cópia do cadastro do produto 14 (como dados/lotes_series.js), sem estoque. */
async function produtoSucata() {
  const T = u.T;
  const descricao = 'Sucata de aço (kg)';
  const [ja] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO = ?`, [descricao]);
  if (ja) return ja.CODIGO;
  const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME <> 'CODIGO' ORDER BY ORDINAL_POSITION`, [`${u.PREFIXO}_publico`])).map((l) => l.c);
  const fixos = { DESCRICAO: descricao, DESCR_REDUZ: descricao, CONTR_LOTE_SERIE: 'N', NUM_ORIGINAL: '', NUM_FABRICANTE: '', CUSTO_MEDIO: 1.2, ULT_CUSTO: 1.2, ATIVO: 'S', BLOQ_RECALC: 'N' };
  const r = await u.sql(`INSERT INTO ${T('publico', 'cad_prod')} (${cols.map((c) => `\`${c}\``).join(', ')})
    SELECT ${cols.map((c) => (fixos[c] !== undefined ? '?' : `\`${c}\``)).join(', ')} FROM ${T('publico', 'cad_prod')} WHERE CODIGO = 14`,
  cols.filter((c) => fixos[c] !== undefined).map((c) => fixos[c]));
  await u.inserir('publico', 'unid_prod', [{ PRODUTO: r.insertId, ITEM: 1, DESCRICAO: 'Quilograma', SIGLA: 'KG', FATOR_VAL: 1, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: 'S' }]);
  return r.insertId;
}

async function gerar(ctx = {}) {
  const T = u.T;
  const avisar = (m) => { if (ctx.avisos) ctx.avisos.push(`Ajuste de empenho: ${m}`); };
  const prod = Object.fromEntries((await u.sql(`SELECT NUM_ORIGINAL ref, CODIGO id FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL IN ('PCP-01', 'PCP-02', 'PCP-04', 'PCP-08')`)).map((l) => [l.ref, Number(l.id)]));
  const [tinta] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO = 'Tinta acrílica fosca branco neve 18 L (lote)'`);
  const [loteTinta] = tinta ? await u.sql(`SELECT ls.CODIGO c FROM ${T('publico', 'lotes_series')} ls JOIN ${T('principal', 'lote_serie_setor')} s ON s.LOTE_SERIE = ls.CODIGO AND s.SETOR = 1
    WHERE ls.PRODUTO = ? AND s.ESTOQUE >= 1 AND ls.DATA_VALID > CURDATE() + INTERVAL 30 DAY ORDER BY ls.DATA_VALID LIMIT 1`, [tinta.c]) : [];
  if (!prod['PCP-08'] || !prod['PCP-01'] || !tinta || !loteTinta) {
    avisar('rode antes dados/ppcp.js e dados/lotes_series.js (etapa ignorada).');
    return { ignorado: true };
  }
  const grade = prod['PCP-08'];
  const tubo = prod['PCP-01'];
  const eletrodo = prod['PCP-04'];
  const sucata = await produtoSucata();

  // Rafael: no grupo 1038 só a Consultar (os botões Gravar, Incluir componente, Registrar perda e Imprimir mostram o aviso)
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = ? AND OPCOES LIKE '1038.%'`, [RAFAEL]);
  await u.inserir('principal', 'permissoes', [{ VENDEDOR: RAFAEL, OPCOES: '1038.01' }]);

  const [ja] = await u.sql(`SELECT CODIGO c FROM ${T('producao', 'producoes')} WHERE LOTE = ? LIMIT 1`, [LOTE_ABERTA]);
  if (ja) return { aberta: ja.c, reaproveitada: true };

  const dia = (n, h) => `${u.dia(n)} ${h}`;
  const item = (e, produto) => (e.componentes.find((c) => Number(c.produto) === produto) || {}).item;
  const criar = async (quantidade, lote, observacoes, extras = []) => {
    const prep = await u.api('GET', `/ordens_producao/preparar?produto=${grade}&quantidade=${quantidade}`);
    // Matérias-primas no setor 2 (Depósito), onde têm saldo (dados/ppcp.js); a tinta, no setor 1 (Loja), onde estão os lotes
    const componentes = prep.componentes.map((c) => ({ produto: c.produto, quantidade: c.quantidade, setor: 2 })).concat(extras);
    return u.api('POST', '/ordens_producao', { produto: grade, quantidade, inicio: dia(-1, '08:00'), lote, responsavel: RAFAEL, observacoes, componentes });
  };

  // Saldo das matérias-primas da grade no Depósito (a bucha não tinha saldo): entrada por acerto de estoque, para o
  // ajuste e o encerramento não deixarem o estoque negativo
  const estrutura = await u.sql(`SELECT c.SUBPRODUTO produto, COALESCE(s.ESTOQUE, 0) estoque FROM ${T('publico', 'com_prod')} c
    LEFT JOIN ${T('principal', 'prod_setor')} s ON s.PRODUTO = c.SUBPRODUTO AND s.SETOR = 2 WHERE c.PRODUTO = ?`, [grade]);
  const repor = estrutura.filter((c) => Number(c.estoque) < 10).map((c) => ({ produto: Number(c.produto), ent_sai: 'E', quantidade: Math.ceil(20 - Number(c.estoque)) }));
  if (repor.length) await u.api('POST', '/acerto_estoque', { setor: 2, historico: 'Demonstração: reposição das matérias-primas da produção', itens: repor });

  // ---------- 1. OP aberta com ajuste parcial ----------
  const a = await criar(4, LOTE_ABERTA, 'Demonstração: ajuste de empenho em andamento (perda apontada, lote da tinta e perda no ajuste).', [{ produto: tinta.c, quantidade: 1, setor: 1 }]);
  // Perda apontada na primeira operação (Início e Fim pelo painel): baixa 1 tubo do estoque na hora e soma ao perdido
  const [op1] = await u.sql(`SELECT ID id FROM ${T('producao', 'operacao_producao')} WHERE PRODUCAO = ? ORDER BY SEQUENCIA, ID LIMIT 1`, [a.codigo]);
  await u.api('POST', '/operacoes/apontamento_lote', { ids: [op1.id], tipo: 'INICIO' });
  await u.api('POST', '/operacoes/apontamento_lote', { ids: [op1.id], tipo: 'FIM', perdasEngenharia: [{ opId: op1.id, produtoPerda: tubo, quantidade: 1, motivoId: 1 }] });

  let e = await u.api('GET', `/ordens_producao/${a.codigo}/empenho`);
  const itTubo = item(e, tubo); const itEletrodo = item(e, eletrodo); const itTinta = item(e, tinta.c);
  const tuboPrevisto = e.componentes.find((c) => c.item === itTubo).previsto;
  // Ajuste parcial: tubo (utilizado = previsto, perdido 1 = o já baixado), eletrodo 1 e a tinta com o lote; os demais sem utilizado
  await u.api('PUT', `/ordens_producao/${a.codigo}/empenho`, { componentes: [
    { item: itTubo, produto: tubo, utilizado: tuboPrevisto, perdido: 1, setor: 2 },
    { item: itEletrodo, produto: eletrodo, utilizado: 1, perdido: 0, setor: 2 },
    { item: itTinta, produto: tinta.c, utilizado: 1, perdido: 0, setor: 1, lotes: [{ lote_serie_id: loteTinta.c, quantidade: 1, tipo: 'U' }] },
  ] });
  // Perda registrada no ajuste: 1 tubo com solda com defeito vai para a sucata (perdido do tubo 1 → 2)
  await u.api('POST', `/ordens_producao/${a.codigo}/empenho/perdas`, { item: itTubo, produto_destino: sucata, motivo: 2, quantidade: 1, perdido_componente: 2 });
  // Segunda gravação (alteração no histórico): eletrodo 1 → 2
  await u.api('PUT', `/ordens_producao/${a.codigo}/empenho`, { componentes: [{ item: itEletrodo, produto: eletrodo, utilizado: 2, perdido: 0, setor: 2 }] });
  // Componente incluído durante a produção
  if (prod['PCP-02']) await u.api('POST', `/ordens_producao/${a.codigo}/empenho/componentes`, { produto: prod['PCP-02'], quantidade: 1, setor: 2 });
  // Excluir o tubo (com baixa da perda apontada) é recusado com 409
  const antes = u.falhas.length;
  await u.api('DELETE', `/ordens_producao/${a.codigo}/empenho/componentes/${itTubo}`, undefined, { tolerar: true });
  if (u.falhas.length > antes && /409/.test(u.falhas[u.falhas.length - 1])) u.falhas.pop();
  else avisar(`excluir o componente com baixa na OP ${a.codigo} deveria responder 409.`);
  e = await u.api('GET', `/ordens_producao/${a.codigo}/empenho`);
  const tuboAberta = e.componentes.find((c) => c.item === itTubo);
  if (!tuboAberta || tuboAberta.perdido !== 2 || tuboAberta.baixado_perda !== 1) avisar(`OP ${a.codigo}: o tubo deveria ter perdido 2 com 1 já baixado no apontamento.`);

  // ---------- 2. OP encerrada (ajuste só para consulta) ----------
  const b = await criar(2, LOTE_ENCERRADA, 'Demonstração: ordem encerrada depois do ajuste de empenho.');
  const eb = await u.api('GET', `/ordens_producao/${b.codigo}/empenho`);
  await u.api('PUT', `/ordens_producao/${b.codigo}/empenho`, { componentes: eb.componentes.map((c) => ({ item: c.item, produto: c.produto, utilizado: c.previsto, perdido: c.produto === tubo ? 1 : 0, setor: 2 })) });
  await u.sql(`UPDATE ${T('producao', 'apontamento')} SET SITUACAO = 'FINALIZADO' WHERE PRODUCAO = ?`, [b.codigo]);
  await u.sql(`UPDATE ${T('producao', 'operacao_producao')} SET SITUACAO = 'FINALIZADA' WHERE PRODUCAO = ?`, [b.codigo]);
  const prev = await u.api('GET', `/ordens_producao/${b.codigo}/encerramento`);
  await u.api('POST', `/ordens_producao/${b.codigo}/encerrar`, {
    setor_acabado: 2, alterar_custo_medio: false,
    componentes: prev.componentes.map((c) => ({ item: c.item, produto: c.produto, utilizado: c.utilizado || c.previsto, perdido: c.perdido || 0, setor: c.setor || 2 })),
  });

  // Conferência: em nenhuma OP aberta o perdido do empenho fica menor que o já baixado como perda no apontamento
  const incoerentes = await u.sql(`SELECT m.CHAVE_MVTO op, m.ITEM item, SUM(m.QUANTIDADE) baixado, MAX(ae.PERDIDO) perdido
    FROM ${T('principal', 'mvto_produtos')} m JOIN ${T('producao', 'producoes')} p ON p.CODIGO = m.CHAVE_MVTO AND p.SITUACAO = 'A'
    JOIN ${T('producao', 'ajuste_empenho')} ae ON ae.PRODUCAO = m.CHAVE_MVTO AND ae.ITEM = m.ITEM AND ae.PRODUTO = m.PRODUTO
    WHERE m.TIPO = 'PU' AND m.COMPLEMENTO LIKE 'Perda no apontamento%' GROUP BY m.CHAVE_MVTO, m.ITEM HAVING SUM(m.QUANTIDADE) > MAX(ae.PERDIDO) + 0.0000001`);
  incoerentes.forEach((x) => avisar(`OP ${x.op} item ${x.item}: perdido ${Number(x.perdido)} menor que o já baixado no apontamento (${Number(x.baixado)}).`));

  if (ctx.contagem) ctx.contagem['ajuste de empenho (OPs)'] = `${a.codigo} aberta, ${b.codigo} encerrada`;
  return { aberta: a.codigo, encerrada: b.codigo };
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log('Ajuste de empenho:', JSON.stringify(await gerar(ctx)));
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
