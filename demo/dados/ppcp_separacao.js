// PPCP > Ordens de produção > Separar estoque (424.05), PELA API: duas OPs abertas de grade de proteção, com tinta e
// selante com lote entre os componentes. A primeira (lote L-2612-SEP) tem a tinta toda separada e o selante em parte; a segunda (L-2612-SEP2)
// não tem separação e enxerga só o que sobrou dos lotes.
// Roda depois de dados/ppcp.js, dados/lotes_series.js e
// dados/faturamento_saida_casos.js (selante). Reexecutável: as OPs só são criadas quando ainda não existem com esses lotes.
//   node demo/dados/ppcp_separacao.js
const u = require('./util');

async function gerar(ctx = {}) {
  const T = u.T;
  const produto = async (campo, valor) => ((await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE ${campo} = ? ORDER BY CODIGO LIMIT 1`, [valor]))[0] || {}).c;
  const grade = await produto('NUM_ORIGINAL', 'PCP-08');
  const tinta = await produto('DESCRICAO', 'Tinta acrílica fosca branco neve 18 L (lote)');
  const selante = await produto('DESCRICAO', 'Selante PU branco 400 g (lote)');
  if (!grade || !tinta || !selante) { if (ctx.avisos) ctx.avisos.push('Separar estoque: rode antes dados/ppcp.js, dados/lotes_series.js e dados/faturamento_saida_casos.js (etapa ignorada).'); return { ignorado: true }; }
  const ordens = [];
  for (const [lote, quantidade] of [['L-2612-SEP', 12], ['L-2612-SEP2', 8]]) {
    const [ja] = await u.sql(`SELECT CODIGO c FROM ${T('producao', 'producoes')} WHERE LOTE = ? LIMIT 1`, [lote]);
    if (ja) { ordens.push(ja.c); continue; }
    const prep = await u.api('GET', `/ordens_producao/preparar?produto=${grade}&quantidade=${quantidade}`);
    const op = await u.api('POST', '/ordens_producao', {
      produto: grade, quantidade, inicio: `${u.dia(-1)} 08:00`, lote, setor_acabado: 2,
      observacoes: 'Demonstração: separação de estoque dos componentes com lote.',
      componentes: [...prep.componentes.map((c) => ({ produto: c.produto, quantidade: c.quantidade, setor: 2 })), { produto: tinta, quantidade: quantidade / 4, setor: 1 }, { produto: selante, quantidade: quantidade / 2, setor: 1 }],
    });
    ordens.push(op.codigo);
    if (lote !== 'L-2612-SEP') continue;
    // Tinta toda separada; selante em parte
    const { componentes } = await u.api('GET', `/ordens_producao/${op.codigo}/separacao`);
    const corpo = [];
    for (const [i, c] of componentes.entries()) {
      const { lotes } = await u.api('GET', `/lotes_series/saldos?produto=${c.produto}&setor=${c.setor}&com_saldo=1&producao=${op.codigo}&item=${c.item}&separacao=1`);
      let falta = i === 0 ? c.previsto : Math.ceil(c.previsto / 2);
      const escolhidos = [];
      for (const l of lotes.filter((x) => !x.vencido)) {
        const usar = Math.min(falta, l.saldo);
        if (usar > 0) { escolhidos.push({ lote_serie_id: l.id, quantidade: usar }); falta -= usar; }
      }
      if (escolhidos.length) corpo.push({ item: c.item, produto: c.produto, lotes: escolhidos });
    }
    if (corpo.length) await u.api('PUT', `/ordens_producao/${op.codigo}/separacao`, { componentes: corpo });
  }
  if (ctx.contagem) ctx.contagem['separar estoque (OPs)'] = ordens.join(', ');
  return { ordens };
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log('Separar estoque:', JSON.stringify(await gerar(ctx)));
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
