// Contábil > Planejamento e realização em publicidade: o fundo de promoção fictício da empresa 12 (a mesma do condomínio
// da previsão e realização, que cria as competências do ano), com um grupo próprio no plano contábil
// ("5 - Fundo de promoção e propaganda", 9060 a 9069):
//   - receitas: contribuição dos lojistas, patrocínios de eventos e a recuperação de despesas de publicidade (marcada como
//     recuperação de despesa, entra no bloco das despesas); despesas: mídia, eventos, material gráfico e agência;
//   - lotes de todos os meses do ano até o atual (o setembro sem patrocínio e um estorno de mídia em maio, para o
//     valor com sinal); as competências são as da previsão e realização (encerradas até dois meses antes do atual);
//   - contas marcadas e saldo acumulado anterior (12/ano anterior) gravados pela API, para o histórico ter alterações
//     reais (a primeira marcação sem a agência, depois a lista completa); o mesmo para o saldo anterior.
// Reexecutável: lotes ("Publicidade demo: ...") e a competência 12 do ano anterior são recriados.
const u = require('./util');

const T = u.T;
const FILIAL = 12;
const PREFIXO = 'Publicidade demo: ';
const BANCO = 9005;
const FORNECEDORES = 9013;
const RECEBER = 9032;
// [código, estrutura, nome, analítica/sintética, natureza]
const CONTAS = [
  [9060, '5', 'Fundo de promoção e propaganda', 'S', 'C'],
  [9061, '5.1', 'Receitas do fundo de promoção', 'S', 'C'],
  [9062, '5.1.01', 'Contribuição dos lojistas ao fundo', 'A', 'C'],
  [9063, '5.1.02', 'Patrocínios de eventos', 'A', 'C'],
  [9064, '5.1.03', 'Recuperação de despesas de publicidade', 'A', 'C'],
  [9065, '5.2', 'Investimentos em publicidade', 'S', 'D'],
  [9066, '5.2.01', 'Mídia (rádio, TV e internet)', 'A', 'D'],
  [9067, '5.2.02', 'Eventos e ações promocionais', 'A', 'D'],
  [9068, '5.2.03', 'Material gráfico e decoração', 'A', 'D'],
  [9069, '5.2.04', 'Agência de publicidade', 'A', 'D'],
];

let semente = 20261214;
const sortear = (n) => {
  semente = (semente * 1103515245 + 12345) % 2147483648;
  return semente % n;
};
const valor = (min, max) => Math.round((min + (max > min ? sortear(Math.round((max - min) * 100)) / 100 : 0)) * 100) / 100;

