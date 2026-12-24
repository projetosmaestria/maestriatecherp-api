// Contábil > Competências > Encerrar: dados fictícios da prévia, do encerramento mensal e anual e do estorno (prints da
// wiki). Usa o plano contábil demo e acrescenta patrimônio líquido, conta de apuração e dois históricos.
//   - empresa 22 (mensal): lotes dos quatro últimos meses; o primeiro é encerrado pela API (lucro, com histórico), o
//     segundo fica pronto para encerrar e o último tem um lançamento em conta sintética, que impede o encerramento;
//   - empresa 32 (anual): lotes de todos os meses do ano passado, com o ano inteiro aberto.
// Parâmetros gravados pela API (Empresas > Parâmetros da empresa > Contábil: encerramento).
// Reexecutável: competências, lotes e saldos das empresas 22 e 32 são recriados.
const u = require('./util');

const EMPRESAS = [22, 32];
const CONTAS = [
  // código, código contábil, nome, analítica/sintética, tipo, natureza
  [9151, '2.4', 'Patrimônio líquido', 'S', 'L', 'C'],
  [9152, '2.4.01', 'Capital social', 'A', 'L', 'C'],
  [9153, '2.4.02', 'Lucros ou prejuízos acumulados', 'A', 'L', 'C'],
  [9154, '9.1.01', 'Apuração do resultado do exercício', 'A', 'R', 'C'],
];
const HISTORICOS = [[9211, 'Zeramento das contas de resultado'], [9212, 'Transferência do resultado do exercício']];
const [BANCO, FORNECEDORES, CAPITAL, LUCROS, APURACAO] = [9005, 9013, 9152, 9153, 9154];
const [VENDAS, ENERGIA, ALUGUEL, CONTABILIDADE] = [9145, 9022, 9023, 9024];

async function gerar(ctx) {
  const T = (t) => u.T('principal', t);
  const existentes = new Set((await u.sql(`SELECT CODIGO c FROM ${T('plano_contabil')}`)).map((c) => Number(c.c)));
  if ([BANCO, FORNECEDORES, VENDAS, ENERGIA, ALUGUEL, CONTABILIDADE].some((c) => !existentes.has(c))) {
    ctx.avisos.push('Encerramento contábil: faltam contas no plano contábil demo.');
    return;
  }
  const hoje = u.dia(0);
  for (const [CODIGO, COD_CONTABIL, NOME, ANA_SIN, TIPO_CONTA, DEB_CRE] of CONTAS.filter((c) => !existentes.has(c[0]))) {
    await u.inserir('principal', 'plano_contabil', [{ CODIGO, COD_CONTABIL, NOME, ANA_SIN, TIPO_CONTA, DEB_CRE, NIVEL: COD_CONTABIL.split('.').length, DATA_CADASTRO: hoje }]);
  }
  for (const [ID_HISTORICO, DESCRICAO] of HISTORICOS) {
    const [h] = await u.sql(`SELECT ID_HISTORICO FROM ${T('contabil_historico')} WHERE ID_HISTORICO = ?`, [ID_HISTORICO]);
    if (!h) await u.inserir('principal', 'contabil_historico', [{ ID_HISTORICO, DESCRICAO, DATA_CADASTRO: hoje }]);
  }

  await u.sql(`DELETE FROM ${T('contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (SELECT ID_LOTE FROM ${T('contabil_lote')} WHERE FILIAL IN (?))`, [EMPRESAS]);
  for (const t of ['contabil_lote', 'contabil_saldos', 'contabil_competencia']) await u.sql(`DELETE FROM ${T(t)} WHERE FILIAL IN (?)`, [EMPRESAS]);

  const competencia = (filial, ano, mes) => u.inserir('principal', 'contabil_competencia', [{ FILIAL: filial, EXERCICIO: ano, COMPETENCIA: mes, STATUS: 'A', DATA_CADASTRO: hoje }]);
  const lote = async (filial, ano, mes, id, historico, linhas) => {
    const data = `${ano}-${String(mes).padStart(2, '0')}-20`;
    const l = await u.inserir('principal', 'contabil_lote', [{
      FILIAL: filial, EXERCICIO: ano, COMPETENCIA: mes, DATA_LANCAMENTO: data, DATA_CADASTRO: data, DATA_ALTERACAO: data, LIG_ID_COMPETENCIA: id,
      TOTAL_LOTE: linhas.reduce((s, x) => s + x[2], 0), STATUS: 'A', HISTORICO: historico, MODULO: 'M',
    }]);
    await u.inserir('principal', 'contabil_lote_mvto', linhas.map(([debito, credito, valor, texto]) => ({
      LIG_ID_LOTE: l, EXERCICIO: ano, COMPETENCIA: mes, DEB_CRE: 'D', LIG_ID_DEBITO: debito, LIG_ID_CREDITO: credito, VALOR: valor, HISTORICO: texto, STATUS: 'A', TIPO_LANCAMENTO: 'D',
    })));
  };
  const mesComum = async (filial, ano, mes, id, k) => {
    await lote(filial, ano, mes, id, 'Vendas do mês', [[BANCO, VENDAS, 48250.4 + k * 1310.25, 'Receita de vendas do mês']]);
    await lote(filial, ano, mes, id, 'Despesas do mês', [
      [ENERGIA, FORNECEDORES, 2140.75 + k * 35.1, 'Energia elétrica'], [ALUGUEL, BANCO, 6500, 'Aluguel do depósito'], [CONTABILIDADE, BANCO, 1890, 'Honorários contábeis'],
    ]);
  };

  const parametros = { contabil_conta_apuracao: APURACAO, contabil_conta_resultado: LUCROS, contabil_historico_apuracao: 9211, contabil_historico_resultado: 9212 };
  await u.api('PUT', '/parametros_sistema/empresa/22', { ...parametros, contabil_tipo_competencia: 'M' });
  await u.api('PUT', '/parametros_sistema/empresa/32', { ...parametros, contabil_tipo_competencia: 'A' });

  // Mensal: do terceiro mês anterior até o atual
  const [ano, mes] = hoje.split('-').map(Number);
  const meses = [3, 2, 1, 0].map((n) => new Date(Date.UTC(ano, mes - 1 - n, 1))).map((d) => [d.getUTCFullYear(), d.getUTCMonth() + 1]);
  const codigos = [];
  for (const [i, [a, m]] of meses.entries()) {
    const id = await competencia(22, a, m);
    codigos.push(id);
    if (i === 0) await lote(22, a, m, id, 'Integralização do capital', [[BANCO, CAPITAL, 80000, 'Capital social integralizado']]);
    await mesComum(22, a, m, id, i);
    if (i === 3) await lote(22, a, m, id, 'Ajuste de despesas', [[9021, BANCO, 320, 'Despesa lançada na conta sintética']]);
  }
  const previa = await u.api('GET', `/competencia/${codigos[0]}/encerramento`);
  if (previa && previa.pode_encerrar) await u.api('POST', `/competencia/${codigos[0]}/encerrar`, { conferencia: previa.conferencia });
  else ctx.avisos.push('Encerramento contábil: a primeira competência da empresa 22 não pôde ser encerrada.');

  // Anual: o ano passado inteiro aberto
  for (let m = 1; m <= 12; m += 1) await mesComum(32, ano - 1, m, await competencia(32, ano - 1, m), m);
  ctx.contagem['Encerramento contábil: competências'] = meses.length + 12;
}

module.exports = { gerar };
