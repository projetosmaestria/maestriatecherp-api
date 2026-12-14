// Contábil > Previsão e realização: um condomínio fictício na empresa 12, com o resultado num grupo próprio do plano
// ("4 - Resultado do condomínio") cadastrado com o MESMO código reduzido e a mesma estrutura no plano contábil e no plano
// financeiro (9040 a 9054), como nas bases que usam o relatório: o previsto (cenário, plano financeiro) e o realizado
// (lançamentos contábeis) se ligam pelo código reduzido.
//   - receitas: taxas condominiais, multas e juros de atraso, locação do salão de festas; despesas: folha, energia,
//     água, manutenção, limpeza, seguro, administradora, tarifas bancárias (sem previsão, para o aviso "sem previsão")
//     e o fundo de reserva (marcado para não totalizar no resultado, para o "previsto das sintéticas");
//   - cenários pela API (histórico de alterações real): "Orçamento 2026 - condomínio" com os 12 meses (13º em dezembro)
//     e "Orçamento 2027 - condomínio" com o reajuste, para a coluna de outro mês na virada do ano;
//   - lotes de todos os meses do ano até o atual, com competências encerradas até dois meses antes do atual (as duas
//     últimas em aberto: provisórias); em cada mês encerrado, um lote de encerramento das contas de resultado
//     (TIPO_LANCAMENTO 'E'), que o relatório ignora.
// Reexecutável: lotes ("Previsão demo: ..."), competências da empresa 12 no ano e os dois cenários são recriados.
const u = require('./util');

const T = u.T;
const FILIAL = 12;
const PREFIXO = 'Previsão demo: ';
const BANCO = 9005;
const FORNECEDORES = 9013;
const RECEBER = 9032;
const FUNDO_PASSIVO = 9034;
const RESULTADO_EXERCICIO = 9055;
// [código, estrutura, nome, analítica/sintética, receita/despesa, totaliza no resultado]
const CONTAS = [
  [9040, '4', 'Resultado do condomínio', 'S', 'R', 'S'],
  [9041, '4.1', 'Receitas do condomínio', 'S', 'R', 'S'],
  [9042, '4.1.01', 'Taxas condominiais', 'A', 'R', 'S'],
  [9043, '4.1.02', 'Multas e juros de atraso', 'A', 'R', 'S'],
  [9044, '4.1.03', 'Locação do salão de festas', 'A', 'R', 'S'],
  [9045, '4.2', 'Despesas do condomínio', 'S', 'D', 'S'],
  [9046, '4.2.01', 'Folha de pagamento e encargos', 'A', 'D', 'S'],
  [9047, '4.2.02', 'Energia elétrica das áreas comuns', 'A', 'D', 'S'],
  [9048, '4.2.03', 'Água e esgoto', 'A', 'D', 'S'],
  [9049, '4.2.04', 'Manutenção e conservação', 'A', 'D', 'S'],
  [9050, '4.2.05', 'Limpeza e jardinagem', 'A', 'D', 'S'],
  [9051, '4.2.06', 'Seguro predial', 'A', 'D', 'S'],
  [9052, '4.2.07', 'Honorários da administradora', 'A', 'D', 'S'],
  [9053, '4.2.08', 'Tarifas bancárias', 'A', 'D', 'S'],
  [9054, '4.2.09', 'Fundo de reserva', 'A', 'D', 'N'],
];
const mensal = (v) => Array(12).fill(v);
const reajuste = (lista, f) => lista.map((v) => Math.round(v * f * 100) / 100);
const PREVISAO_2026 = [
  [9042, mensal(120000)], [9043, mensal(1500)], [9044, [600, 600, 900, 900, 900, 1200, 1200, 900, 900, 900, 1200, 1800]],
  [9046, [...mensal(39500).slice(0, 11), 79000]], [9047, mensal(23000)], [9048, mensal(8000)], [9049, mensal(7500)],
  [9050, mensal(9500)], [9051, mensal(2100)], [9052, mensal(6800)], [9054, mensal(6000)],
];
const PREVISAO_2027 = PREVISAO_2026.map(([conta, meses]) => [conta, reajuste(meses, 1.06)]);