async function criarContas() {
  for (const [codigo, cod, nome, anaSin, natureza] of CONTAS) {
    const [c] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'plano_contabil')} WHERE CODIGO = ?`, [codigo]);
    if (c.qtd) continue;
    await u.inserir('principal', 'plano_contabil', [{
      FILIAL: 1, CODIGO: codigo, NOME: nome, ANA_SIN: anaSin, NIVEL: cod.split('.').length, COD_CONTABIL: cod, TIPO_CONTA: 'R', ATIVA: 'S',
      COD_RELACIONAL: String(codigo), DEB_CRE: natureza, ID_CONTA_TITULAR: 0, REL_BALANCETE: 'T', DATA_CADASTRO: u.dia(-60), DATA_ALTERACAO: u.dia(-60),
    }]);
  }
}

async function movimentar(ano, mesAtual) {
  const antigos = await u.sql(`SELECT ID_LOTE FROM ${T('principal', 'contabil_lote')} WHERE FILIAL = ? AND HISTORICO LIKE ?`, [FILIAL, `${PREFIXO}%`]);
  if (antigos.length) {
    const ids = antigos.map((l) => l.ID_LOTE);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote')} WHERE ID_LOTE IN (?)`, [ids]);
  }
  const competencias = new Map((await u.sql(`SELECT CODIGO, COMPETENCIA, STATUS FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = ? AND EXERCICIO = ?`, [FILIAL, ano]))
    .map((c) => [Number(c.COMPETENCIA), c]));
  const fimDoMes = (m) => new Date(Date.UTC(ano, m, 0)).toISOString().slice(0, 10);
  let lancamentos = 0;
  for (let m = 1; m <= mesAtual; m++) {
    const comp = competencias.get(m);
    const encerrado = comp && comp.STATUS === 'E';
    const mm = String(m).padStart(2, '0');
    const data = (d) => `${ano}-${mm}-${String(Math.min(d, Number(fimDoMes(m).slice(8)))).padStart(2, '0')}`;
    const evento = [5, 6, 10, 11, 12].includes(m);
    const itens = [
      { debito: RECEBER, credito: 9062, valor: valor(42000, 46500), historico: `Contribuição dos lojistas ao fundo de promoção ${mm}/${ano}` },
      ...(m !== 9 && evento ? [{ debito: BANCO, credito: 9063, valor: valor(6000, 15000), historico: `Patrocínio de evento ${mm}/${ano}` }] : []),
      ...(m % 4 === 0 ? [{ debito: BANCO, credito: 9064, valor: valor(1200, 3400), historico: `Reembolso de material de campanha pelos lojistas ${mm}/${ano}` }] : []),
      { debito: 9066, credito: FORNECEDORES, valor: valor(16000, 24000), historico: `Campanha de mídia ${mm}/${ano}` },
      ...(evento ? [{ debito: 9067, credito: FORNECEDORES, valor: valor(12000, 28000), historico: m === 12 ? 'Decoração e ações de Natal' : `Evento promocional ${mm}/${ano}` }] : []),
      { debito: 9068, credito: FORNECEDORES, valor: valor(1800, 5200), historico: `Material gráfico ${mm}/${ano}` },
      { debito: 9069, credito: FORNECEDORES, valor: 6500, historico: `Honorários da agência de publicidade ${mm}/${ano}` },
      ...(m === 5 ? [{ debito: FORNECEDORES, credito: 9066, valor: 2350, historico: 'Estorno de inserção de rádio não veiculada' }] : []),
    ];
    const total = Math.round(itens.reduce((s, l) => s + l.valor, 0) * 100) / 100;
    const dia = data(20);
    const id = await u.inserir('principal', 'contabil_lote', [{
      FILIAL, EXERCICIO: ano, COMPETENCIA: m, DATA_LANCAMENTO: dia, DATA_CADASTRO: dia, DATA_ALTERACAO: dia,
      LIG_ID_COMPETENCIA: comp ? comp.CODIGO : 0, TOTAL_LOTE: total, STATUS: encerrado ? 'E' : 'A', LIG_ID_HISTORICO: 0,
      HISTORICO: `${PREFIXO}fundo de promoção ${mm}/${ano}`, CONTA_DEBITO: 0, CONTA_CREDITO: 0, MODULO: 'M', LIG_ID_CHAVE: 0, LIG_ID_CODBAIXA: 0, BAIXA_MULTIPLA: 'N',
    }]);
    await u.inserir('principal', 'contabil_lote_mvto', itens.map((l) => ({
      LIG_ID_LOTE: id, EXERCICIO: ano, COMPETENCIA: m, DEB_CRE: 'D', LIG_ID_DEBITO: l.debito, LIG_ID_CREDITO: l.credito,
      VALOR: l.valor, HISTORICO: l.historico, STATUS: encerrado ? 'E' : 'A', CHAVE_MVTO: 0, DOCUMENTO: '',
      COD_BAIXA: 0, TIPO_LANCAMENTO: 'D', LOTE_EXPORTACAO: 0, LIG_ID_HISTORICO: 0,
    })));
    lancamentos += itens.length;
  }
  return lancamentos;
}

async function gerar(ctx) {
  const hoje = u.dia(0);
  const ano = Number(hoje.slice(0, 4));
  const mesAtual = Number(hoje.slice(5, 7));
  await criarContas();
  const lancamentos = await movimentar(ano, mesAtual);

  // Competência 12 do ano anterior (guarda o saldo acumulado anterior, como no desktop)
  await u.sql(`DELETE FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = ? AND EXERCICIO = ? AND COMPETENCIA = 12`, [FILIAL, ano - 1]);
  await u.inserir('principal', 'contabil_competencia', [{
    FILIAL, EXERCICIO: ano - 1, COMPETENCIA: 12, STATUS: 'E', DATA_APURACAO_RESULTADO: `${ano - 1}-12-31`, DATA_ENCERRAMENTO: `${ano - 1}-12-31`, DATA_CADASTRO: `${ano - 1}-12-01`,
  }]);

  // Contas e saldo pela API (histórico de alterações real)
  await u.api('PUT', '/contabil_publicidade/contas', { filial: FILIAL, receitas: [9062, 9063, 9064], despesas: [9066, 9067, 9068], recuperacao: [] });
  await u.api('PUT', '/contabil_publicidade/contas', { filial: FILIAL, receitas: [9062, 9063, 9064], despesas: [9065, 9066, 9067, 9068, 9069], recuperacao: [9064] });
  await u.api('PUT', '/contabil_publicidade/saldo_anterior', { filial: FILIAL, exercicio: ano, valor: 12000 });
  await u.api('PUT', '/contabil_publicidade/saldo_anterior', { filial: FILIAL, exercicio: ano, valor: 18450.75 });
  ctx.contagem['Lançamentos do fundo de promoção (empresa 12, ano atual)'] = lancamentos;
}

module.exports = { gerar };
