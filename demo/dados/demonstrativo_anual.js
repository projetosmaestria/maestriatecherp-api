// Contábil > Demonstrativo anual: as despesas do condomínio fictício (empresa 4, a do resumo do balancete) mês a mês,
// no molde do demonstrativo do ALAC:
//   - contas próprias no plano demo (9120 a 9131): despesas comuns (sintética 3.3) com folha, energia, água,
//     manutenção, limpeza, impostos e outras; recuperação de despesas (sintética credora 3.3.10) com a energia e a água
//     recuperadas dos lojistas e outras recuperações;
//   - lançamentos de todos os meses do ano até o atual (status como as competências do resumo: encerradas até dois
//     meses antes do atual, as últimas provisórias), com a receita de taxas condominiais e os serviços contábeis que o
//     resumo do balancete já lança;
//   - as linhas configuradas pela API (com o log de alterações): contas, líquidos de energia e de água, subtotal,
//     a sintética da recuperação (que só soma o que não tem linha própria) e a receita como informativa; a energia da
//     loja (9022) fica fora das linhas para a tela mostrar o aviso de "contas fora". Depois uma alteração e uma troca
//     de ordem, para o histórico.
// Rodar depois de dados/resumo_balancete.js (competências da empresa 4). Reexecutável: lotes ("Demonstrativo demo: ...")
// e linhas são recriados.
const u = require('./util');

const PREFIXO = 'Demonstrativo demo: ';
const FILIAL = 4;
const FORNECEDORES = 9013;
const RECEBER = 9032;
const CONTABEIS = 9024;
const RECEITA = 9035;
const CONTAS = [
  // [código, código contábil, nome, analítica/sintética, natureza]
  [9120, '3.3', 'Despesas comuns do condomínio', 'S', 'D'],
  [9121, '3.3.01', 'Folha de pagamento e encargos', 'A', 'D'],
  [9122, '3.3.02', 'Energia elétrica das áreas comuns', 'A', 'D'],
  [9123, '3.3.03', 'Água e esgoto', 'A', 'D'],
  [9124, '3.3.04', 'Manutenção e conservação', 'A', 'D'],
  [9125, '3.3.05', 'Limpeza e vigilância', 'A', 'D'],
  [9126, '3.3.06', 'Impostos e taxas', 'A', 'D'],
  [9127, '3.3.07', 'Outras despesas', 'A', 'D'],
  [9128, '3.3.10', 'Recuperação de despesas', 'S', 'C'],
  [9129, '3.3.10.01', 'Energia recuperada dos lojistas', 'A', 'C'],
  [9130, '3.3.10.02', 'Água recuperada dos lojistas', 'A', 'C'],
  [9131, '3.3.10.03', 'Outras recuperações', 'A', 'C'],
];

let semente = 20261213;
const sortear = (n) => {
  semente = (semente * 1103515245 + 12345) % 2147483648;
  return semente % n;
};
const valor = (min, max) => Math.round((min + (max > min ? sortear(Math.round((max - min) * 100)) / 100 : 0)) * 100) / 100;