let semente = 20261213;
const sortear = (n) => {
  semente = (semente * 1103515245 + 12345) % 2147483648;
  return semente % n;
};
const valor = (min, max) => Math.round((min + (max > min ? sortear(Math.round((max - min) * 100)) / 100 : 0)) * 100) / 100;

async function criarContas() {
  const superior = new Map();
  for (const [codigo, cod, nome, anaSin, rd] of CONTAS) {
    const [c] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'plano_contabil')} WHERE CODIGO = ?`, [codigo]);
    if (!c.qtd) {
      await u.inserir('principal', 'plano_contabil', [{
        FILIAL: 1, CODIGO: codigo, NOME: nome, ANA_SIN: anaSin, NIVEL: cod.split('.').length, COD_CONTABIL: cod, TIPO_CONTA: 'R', ATIVA: 'S',
        COD_RELACIONAL: String(codigo), DEB_CRE: rd === 'R' ? 'C' : 'D', ID_CONTA_TITULAR: 0, REL_BALANCETE: 'T', DATA_CADASTRO: u.dia(-60), DATA_ALTERACAO: u.dia(-60),
      }]);
    }
    superior.set(cod, codigo);
    const pai = cod.includes('.') ? superior.get(cod.slice(0, cod.lastIndexOf('.'))) : 0;
    const [f] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'plano_financeiro')} WHERE CODIGO = ?`, [codigo]);
    if (!f.qtd) {
      await u.inserir('principal', 'plano_financeiro', [{
        CODIGO: codigo, NOME: nome, PLANO_CONTAS: 'P', TIPO: anaSin === 'S' ? 'T' : 'O', SUPERIOR: pai || 0, COD_CONTABIL: cod, TIPO_CONTA: 'R',
        ATIVO: 'S', COD_RELACIONAL: 0, TOTAL_RESULT: 'S', RECEITA_DESPESA: rd, ID_CONTA_TITULAR: pai || 0, DATA_CADASTRO: u.dia(-60),
      }]);
    }
  }
  // Conta do resultado do exercício, que recebe o encerramento das contas de resultado
  const [r] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'plano_contabil')} WHERE CODIGO = ?`, [RESULTADO_EXERCICIO]);
  if (!r.qtd) {
    await u.inserir('principal', 'plano_contabil', [{
      FILIAL: 1, CODIGO: RESULTADO_EXERCICIO, NOME: 'Resultado do exercício do condomínio', ANA_SIN: 'A', NIVEL: 4, COD_CONTABIL: '2.3.1.01', TIPO_CONTA: 'L', ATIVA: 'S',
      COD_RELACIONAL: String(RESULTADO_EXERCICIO), DEB_CRE: 'C', ID_CONTA_TITULAR: 0, REL_BALANCETE: 'T', DATA_CADASTRO: u.dia(-60), DATA_ALTERACAO: u.dia(-60),
    }]);
  }
}

async function cenario(nome, ano, previsao) {
  const antigos = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cenarios')} WHERE FILIAL = ? AND CONVERT(NOME USING utf8) = ?`, [FILIAL, nome]);
  for (const c of antigos) await u.api('DELETE', `/cenario/${c.CODIGO}`, undefined, { tolerar: true });
  const criado = await u.api('POST', '/cenario', { nome, ano, filial: FILIAL, teto_gastos: 'N' });
  const codigo = criado && criado.codigo;
  if (!codigo) throw new Error(`Cenário "${nome}" não foi criado.`);
  await u.api('PUT', `/cenario/${codigo}/previsao`, { valores: previsao.map(([conta, meses]) => ({ conta, meses })) });
  return codigo;
}

