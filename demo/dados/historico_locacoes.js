// Imobiliária > Histórico de locações: observações manuais fictícias nas lojas demo (locações 80 a 84), gravadas pela
// própria API demo (para o histórico de alterações ter inclusão e alteração reais). Os registros automáticos já vêm da
// criação, aprovação e desativação das locações demo. Reexecutável: as observações demo anteriores (texto começando
// com um dos textos abaixo) são excluídas antes. Precisa da API demo no ar.
const u = require('./util');

const OBSERVACOES = [
  [80, 'Locatário pediu a segunda via do contrato; enviada por e-mail.'],
  [80, 'Vistoria de rotina no imóvel: tudo em ordem, sem pendências.'],
  [81, 'Combinado com o locatário o pagamento do reparo da fachada em 3 vezes, junto com o aluguel.'],
  [82, 'Locatário avisou que pretende renovar o contrato no vencimento.'],
  [83, 'Pedido de troca do titular do contrato em análise (documentos entregues).'],
];

async function gerar(ctx) {
  const T = u.T;
  await u.prepararApi();
  const antigas = await u.sql(`SELECT ID_AUDITORIA id, MENSAGEM m FROM ${T('principal', 'locacao_auditoria')} WHERE TIPO_REGISTRO = 'M' AND LIG_ID_LOCACAO IN (80, 81, 82, 83, 84)`);
  const inicios = OBSERVACOES.map(([, t]) => t.slice(0, 25));
  const remover = antigas.filter((a) => inicios.some((i) => String(a.m || '').startsWith(i))).map((a) => a.id);
  if (remover.length) await u.api('DELETE', `/locacao_historico/${remover.join(',')}`, undefined, { tolerar: true });

  // Registros automáticos (gerados pelo sistema no SAX desktop e nas rotinas): as locações demo são gravadas direto no
  // banco, sem eles. Recriados a cada execução (os de texto igual são apagados antes).
  const automaticos = [];
  for (const [i, locacao] of [80, 81, 82, 83, 84].entries()) {
    automaticos.push([locacao, `Aprovação do contrato de locação nr.${locacao}.`, u.dia(-200 + i * 3), '09:1' + i]);
    automaticos.push([locacao, 'Reajuste anual do aluguel aplicado (índice demo).', u.dia(-30 + i), '14:0' + i]);
  }
  automaticos.push([84, 'Desativação. Motivo: ENCERRADO', u.dia(-5), '16:40']);
  const [usuario] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_vend')} WHERE COALESCE(SUPERVISOR, '') = 'S' ORDER BY CODIGO LIMIT 1`);
  await u.sql(`DELETE FROM ${T('principal', 'locacao_auditoria')} WHERE TIPO_REGISTRO = 'A' AND LIG_ID_LOCACAO IN (80, 81, 82, 83, 84)
    AND (MENSAGEM LIKE 'Aprovação do contrato de locação nr.%' OR MENSAGEM = 'Reajuste anual do aluguel aplicado (índice demo).' OR MENSAGEM = 'Desativação. Motivo: ENCERRADO')`);
  for (const [locacao, mensagem, data, hora] of automaticos) {
    await u.sql(`INSERT INTO ${T('principal', 'locacao_auditoria')} (LIG_ID_LOCACAO, LIG_ID_USUARIO, TIPO_REGISTRO, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO, DATA_ALTERACAO)
      VALUES (?, ?, 'A', ?, ?, ?, ?)`, [locacao, usuario ? usuario.CODIGO : 1, mensagem, data, `${hora}:00`, data]);
  }
  ctx.contagem['Histórico de locações: registros automáticos (lojas demo)'] = automaticos.length;

  let gravadas = 0;
  let ultima = null;
  for (const [locacao, mensagem] of OBSERVACOES) {
    const r = await u.api('POST', '/locacao_historico', { locacao, mensagem }, { tolerar: true });
    if (r && r.codigo) { gravadas++; ultima = r; }
  }
  // Uma alteração, para o histórico de alterações do registro ter "antes e depois"
  if (ultima) {
    await u.api('PUT', `/locacao_historico/${ultima.codigo}`, {
      locacao: ultima.locacao,
      mensagem: 'Pedido de troca do titular do contrato aprovado; aditivo assinado pelas duas partes.',
    }, { tolerar: true });
  }
  ctx.contagem['Histórico de locações: observações manuais (lojas demo)'] = gravadas;
}

module.exports = { gerar };