async function criarContas() {
  const T = u.T;
  for (const [codigo, cod, nome, anaSin, dc] of CONTAS) {
    const [x] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'plano_contabil')} WHERE CODIGO = ?`, [codigo]);
    if (!x.qtd) {
      await u.inserir('principal', 'plano_contabil', [{
        FILIAL: 1, CODIGO: codigo, NOME: nome, ANA_SIN: anaSin, NIVEL: cod.split('.').length, COD_CONTABIL: cod, TIPO_CONTA: 'R', ATIVA: 'S',
        COD_RELACIONAL: String(codigo), DEB_CRE: dc, ID_CONTA_TITULAR: 0, REL_BALANCETE: 'T', DATA_CADASTRO: u.dia(-60), DATA_ALTERACAO: u.dia(-60),
      }]);
    }
  }
}

async function movimentar(ano, mesAtual) {
  const T = u.T;
  const antigos = await u.sql(`SELECT ID_LOTE FROM ${T('principal', 'contabil_lote')} WHERE FILIAL = ? AND HISTORICO LIKE ?`, [FILIAL, `${PREFIXO}%`]);
  if (antigos.length) {
    const ids = antigos.map((l) => l.ID_LOTE);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote')} WHERE ID_LOTE IN (?)`, [ids]);
  }
  const competencias = await u.sql(`SELECT CODIGO, COMPETENCIA, STATUS FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = ? AND EXERCICIO = ?`, [FILIAL, ano]);
  const porMes = new Map(competencias.map((c) => [c.COMPETENCIA, c]));
  const fimDoMes = (m) => Number(new Date(Date.UTC(ano, m, 0)).toISOString().slice(8, 10));
  let lancamentos = 0;
  for (let m = 1; m <= mesAtual; m++) {
    const comp = porMes.get(m);
    if (!comp) continue;
    const status = comp.STATUS === 'E' ? 'E' : 'A';
    const mm = String(m).padStart(2, '0');
    const data = (d) => `${ano}-${mm}-${String(Math.min(d, fimDoMes(m))).padStart(2, '0')}`;
    // verão: mais energia e água
    const verao = [1, 2, 3, 12].includes(m) ? 1.25 : 1;
    const energia = valor(38000 * verao, 44000 * verao);
    const agua = valor(9200 * verao, 11800 * verao);
    const grupos = [
      [data(6), 'folha', [
        { debito: 9121, credito: FORNECEDORES, valor: valor(61500, 63800), historico: `Folha de pagamento e encargos ${mm}/${ano}` },
      ]],
      [data(10), 'contas de consumo', [
        { debito: 9122, credito: FORNECEDORES, valor: energia, historico: `Energia elétrica das áreas comuns ${mm}/${ano}` },
        { debito: 9123, credito: FORNECEDORES, valor: agua, historico: `Água e esgoto ${mm}/${ano}` },
      ]],
      [data(14), 'serviços', [
        { debito: 9124, credito: FORNECEDORES, valor: valor(8500, 17500), historico: `Manutenção e conservação ${mm}/${ano}` },
        { debito: 9125, credito: FORNECEDORES, valor: valor(27900, 28600), historico: `Limpeza e vigilância ${mm}/${ano}` },
        { debito: 9126, credito: FORNECEDORES, valor: m === 2 ? valor(14200, 14200) : valor(1100, 1600), historico: m === 2 ? `IPTU das áreas comuns ${ano}` : `Taxas e licenças ${mm}/${ano}` },
        { debito: 9127, credito: FORNECEDORES, valor: valor(1800, 4200), historico: `Despesas diversas ${mm}/${ano}` },
      ]],
      [data(25), 'recuperações', [
        { debito: RECEBER, credito: 9129, valor: Math.round(energia * 0.62 * 100) / 100, historico: `Rateio de energia aos lojistas ${mm}/${ano}` },
        { debito: RECEBER, credito: 9130, valor: Math.round(agua * 0.55 * 100) / 100, historico: `Rateio de água aos lojistas ${mm}/${ano}` },
        { debito: RECEBER, credito: 9131, valor: valor(900, 2400), historico: `Reembolso de despesas de lojistas ${mm}/${ano}` },
      ]],
    ];
    for (const [dia, nome, itens] of grupos) {
      const total = Math.round(itens.reduce((s, l) => s + l.valor, 0) * 100) / 100;
      const id = await u.inserir('principal', 'contabil_lote', [{
        FILIAL, EXERCICIO: ano, COMPETENCIA: m, DATA_LANCAMENTO: dia, DATA_CADASTRO: dia, DATA_ALTERACAO: dia,
        LIG_ID_COMPETENCIA: comp.CODIGO, TOTAL_LOTE: total, STATUS: status, LIG_ID_HISTORICO: 0,
        HISTORICO: `${PREFIXO}${nome} ${mm}/${ano}`, CONTA_DEBITO: 0, CONTA_CREDITO: 0, MODULO: 'M', LIG_ID_CHAVE: 0, LIG_ID_CODBAIXA: 0, BAIXA_MULTIPLA: 'N',
      }]);
      await u.inserir('principal', 'contabil_lote_mvto', itens.map((l) => ({
        LIG_ID_LOTE: id, EXERCICIO: ano, COMPETENCIA: m, DEB_CRE: 'D', LIG_ID_DEBITO: l.debito, LIG_ID_CREDITO: l.credito,
        VALOR: l.valor, HISTORICO: l.historico, STATUS: status, CHAVE_MVTO: 0, DOCUMENTO: '',
        COD_BAIXA: 0, TIPO_LANCAMENTO: 'D', LOTE_EXPORTACAO: 0, LIG_ID_HISTORICO: 0,
      })));
      lancamentos += itens.length;
    }
  }
  return lancamentos;
}

