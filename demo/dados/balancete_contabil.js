// Contábil > Balancete: um ano de movimento fictício da empresa 3 (Exemplo Distribuidora), separada das empresas dos
// prints do razão (1) e do diário (2), para o balancete mensal e o anual saírem com a árvore de contas cheia:
//   - saldos de abertura das contas patrimoniais gravados em 12 do ano passado (competência encerrada);
//   - lotes de todos os meses do ano até o mês atual: vendas (banco e caixa), aluguel, energia, serviços contábeis,
//     juros, pagamento a fornecedores e depósito do caixa no banco;
//   - competências de janeiro até dois meses antes do atual encerradas, com os saldos gravados como a apuração do
//     desktop deixa (base do saldo anterior), e as duas últimas em aberto (marcadas no anual).
// Usa as contas da loja do plano demo (9004, 9005, 9013, 9022 a 9025, criadas por dados/baixa_pagar_contabil.js) e
// 9105/9108 (dados/lotes_contabeis.js). Reexecutável: lotes ("Balancete demo: ..."), competências e saldos da empresa 3
// nesses meses são recriados.
const u = require('./util');

const FILIAL = 3;
const PREFIXO = 'Balancete demo: ';
const CAIXA = 9004;
const BANCO = 9005;
const FORNECEDORES = 9013;
const ENERGIA = 9022;
const ALUGUEL = 9023;
const CONTABEIS = 9024;
const JUROS = 9025;
const PROPRIETARIOS = 9105;
const VENDAS = 9108;
// Abertura (12 do ano passado): conta, saldo, natureza do saldo — ativo = passivo
const ABERTURA = [[CAIXA, 4200, 'D'], [BANCO, 58300, 'D'], [FORNECEDORES, 18750, 'C'], [PROPRIETARIOS, 43750, 'C']];

