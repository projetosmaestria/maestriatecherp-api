// Contábil > Relatório razão: saldos fictícios das contas patrimoniais da empresa 1 na última competência encerrada
// (dezembro do ano passado, criada por dados/competencias.js), para o saldo anterior do razão partir do saldo gravado
// mais os lançamentos do ano (dados/lotes_contabeis.js), como a apuração do desktop deixa. As contas de resultado já têm
// o saldo gravado por dados/competencias.js e o razão as começa do zero.
// Reexecutável: os saldos destas contas em dezembro do ano passado são regravados.
const u = require('./util');

// Conta (plano contábil demo, dados/lotes_contabeis.js), saldo e natureza do saldo
const SALDOS = [
  [9101, 1850.0, 'D'], // Caixa geral
  [9102, 96420.35, 'D'], // Banco conta movimento
  [9103, 14250.0, 'D'], // Aluguéis a receber
  [9104, 21380.0, 'C'], // Repasses a pagar a proprietários
  [9105, 3640.0, 'C'], // Proprietários - conta corrente
];

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['contabil_saldos', 'contabil_competencia', 'plano_contabil']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`Relatório razão: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  const ano = Number(u.dia(0).slice(0, 4)) - 1;
  const [encerrada] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = 1 AND EXERCICIO = ? AND COMPETENCIA = 12 AND STATUS = 'E'`, [ano]);
  if (!encerrada) { ctx.avisos.push(`Relatório razão: a competência 12/${ano} da empresa 1 não está encerrada (rode dados/competencias.js antes).`); return; }
  const contas = SALDOS.map(([conta]) => conta);
  const existentes = new Set((await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_contabil')} WHERE CODIGO IN (?)`, [contas])).map((c) => Number(c.CODIGO)));
  const linhas = SALDOS.filter(([conta]) => existentes.has(conta));
  if (!linhas.length) { ctx.avisos.push('Relatório razão: as contas 9101 a 9105 não estão no plano contábil demo.'); return; }

  await u.sql(`DELETE FROM ${T('principal', 'contabil_saldos')} WHERE FILIAL = 1 AND EXERCICIO = ? AND COMPETENCIA = 12 AND LIG_ID_CONTA IN (?)`, [ano, contas]);
  await u.inserir('principal', 'contabil_saldos', linhas.map(([conta, saldo, dc]) => ({
    FILIAL: 1, LIG_ID_CONTA: conta, EXERCICIO: ano, COMPETENCIA: 12, SALDO: saldo, DEBCRE: dc, STATUS: 'E',
  })));
  ctx.contagem['Saldos patrimoniais da última competência encerrada (razão)'] = linhas.length;
}

module.exports = { gerar };
