// Contábil > Resumo do balancete: um shopping fictício com duas empresas, o condomínio (empresa 4, Exemplo Serviços) e
// o fundo de promoção e propaganda (empresa 11), para o resumo mensal sair com as empresas lado a lado (as empresas 1, 2
// e 3 já têm a contabilidade dos prints do razão, do diário e do balancete):
//   - contas próprias no plano demo: depósitos judiciais, taxas condominiais a receber, provisão de 13º salário e
//     fundo de reserva (9030 a 9035), além de caixa, banco, fornecedores e despesas do plano da loja;
//   - abertura em 12 do ano passado (competência encerrada com os saldos gravados), lotes de todos os meses do ano até
//     o mês atual e competências encerradas até dois meses antes do atual, com os saldos gravados como a apuração do
//     desktop deixa; as duas últimas em aberto (provisórias no resumo);
//   - os seis blocos do resumo do ALAC, criados pela API (com o log de alterações): Disponível (+, a sintética 1.1.1),
//     Depósitos judiciais (+), Provisões comprometidas (-, "Diferença I"), Contas a pagar (-, "Diferença II"), Fundo de
//     reserva (-, "Diferença III") e Contas a receber (+, "Diferença IV"); depois um bloco renomeado e reordenado.
// Reexecutável: lotes ("Resumo demo: ..."), competências e saldos das empresas 4 e 11 no período e os blocos são recriados.
const u = require('./util');

const PREFIXO = 'Resumo demo: ';
const EMPRESAS = [4, 11];
const CAIXA = 9004;
const BANCO = 9005;
const FORNECEDORES = 9013;
const ENERGIA = 9022;
const CONTABEIS = 9024;
const CONTAS = [
  // [código, código contábil, nome, analítica/sintética, tipo, natureza]
  [9030, '1.1.2', 'Depósitos judiciais', 'S', 'A', 'D'],
  [9031, '1.1.2.01', 'Depósitos judiciais trabalhistas', 'A', 'A', 'D'],
  [9032, '1.1.3.01', 'Taxas condominiais a receber', 'A', 'A', 'D'],
  [9033, '2.1.2.01', 'Provisão de 13º salário e férias', 'A', 'P', 'C'],
  [9034, '2.1.3.01', 'Fundo de reserva', 'A', 'P', 'C'],
  [9035, '3.2.1.01', 'Receita de taxas condominiais', 'A', 'R', 'C'],
];
const DEPOSITOS = 9031;
const RECEBER = 9032;
const PROVISAO = 9033;
const FUNDO = 9034;
const RECEITA = 9035;
// Abertura (12 do ano passado) por empresa: conta, saldo, natureza — ativo = passivo + patrimônio (fundo)
const ABERTURA = {
  4: [[CAIXA, 1800, 'D'], [BANCO, 186400, 'D'], [DEPOSITOS, 42500, 'D'], [RECEBER, 61200, 'D'], [FORNECEDORES, 38900, 'C'], [PROVISAO, 74300, 'C'], [FUNDO, 178700, 'C']],
  11: [[BANCO, 52700, 'D'], [RECEBER, 18900, 'D'], [FORNECEDORES, 14200, 'C'], [FUNDO, 57400, 'C']],
};

let semente = 20261212;
const sortear = (n) => {
  semente = (semente * 1103515245 + 12345) % 2147483648;
  return semente % n;
};
const valor = (min, max) => Math.round((min + (max > min ? sortear(Math.round((max - min) * 100)) / 100 : 0)) * 100) / 100;
const centavos = (v) => Math.round(v * 100);