// Sequência fixa (os prints saem iguais a cada geração)
let semente = 20261211;
const sortear = (n) => {
  semente = (semente * 1103515245 + 12345) % 2147483648;
  return semente % n;
};
const valor = (min, max) => Math.round((min + sortear(Math.round((max - min) * 100)) / 100) * 100) / 100;
const centavos = (v) => Math.round(v * 100);

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['contabil_competencia', 'contabil_lote', 'contabil_lote_mvto', 'contabil_saldos', 'plano_contabil']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`Balancete: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  const contas = [CAIXA, BANCO, FORNECEDORES, ENERGIA, ALUGUEL, CONTABEIS, JUROS, PROPRIETARIOS, VENDAS];
  const existentes = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_contabil')} WHERE CODIGO IN (?)`, [contas]);
  if (existentes.length < contas.length) {
    ctx.avisos.push('Balancete: faltam contas da loja (9004, 9005, 9013, 9022 a 9025) ou 9105/9108 no plano contábil demo (rode dados/baixa_pagar_contabil.js e dados/lotes_contabeis.js antes).');
    return;
  }
  const hoje = u.dia(0);
  const ano = Number(hoje.slice(0, 4));
  const mesAtual = Number(hoje.slice(5, 7));
  const ultimoEncerrado = Math.max(0, mesAtual - 2);

  // Limpa o que uma geração anterior gravou
  const antigos = await u.sql(`SELECT ID_LOTE FROM ${T('principal', 'contabil_lote')} WHERE HISTORICO LIKE ?`, [`${PREFIXO}%`]);
  if (antigos.length) {
    const ids = antigos.map((l) => l.ID_LOTE);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote')} WHERE ID_LOTE IN (?)`, [ids]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'contabil_saldos')} WHERE FILIAL = ? AND ((EXERCICIO = ? AND COMPETENCIA = 12) OR EXERCICIO = ?)`, [FILIAL, ano - 1, ano]);
  await u.sql(`DELETE FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = ? AND ((EXERCICIO = ? AND COMPETENCIA = 12) OR EXERCICIO = ?)`, [FILIAL, ano - 1, ano]);

  // Competências: 12 do ano passado e janeiro até o último encerrado encerradas; as demais até o mês atual em aberto
  const fimDoMes = (a, m) => new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  const competencias = [{ a: ano - 1, m: 12, e: true }, ...Array.from({ length: mesAtual }, (_, i) => ({ a: ano, m: i + 1, e: i + 1 <= ultimoEncerrado }))];
  const codigoCompetencia = new Map();
  for (const c of competencias) {
    const fim = fimDoMes(c.a, c.m);
    const id = await u.inserir('principal', 'contabil_competencia', [{
      FILIAL, EXERCICIO: c.a, COMPETENCIA: c.m, STATUS: c.e ? 'E' : 'A',
      DATA_APURACAO_RESULTADO: c.e ? fim : '0000-00-00', DATA_ENCERRAMENTO: c.e ? fim : '0000-00-00', DATA_CADASTRO: `${c.a}-${String(c.m).padStart(2, '0')}-01`,
    }]);
    codigoCompetencia.set(c.a * 100 + c.m, id);
  }

  // Saldos (centavos, crédito positivo) para gravar no encerramento de cada mês
  const saldo = new Map(ABERTURA.map(([conta, v, dc]) => [conta, dc === 'C' ? centavos(v) : -centavos(v)]));
  const gravarSaldos = async (a, m) => {
    const linhas = [...saldo.entries()].filter(([, s]) => s !== 0).map(([conta, s]) => ({
      FILIAL, LIG_ID_CONTA: conta, EXERCICIO: a, COMPETENCIA: m, SALDO: Math.abs(s) / 100, DEBCRE: s > 0 ? 'C' : 'D', STATUS: 'E',
    }));
    if (linhas.length) await u.inserir('principal', 'contabil_saldos', linhas);
  };
  await gravarSaldos(ano - 1, 12);

  let lotes = 0;
  let lancamentos = 0;
  for (let m = 1; m <= mesAtual; m++) {
    const encerrado = m <= ultimoEncerrado;
    const mm = String(m).padStart(2, '0');
    const data = (d) => `${ano}-${mm}-${String(Math.min(d, Number(fimDoMes(ano, m).slice(8)))).padStart(2, '0')}`;
    const grupos = [
      [data(10), 'vendas do mês', [
        { debito: BANCO, credito: VENDAS, valor: valor(31000, 46000), historico: `Vendas a prazo recebidas em ${mm}/${ano}` },
        { debito: CAIXA, credito: VENDAS, valor: valor(3200, 6100), historico: `Vendas à vista no balcão em ${mm}/${ano}` },
      ]],
      [data(5), 'despesas fixas', [
        { debito: ALUGUEL, credito: BANCO, valor: 4500, historico: `Aluguel do depósito ref. ${mm}/${ano}` },
        { debito: ENERGIA, credito: BANCO, valor: valor(820, 1430), historico: `Energia elétrica ref. ${mm}/${ano}` },
        { debito: CONTABEIS, credito: BANCO, valor: 1250, historico: `Honorários contábeis ref. ${mm}/${ano}` },
      ]],
      [data(20), 'pagamento a fornecedores', [
        { debito: FORNECEDORES, credito: BANCO, valor: valor(1100, 1650), historico: `Pagamento de duplicatas de fornecedores ${mm}/${ano}` },
        ...(m % 3 === 0 ? [{ debito: JUROS, credito: BANCO, valor: valor(45, 320), historico: `Juros por atraso de duplicata ${mm}/${ano}` }] : []),
      ]],
      [data(28), 'depósito do caixa', [
        { debito: BANCO, credito: CAIXA, valor: valor(2400, 4300), historico: 'Depósito do caixa no banco' },
      ]],
    ];
    for (const [dia, nome, itens] of grupos) {
      const total = Math.round(itens.reduce((s, l) => s + l.valor, 0) * 100) / 100;
      const id = await u.inserir('principal', 'contabil_lote', [{
        FILIAL, EXERCICIO: ano, COMPETENCIA: m, DATA_LANCAMENTO: dia, DATA_CADASTRO: dia, DATA_ALTERACAO: dia,
        LIG_ID_COMPETENCIA: codigoCompetencia.get(ano * 100 + m), TOTAL_LOTE: total, STATUS: encerrado ? 'E' : 'A', LIG_ID_HISTORICO: 0,
        HISTORICO: `${PREFIXO}${nome} ${mm}/${ano}`, CONTA_DEBITO: 0, CONTA_CREDITO: 0, MODULO: 'M', LIG_ID_CHAVE: 0, LIG_ID_CODBAIXA: 0, BAIXA_MULTIPLA: 'N',
      }]);
      await u.inserir('principal', 'contabil_lote_mvto', itens.map((l) => ({
        LIG_ID_LOTE: id, EXERCICIO: ano, COMPETENCIA: m, DEB_CRE: 'D', LIG_ID_DEBITO: l.debito, LIG_ID_CREDITO: l.credito,
        VALOR: l.valor, HISTORICO: l.historico, STATUS: encerrado ? 'E' : 'A', CHAVE_MVTO: 0, DOCUMENTO: '',
        COD_BAIXA: 0, TIPO_LANCAMENTO: 'D', LOTE_EXPORTACAO: 0, LIG_ID_HISTORICO: 0,
      })));
      for (const l of itens) {
        saldo.set(l.debito, (saldo.get(l.debito) || 0) - centavos(l.valor));
        saldo.set(l.credito, (saldo.get(l.credito) || 0) + centavos(l.valor));
      }
      lotes++;
      lancamentos += itens.length;
    }
    if (encerrado) await gravarSaldos(ano, m);
  }
  ctx.contagem['Lotes do balancete (empresa 3, ano atual)'] = lotes;
  ctx.contagem['Lançamentos do balancete (empresa 3, ano atual)'] = lancamentos;
}

module.exports = { gerar };
