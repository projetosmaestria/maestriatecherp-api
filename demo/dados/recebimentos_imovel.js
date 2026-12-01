// Imobiliária > Relatórios gerenciais > Recebimentos por imóvel: a tela lê os títulos de aluguel já criados por
// ordens_repasse.js (documentos "DEMO-REP-...", salas "Sala Demo 60x"), que cobrem os casos do relatório:
//   - pagos no mês passado em ordem de repasse DEFINITIVA (DEMO-REP-001, 004, 006) e em ordem ainda aberta (008);
//   - DEMO-REP-006/007 com DOIS proprietários (Sala Demo 603): agrupado por proprietário, aparece nos dois grupos;
//   - DEMO-REP-010: pago e sem ordem de repasse — o "não repassado" (aluguel a repassar sem lançamento definitivo);
//   - DEMO-REP-011: pendente (sem pagamento) no mês atual;
//   - lojas próprias (Loja Demo 50x, títulos "LojaDem/...", pendentes) e salas administradas.
// Este módulo só completa o cenário: juros e multa no pagamento do DEMO-REP-010 (pago com atraso) e o DEMO-REP-011 em
// cartório. Reexecutável (grava valores fixos nos mesmos títulos).
const u = require('./util');

async function gerar(ctx) {
  const T = u.T;
  const [atrasado] = await u.sql(`SELECT CODIGO, VALOR FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO = 'DEMO-REP-010'`);
  const [pendente] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO = 'DEMO-REP-011'`);
  if (!atrasado || !pendente) { ctx.avisos.push('Recebimentos por imóvel: rode antes o módulo das ordens de repasse (títulos DEMO-REP-...).'); return; }
  const juros = 27.5;
  const multa = 55;
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET JUROS = ?, VALOR_MULTA = ?, VALOR_PAGO = ? WHERE CODIGO = ?`,
    [juros, multa, Math.round((Number(atrasado.VALOR) + juros + multa) * 100) / 100, atrasado.CODIGO]);
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET CARTORIO = VENCIMENTO + INTERVAL 5 DAY WHERE CODIGO = ?`, [pendente.CODIGO]);
  ctx.contagem['Recebimentos por imóvel: títulos ajustados'] = 2;
}

module.exports = { gerar };