// Linhas no molde do ALAC: tipo, nome, quantidade de linhas do líquido, contas
const LINHAS = [
  ['C', '', null, [9121]],
  ['C', '', null, [9122]],
  ['C', '', null, [9129]],
  ['L', 'Líquido da energia elétrica', 2, []],
  ['C', '', null, [9123]],
  ['C', '', null, [9130]],
  ['L', 'Líquido da água e esgoto', 2, []],
  ['C', '', null, [9124]],
  ['C', '', null, [9125]],
  ['S', 'Subtotal das despesas comuns', null, []],
  ['C', 'Impostos, taxas e outras despesas', null, [9126, 9127, CONTABEIS]],
  ['C', '', null, [9128]],
  ['I', '', null, [RECEITA]],
];

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['contabil_competencia', 'contabil_lote', 'contabil_lote_mvto', 'plano_contabil', 'contabil_demonstrativo_linha', 'contabil_demonstrativo_conta']) {
    if (!(await u.existeTabela('principal', tabela))) {
      ctx.avisos.push(`Demonstrativo anual: o banco demo não tem a tabela ${tabela} (rode o scripts_banco/script_demonstrativo_anual.sql no demo).`);
      return;
    }
  }
  const base = [FORNECEDORES, RECEBER, CONTABEIS, RECEITA];
  const existentes = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_contabil')} WHERE CODIGO IN (?)`, [base]);
  if (existentes.length < base.length) {
    ctx.avisos.push('Demonstrativo anual: faltam as contas 9013, 9024, 9032 e 9035 no plano demo (rode dados/resumo_balancete.js antes).');
    return;
  }
  await criarContas();
  const hoje = u.dia(0);
  const ano = Number(hoje.slice(0, 4));
  const mesAtual = Number(hoje.slice(5, 7));
  const lancamentos = await movimentar(ano, mesAtual);

  // Linhas pela API (log de alterações real): apaga as de uma geração anterior
  const atuais = await u.api('GET', '/contabil_demonstrativo_anual/linhas');
  for (const l of atuais.data) await u.api('DELETE', `/contabil_demonstrativo_anual/linhas/${l.id}`);
  const ids = [];
  for (const [tipo, nome, qtde, contas] of LINHAS) {
    const l = await u.api('POST', '/contabil_demonstrativo_anual/linhas', { tipo, nome, qtde_linhas: qtde, contas });
    ids.push(l.id);
  }
  // Uma alteração e uma troca de ordem, para o histórico (tudo volta ao original)
  const outras = ids[10];
  await u.api('PUT', `/contabil_demonstrativo_anual/linhas/${outras}`, { tipo: 'C', nome: 'Impostos e outras despesas', contas: [9126, 9127] });
  await u.api('PUT', `/contabil_demonstrativo_anual/linhas/${outras}`, { tipo: 'C', nome: 'Impostos, taxas e outras despesas', contas: [9126, 9127, CONTABEIS] });
  const trocada = [ids[1], ids[0], ...ids.slice(2)];
  await u.api('PUT', '/contabil_demonstrativo_anual/linhas/ordem', { ids: trocada });
  await u.api('PUT', '/contabil_demonstrativo_anual/linhas/ordem', { ids });

  ctx.contagem['Lançamentos do demonstrativo anual (empresa 4, ano atual)'] = lancamentos;
  ctx.contagem['Linhas do demonstrativo anual'] = ids.length;
}

module.exports = { gerar };
