// Contábil > Competências: competências fictícias para a listagem, o cadastro, a exclusão bloqueada e o estorno do
// encerramento (prints da wiki). Usa as contas do plano contábil demo (dados/parametros_imobiliaria.js, que roda antes).
//   - empresa 1: out, nov e dez do ano passado encerradas (lotes do mês, lote de encerramento com lançamentos tipo E e
//     saldos), jan do ano atual aberta com o resultado apurado e lotes, os demais meses até o atual abertos (pela API);
//   - empresa 2: jan a mar do ano atual (pela API) e uma competência gravada com o mês errado e corrigida (alteração
//     no histórico);
//   - os casos que o desktop deixava gravar: ano com 3 dígitos (202) e competência sem empresa (FILIAL 0).
// Reexecutável: as competências, os lotes (histórico "Demo: ...") e os saldos das empresas 1 e 2 são recriados.
const u = require('./util');

const PREFIXO_LOTE = 'Demo: ';

async function lote(T, { filial, ano, mes, competencia, historico, data, status, lancamentos }) {
  const total = lancamentos.reduce((s, l) => s + l.valor, 0);
  const id = await u.inserir('principal', 'contabil_lote', [{
    FILIAL: filial, EXERCICIO: ano, COMPETENCIA: mes, DATA_LANCAMENTO: data, DATA_CADASTRO: data, DATA_ALTERACAO: data,
    LIG_ID_COMPETENCIA: competencia, TOTAL_LOTE: total, STATUS: status, HISTORICO: PREFIXO_LOTE + historico, MODULO: 'M',
  }]);
  await u.inserir('principal', 'contabil_lote_mvto', lancamentos.map((l) => ({
    LIG_ID_LOTE: id, EXERCICIO: ano, COMPETENCIA: mes, DEB_CRE: 'D', LIG_ID_DEBITO: l.debito, LIG_ID_CREDITO: l.credito,
    VALOR: l.valor, HISTORICO: l.historico, STATUS: status, TIPO_LANCAMENTO: l.tipo || 'D', DOCUMENTO: l.documento || '',
  })));
  return id;
}

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['contabil_competencia', 'contabil_lote', 'contabil_lote_mvto', 'contabil_saldos', 'plano_contabil']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`Competências: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  const contas = await u.sql(`SELECT CODIGO, TIPO_CONTA FROM ${T('principal', 'plano_contabil')} WHERE ANA_SIN = 'A' ORDER BY CODIGO`);
  const resultado = contas.filter((c) => c.TIPO_CONTA === 'R').map((c) => c.CODIGO);
  const patrimonio = contas.filter((c) => c.TIPO_CONTA !== 'R').map((c) => c.CODIGO);
  if (resultado.length < 2 || patrimonio.length < 2) { ctx.avisos.push('Competências: o plano contábil demo não tem contas de resultado e de patrimônio.'); return; }
  const [receita, despesa] = resultado;
  const [banco, apuracao] = patrimonio;

  // Recria tudo das empresas 1 e 2 e os casos do desktop
  const lotesAntigos = await u.sql(`SELECT ID_LOTE FROM ${T('principal', 'contabil_lote')} WHERE HISTORICO LIKE ?`, [`${PREFIXO_LOTE}%`]);
  if (lotesAntigos.length) {
    const ids = lotesAntigos.map((l) => l.ID_LOTE);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote')} WHERE ID_LOTE IN (?)`, [ids]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'contabil_saldos')} WHERE FILIAL IN (1, 2)`);
  await u.sql(`DELETE FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL IN (0, 1, 2)`);

  const hoje = u.dia(0);
  const ano = Number(hoje.slice(0, 4));
  const mesAtual = Number(hoje.slice(5, 7));
  const data = (a, m, d) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  // Ano passado, out a dez da empresa 1: encerradas com lotes, encerramento e saldos (como a apuração do desktop deixa)
  let encerradas = 0;
  for (const mes of [10, 11, 12]) {
    const anoMes = ano - 1;
    const proximo = mes === 12 ? data(ano, 1, 6) : data(anoMes, mes + 1, 6);
    const codigo = await u.inserir('principal', 'contabil_competencia', [{
      FILIAL: 1, EXERCICIO: anoMes, COMPETENCIA: mes, STATUS: 'E', DATA_CADASTRO: data(anoMes, mes, 1),
      DATA_APURACAO_RESULTADO: proximo, DATA_ENCERRAMENTO: proximo,
    }]);
    const vendas = 18000 + mes * 750;
    const gastos = 9500 + mes * 410;
    await lote(T, { filial: 1, ano: anoMes, mes, competencia: codigo, historico: `vendas de ${String(mes).padStart(2, '0')}/${anoMes}`, data: data(anoMes, mes, 28), status: 'E', lancamentos: [
      { debito: banco, credito: receita, valor: vendas, historico: 'Receita de vendas do mês', documento: `NF ${mes}01-${mes}48` },
    ] });
    await lote(T, { filial: 1, ano: anoMes, mes, competencia: codigo, historico: `despesas de ${String(mes).padStart(2, '0')}/${anoMes}`, data: data(anoMes, mes, 28), status: 'E', lancamentos: [
      { debito: despesa, credito: banco, valor: gastos * 0.6, historico: 'Folha de pagamento' },
      { debito: despesa, credito: banco, valor: gastos * 0.4, historico: 'Aluguel e despesas administrativas' },
    ] });
    // Lote do encerramento: zera as contas de resultado contra a conta de apuração (lançamentos tipo E)
    await lote(T, { filial: 1, ano: anoMes, mes, competencia: codigo, historico: `encerramento de ${String(mes).padStart(2, '0')}/${anoMes}`, data: proximo, status: 'E', lancamentos: [
      { debito: receita, credito: apuracao, valor: vendas, historico: 'lançamento a RECEITA no Encerramento', tipo: 'E' },
      { debito: apuracao, credito: despesa, valor: gastos, historico: 'lançamento a DESPESA no Encerramento', tipo: 'E' },
    ] });
    await u.inserir('principal', 'contabil_saldos', [
      { FILIAL: 1, LIG_ID_CONTA: receita, EXERCICIO: anoMes, COMPETENCIA: mes, SALDO: vendas, DEBCRE: 'C', STATUS: 'E' },
      { FILIAL: 1, LIG_ID_CONTA: despesa, EXERCICIO: anoMes, COMPETENCIA: mes, SALDO: gastos, DEBCRE: 'D', STATUS: 'E' },
    ]);
    encerradas++;
  }

  // Ano atual da empresa 1, de janeiro até o mês atual, pela API (histórico real de inclusão)
  const criadas = {};
  for (let mes = 1; mes <= mesAtual; mes++) {
    const r = await u.api('POST', '/competencia', { filial: 1, exercicio: ano, mes }, { tolerar: true });
    if (r && r.codigo) criadas[mes] = Number(r.codigo);
  }
  // Janeiro: resultado apurado (ainda aberta) e lotes do mês; fevereiro: só lotes (exclusão bloqueada pelos lotes)
  if (criadas[1]) {
    await u.sql(`UPDATE ${T('principal', 'contabil_competencia')} SET DATA_APURACAO_RESULTADO = ? WHERE CODIGO = ?`, [data(ano, 2, 5), criadas[1]]);
    await lote(T, { filial: 1, ano, mes: 1, competencia: criadas[1], historico: `vendas de 01/${ano}`, data: data(ano, 1, 30), status: 'A', lancamentos: [
      { debito: banco, credito: receita, valor: 21450.9, historico: 'Receita de vendas do mês' },
      { debito: despesa, credito: banco, valor: 11320.4, historico: 'Folha de pagamento' },
    ] });
    await u.inserir('principal', 'contabil_saldos', [
      { FILIAL: 1, LIG_ID_CONTA: receita, EXERCICIO: ano, COMPETENCIA: 1, SALDO: 21450.9, DEBCRE: 'C', STATUS: 'A' },
      { FILIAL: 1, LIG_ID_CONTA: despesa, EXERCICIO: ano, COMPETENCIA: 1, SALDO: 11320.4, DEBCRE: 'D', STATUS: 'A' },
    ]);
  }
  if (criadas[2]) {
    await lote(T, { filial: 1, ano, mes: 2, competencia: criadas[2], historico: `vendas de 02/${ano}`, data: data(ano, 2, 27), status: 'A', lancamentos: [
      { debito: banco, credito: receita, valor: 19870.15, historico: 'Receita de vendas do mês' },
    ] });
  }

  // Empresa 2: janeiro a março e uma competência gravada com o mês errado e corrigida (alteração no histórico)
  for (const mes of [1, 2, 3].filter((m) => m <= Math.max(mesAtual, 3))) {
    await u.api('POST', '/competencia', { filial: 2, exercicio: ano, mes }, { tolerar: true });
  }
  const errada = await u.api('POST', '/competencia', { filial: 2, exercicio: ano + 1, mes: 4 }, { tolerar: true });
  if (errada && errada.codigo) await u.api('PUT', `/competencia/${errada.codigo}`, { filial: 2, exercicio: ano, mes: 4 }, { tolerar: true });

  // Como o desktop deixava gravar: ano com 3 dígitos e competência sem empresa (rotinas de lote contábil)
  await u.inserir('principal', 'contabil_competencia', [
    { FILIAL: 1, EXERCICIO: Math.floor(ano / 10), COMPETENCIA: 7, STATUS: 'A', DATA_CADASTRO: u.dia(-40) },
    { FILIAL: 0, EXERCICIO: ano, COMPETENCIA: Math.max(mesAtual - 1, 1), STATUS: 'A', DATA_CADASTRO: u.dia(-20) },
  ]);

  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'contabil_competencia')}`);
  ctx.contagem['Competências contábeis'] = qtd;
  ctx.contagem['Competências: encerradas com lotes de encerramento'] = encerradas;
}

module.exports = { gerar };