async function movimentar(ano, mesAtual, ultimoEncerrado) {
  const antigos = await u.sql(`SELECT ID_LOTE FROM ${T('principal', 'contabil_lote')} WHERE FILIAL = ? AND HISTORICO LIKE ?`, [FILIAL, `${PREFIXO}%`]);
  if (antigos.length) {
    const ids = antigos.map((l) => l.ID_LOTE);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote')} WHERE ID_LOTE IN (?)`, [ids]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = ? AND EXERCICIO = ?`, [FILIAL, ano]);
  const fimDoMes = (m) => new Date(Date.UTC(ano, m, 0)).toISOString().slice(0, 10);
  const competencia = new Map();
  for (let m = 1; m <= mesAtual; m++) {
    const e = m <= ultimoEncerrado;
    competencia.set(m, await u.inserir('principal', 'contabil_competencia', [{
      FILIAL, EXERCICIO: ano, COMPETENCIA: m, STATUS: e ? 'E' : 'A',
      DATA_APURACAO_RESULTADO: e ? fimDoMes(m) : '0000-00-00', DATA_ENCERRAMENTO: e ? fimDoMes(m) : '0000-00-00', DATA_CADASTRO: `${ano}-${String(m).padStart(2, '0')}-01`,
    }]));
  }

  let lancamentos = 0;
  for (let m = 1; m <= mesAtual; m++) {
    const encerrado = m <= ultimoEncerrado;
    const mm = String(m).padStart(2, '0');
    const data = (d) => `${ano}-${mm}-${String(Math.min(d, Number(fimDoMes(m).slice(8)))).padStart(2, '0')}`;
    const taxas = valor(117500, 123800);
    const grupos = [
      [data(5), 'taxas do mês', [{ debito: RECEBER, credito: 9042, valor: taxas, historico: `Taxas condominiais ref. ${mm}/${ano}` }]],
      [data(12), 'outras receitas', [
        { debito: BANCO, credito: 9043, valor: valor(700, 2600), historico: `Multas e juros de taxas pagas em atraso ${mm}/${ano}` },
        ...(m % 3 === 0 ? [] : [{ debito: BANCO, credito: 9044, valor: valor(400, 1600), historico: `Locação do salão de festas ${mm}/${ano}` }]),
      ]],
      [data(15), 'despesas do mês', [
        { debito: 9046, credito: FORNECEDORES, valor: m === 12 ? valor(78500, 80200) : valor(38800, 40900), historico: `Folha de pagamento e encargos ${mm}/${ano}${m === 12 ? ' (com 13º)' : ''}` },
        { debito: 9047, credito: FORNECEDORES, valor: valor(20500, 26800), historico: `Energia elétrica das áreas comuns ref. ${mm}/${ano}` },
        { debito: 9048, credito: FORNECEDORES, valor: valor(7100, 9300), historico: `Água e esgoto ref. ${mm}/${ano}` },
        { debito: 9049, credito: FORNECEDORES, valor: m % 4 === 2 ? valor(14500, 18900) : valor(3800, 7900), historico: m % 4 === 2 ? 'Reforma da bomba da piscina e pintura da guarita' : `Manutenção preventiva ${mm}/${ano}` },
        { debito: 9050, credito: FORNECEDORES, valor: 9500, historico: `Limpeza e jardinagem ${mm}/${ano}` },
        { debito: 9051, credito: FORNECEDORES, valor: 2100, historico: `Seguro predial (parcela ${m}/12)` },
        { debito: 9052, credito: FORNECEDORES, valor: 6800, historico: `Honorários da administradora ${mm}/${ano}` },
        { debito: 9053, credito: BANCO, valor: valor(280, 460), historico: `Tarifas bancárias ${mm}/${ano}` },
      ]],
      [data(28), 'fundo de reserva', [{ debito: 9054, credito: FUNDO_PASSIVO, valor: Math.round(taxas * 5) / 100, historico: `Fundo de reserva (5% das taxas) ${mm}/${ano}` }]],
    ];
    const saldoResultado = new Map();
    for (const [dia, nome, itens] of grupos) {
      lancamentos += await gravarLote(ano, m, dia, nome, itens, encerrado, competencia.get(m), 'D');
      for (const l of itens) {
        saldoResultado.set(l.debito, (saldoResultado.get(l.debito) || 0) - l.valor);
        saldoResultado.set(l.credito, (saldoResultado.get(l.credito) || 0) + l.valor);
      }
    }
    if (encerrado) {
      // Encerramento: zera as contas de resultado contra o resultado do exercício (o relatório não conta estes lançamentos)
      const itens = [...saldoResultado.entries()].filter(([conta, s]) => conta >= 9040 && conta <= 9054 && Math.abs(s) > 0.001).map(([conta, s]) => (
        s > 0
          ? { debito: conta, credito: RESULTADO_EXERCICIO, valor: Math.round(s * 100) / 100, historico: `Encerramento do resultado ${mm}/${ano}` }
          : { debito: RESULTADO_EXERCICIO, credito: conta, valor: Math.round(-s * 100) / 100, historico: `Encerramento do resultado ${mm}/${ano}` }
      ));
      lancamentos += await gravarLote(ano, m, fimDoMes(m), 'encerramento', itens, true, competencia.get(m), 'E');
    }
  }
  return lancamentos;
}

async function gravarLote(ano, m, dia, nome, itens, encerrado, idCompetencia, tipo) {
  const mm = String(m).padStart(2, '0');
  const total = Math.round(itens.reduce((s, l) => s + l.valor, 0) * 100) / 100;
  const id = await u.inserir('principal', 'contabil_lote', [{
    FILIAL, EXERCICIO: ano, COMPETENCIA: m, DATA_LANCAMENTO: dia, DATA_CADASTRO: dia, DATA_ALTERACAO: dia,
    LIG_ID_COMPETENCIA: idCompetencia, TOTAL_LOTE: total, STATUS: encerrado ? 'E' : 'A', LIG_ID_HISTORICO: 0,
    HISTORICO: `${PREFIXO}${nome} ${mm}/${ano}`, CONTA_DEBITO: 0, CONTA_CREDITO: 0, MODULO: 'M', LIG_ID_CHAVE: 0, LIG_ID_CODBAIXA: 0, BAIXA_MULTIPLA: 'N',
  }]);
  await u.inserir('principal', 'contabil_lote_mvto', itens.map((l) => ({
    LIG_ID_LOTE: id, EXERCICIO: ano, COMPETENCIA: m, DEB_CRE: 'D', LIG_ID_DEBITO: l.debito, LIG_ID_CREDITO: l.credito,
    VALOR: l.valor, HISTORICO: l.historico, STATUS: encerrado ? 'E' : 'A', CHAVE_MVTO: 0, DOCUMENTO: '',
    COD_BAIXA: 0, TIPO_LANCAMENTO: tipo, LOTE_EXPORTACAO: 0, LIG_ID_HISTORICO: 0,
  })));
  return itens.length;
}

async function gerar(ctx) {
  const hoje = u.dia(0);
  const ano = Number(hoje.slice(0, 4));
  const mesAtual = Number(hoje.slice(5, 7));
  await criarContas();
  // O cadastro de cenários só inclui as contas que totalizam no resultado: o fundo de reserva entra no cenário e depois é
  // marcado para não totalizar (como numa base em que a marcação mudou depois de o cenário existir)
  await u.sql(`UPDATE ${T('principal', 'plano_financeiro')} SET TOTAL_RESULT = 'S' WHERE CODIGO = 9054`);
  const c1 = await cenario(`Orçamento ${ano} - condomínio`, ano, PREVISAO_2026);
  const c2 = await cenario(`Orçamento ${ano + 1} - condomínio`, ano + 1, PREVISAO_2027);
  await u.sql(`UPDATE ${T('principal', 'plano_financeiro')} SET TOTAL_RESULT = 'N' WHERE CODIGO = 9054`);
  const lancamentos = await movimentar(ano, mesAtual, Math.max(0, mesAtual - 2));
  ctx.contagem['Lançamentos da previsão e realização (empresa 12, ano atual)'] = lancamentos;
  ctx.contagem['Cenários do condomínio (empresa 12)'] = [c1, c2].filter(Boolean).length;
}

module.exports = { gerar };
