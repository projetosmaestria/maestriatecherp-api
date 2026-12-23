// PPCP > Ordens de produção > Encerramento parcial (424.08) e o estorno (424.09), PELA API: uma OP aberta de 10 grades
// (lote L-2612-PAR) com a última operação em andamento e três apontamentos: 3 un. já encerradas parcialmente e 4 + 2 un.
// produzidas, prontas para o próximo encerramento parcial.
// Roda depois de dados/ppcp.js. Reexecutável: a OP só é criada quando ainda não existe com o lote L-2612-PAR.
//   node demo/dados/ppcp_encerramento_parcial.js
const u = require('./util');

const LOTE = 'L-2612-PAR';

async function gerar(ctx = {}) {
  const T = u.T;
  const [grade] = await u.sql(`SELECT CODIGO id FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = 'PCP-08'`);
  if (!grade) { if (ctx.avisos) ctx.avisos.push('Encerramento parcial: rode antes dados/ppcp.js (etapa ignorada).'); return { ignorado: true }; }
  const [ja] = await u.sql(`SELECT CODIGO c FROM ${T('producao', 'producoes')} WHERE LOTE = ? LIMIT 1`, [LOTE]);
  if (ja) return { ordem: ja.c, reaproveitada: true };

  const prep = await u.api('GET', `/ordens_producao/preparar?produto=${grade.id}&quantidade=10`);
  const op = await u.api('POST', '/ordens_producao', {
    produto: grade.id, quantidade: 10, inicio: `${u.dia(-3)} 08:00`, lote: LOTE, setor_acabado: 2,
    observacoes: 'Demonstração: entrega em partes, com encerramento parcial.', componentes: prep.componentes.map((c) => ({ produto: c.produto, quantidade: c.quantidade, setor: 2 })),
  });
  const operacoes = await u.sql(`SELECT TRIM(COD_BARRAS) cb FROM ${T('producao', 'apontamento')} WHERE PRODUCAO = ? ORDER BY PRIORIDADE, ID_REGISTRO`, [op.codigo]);
  const apontar = (cb, dia, inicio, fim, produzido) => u.api('POST', `/apontamento/${cb}/apontamentos/manual`, { data_inicio: u.dia(dia), hora_inicio: inicio, data_fim: u.dia(dia), hora_fim: fim, produzido, perdido: 0 });
  for (const { cb } of operacoes.slice(0, -1)) {
    await apontar(cb, -3, '08:00', '11:30', 10);
    await u.api('POST', `/apontamento/${cb}/finalizar`, {});
  }
  const ultima = operacoes[operacoes.length - 1].cb;
  await apontar(ultima, -2, '08:00', '10:15', 3);
  await u.api('POST', `/ordens_producao/${op.codigo}/encerramento_parcial`, {});
  await apontar(ultima, -1, '08:00', '11:00', 4);
  await apontar(ultima, -1, '13:30', '15:00', 2);
  if (ctx.contagem) ctx.contagem['encerramento parcial (OP)'] = op.codigo;
  return { ordem: op.codigo };
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log('Encerramento parcial:', JSON.stringify(await gerar(ctx)));
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