async function criarContas() {
  const T = u.T;
  for (const [codigo, cod, nome, anaSin, tipo, dc] of CONTAS) {
    const [x] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'plano_contabil')} WHERE CODIGO = ?`, [codigo]);
    if (!x.qtd) {
      await u.inserir('principal', 'plano_contabil', [{
        FILIAL: 1, CODIGO: codigo, NOME: nome, ANA_SIN: anaSin, NIVEL: cod.split('.').length, COD_CONTABIL: cod, TIPO_CONTA: tipo, ATIVA: 'S',
        COD_RELACIONAL: String(codigo), DEB_CRE: dc, ID_CONTA_TITULAR: 0, REL_BALANCETE: 'T', DATA_CADASTRO: u.dia(-60), DATA_ALTERACAO: u.dia(-60),
      }]);
    }
  }
}

async function movimentar(filial, ano, mesAtual, ultimoEncerrado) {
  const T = u.T;
  const antigos = await u.sql(`SELECT ID_LOTE FROM ${T('principal', 'contabil_lote')} WHERE FILIAL = ? AND HISTORICO LIKE ?`, [filial, `${PREFIXO}%`]);
  if (antigos.length) {
    const ids = antigos.map((l) => l.ID_LOTE);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote')} WHERE ID_LOTE IN (?)`, [ids]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'contabil_saldos')} WHERE FILIAL = ? AND ((EXERCICIO = ? AND COMPETENCIA = 12) OR EXERCICIO = ?)`, [filial, ano - 1, ano]);
  await u.sql(`DELETE FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = ? AND ((EXERCICIO = ? AND COMPETENCIA = 12) OR EXERCICIO = ?)`, [filial, ano - 1, ano]);

  const fimDoMes = (a, m) => new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  const competencias = [{ a: ano - 1, m: 12, e: true }, ...Array.from({ length: mesAtual }, (_, i) => ({ a: ano, m: i + 1, e: i + 1 <= ultimoEncerrado }))];
  const codigoCompetencia = new Map();
  for (const c of competencias) {
    const fim = fimDoMes(c.a, c.m);
    const id = await u.inserir('principal', 'contabil_competencia', [{
      FILIAL: filial, EXERCICIO: c.a, COMPETENCIA: c.m, STATUS: c.e ? 'E' : 'A',
      DATA_APURACAO_RESULTADO: c.e ? fim : '0000-00-00', DATA_ENCERRAMENTO: c.e ? fim : '0000-00-00', DATA_CADASTRO: `${c.a}-${String(c.m).padStart(2, '0')}-01`,
    }]);
    codigoCompetencia.set(c.a * 100 + c.m, id);
  }

  const saldo = new Map(ABERTURA[filial].map(([conta, v, dc]) => [conta, dc === 'C' ? centavos(v) : -centavos(v)]));
  const gravarSaldos = async (a, m) => {
    const linhas = [...saldo.entries()].filter(([, s]) => s !== 0).map(([conta, s]) => ({
      FILIAL: filial, LIG_ID_CONTA: conta, EXERCICIO: a, COMPETENCIA: m, SALDO: Math.abs(s) / 100, DEBCRE: s > 0 ? 'C' : 'D', STATUS: 'E',
    }));
    if (linhas.length) await u.inserir('principal', 'contabil_saldos', linhas);
  };
  await gravarSaldos(ano - 1, 12);

  const condominio = filial === 4;
  const escala = condominio ? 1 : 0.3;
  let lancamentos = 0;
  for (let m = 1; m <= mesAtual; m++) {
    const encerrado = m <= ultimoEncerrado;
    const mm = String(m).padStart(2, '0');
    const data = (d) => `${ano}-${mm}-${String(Math.min(d, Number(fimDoMes(ano, m).slice(8)))).padStart(2, '0')}`;
    const r = (min, max) => valor(min * escala, max * escala);
    const grupos = [
      [data(5), 'taxas do mês', [
        { debito: RECEBER, credito: RECEITA, valor: r(118000, 124000), historico: `Taxas condominiais lançadas ref. ${mm}/${ano}` },
      ]],
      [data(12), 'recebimentos', [
        { debito: BANCO, credito: RECEBER, valor: r(104000, 121000), historico: `Recebimento de taxas condominiais ${mm}/${ano}` },
      ]],
      [data(15), 'despesas do mês', [
        { debito: ENERGIA, credito: FORNECEDORES, valor: r(21000, 26500), historico: `Energia das áreas comuns ref. ${mm}/${ano}` },
        { debito: CONTABEIS, credito: FORNECEDORES, valor: r(3800, 3800), historico: `Honorários contábeis ref. ${mm}/${ano}` },
      ]],
      [data(22), 'pagamentos', [
        { debito: FORNECEDORES, credito: BANCO, valor: r(23500, 29800), historico: `Pagamento de fornecedores ${mm}/${ano}` },
      ]],
      ...(condominio ? [
        [data(28), 'provisões e fundo', [
          { debito: CONTABEIS, credito: PROVISAO, valor: valor(6100, 6900), historico: `Provisão de 13º salário e férias ${mm}/${ano}` },
          { debito: CONTABEIS, credito: FUNDO, valor: valor(5800, 6200), historico: `Fundo de reserva (5% das taxas) ${mm}/${ano}` },
          ...(m % 4 === 0 ? [{ debito: DEPOSITOS, credito: BANCO, valor: valor(3500, 9200), historico: 'Depósito judicial em ação trabalhista' }] : []),
        ]],
      ] : []),
    ];
    for (const [dia, nome, itens] of grupos) {
      const total = Math.round(itens.reduce((s, l) => s + l.valor, 0) * 100) / 100;
      const id = await u.inserir('principal', 'contabil_lote', [{
        FILIAL: filial, EXERCICIO: ano, COMPETENCIA: m, DATA_LANCAMENTO: dia, DATA_CADASTRO: dia, DATA_ALTERACAO: dia,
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
      lancamentos += itens.length;
    }
    if (encerrado) await gravarSaldos(ano, m);
  }
  return lancamentos;
}

// Blocos do ALAC (as contas pelo código reduzido): nome, operação, linha de diferença, contas
const BLOCOS = [
  ['Disponível', '+', '', [9003]],
  ['Depósitos judiciais', '+', '', [9030]],
  ['Provisões comprometidas', '-', 'Diferença I = disponível (+) depósitos judiciais (-) provisões', [PROVISAO]],
  ['Contas a pagar', '-', 'Diferença II = diferença I (-) contas a pagar', [FORNECEDORES]],
  ['Fundo de reserva', '-', 'Diferença III = diferença II (-) fundo de reserva', [FUNDO]],
  ['Contas a receber', '+', 'Diferença IV = diferença III (+) contas a receber', [RECEBER]],
];

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['contabil_competencia', 'contabil_lote', 'contabil_lote_mvto', 'contabil_saldos', 'plano_contabil', 'resumo_contabil', 'resumo_contabil_contas']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`Resumo do balancete: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  const [col] = await u.sql("SELECT COUNT(*) qtd FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'resumo_contabil' AND COLUMN_NAME = 'OPERACAO'", [`${u.PREFIXO}_principal`]);
  if (!col.qtd) { ctx.avisos.push('Resumo do balancete: rode o scripts_banco/script_resumo_balancete.sql no demo antes.'); return; }
  const base = [CAIXA, BANCO, FORNECEDORES, ENERGIA, CONTABEIS, 9003];
  const existentes = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_contabil')} WHERE CODIGO IN (?)`, [base]);
  if (existentes.length < base.length) {
    ctx.avisos.push('Resumo do balancete: faltam contas da loja (9003, 9004, 9005, 9013, 9022, 9024) no plano contábil demo (rode dados/baixa_pagar_contabil.js antes).');
    return;
  }
  await criarContas();
  const hoje = u.dia(0);
  const ano = Number(hoje.slice(0, 4));
  const mesAtual = Number(hoje.slice(5, 7));
  const ultimoEncerrado = Math.max(0, mesAtual - 2);
  let lancamentos = 0;
  for (const filial of EMPRESAS) lancamentos += await movimentar(filial, ano, mesAtual, ultimoEncerrado);

  // Blocos pela API (log de alterações real): apaga os de uma geração anterior
  const atuais = await u.api('GET', '/contabil_resumo_balancete/blocos');
  for (const b of atuais.data) await u.api('DELETE', `/contabil_resumo_balancete/blocos/${b.id}`);
  const ids = [];
  for (const [nome, operacao, diferenca, contas] of BLOCOS) {
    const b = await u.api('POST', '/contabil_resumo_balancete/blocos', { nome, operacao, diferenca, contas });
    ids.push(b.id);
  }
  // Uma alteração e uma troca de ordem, para o histórico (o bloco volta à posição original)
  await u.api('PUT', `/contabil_resumo_balancete/blocos/${ids[1]}`, { nome: 'Depósitos judiciais', operacao: '+', diferenca: '', contas: [9030, RECEBER] });
  await u.api('PUT', `/contabil_resumo_balancete/blocos/${ids[1]}`, { nome: 'Depósitos judiciais', operacao: '+', diferenca: '', contas: [9030] });
  const trocada = [ids[1], ids[0], ...ids.slice(2)];
  await u.api('PUT', '/contabil_resumo_balancete/blocos/ordem', { ids: trocada });
  await u.api('PUT', '/contabil_resumo_balancete/blocos/ordem', { ids });

  ctx.contagem['Lançamentos do resumo do balancete (empresas 4 e 11, ano atual)'] = lancamentos;
  ctx.contagem['Blocos do resumo do balancete'] = ids.length;
}

module.exports = { gerar };
