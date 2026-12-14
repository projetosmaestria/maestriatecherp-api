// Previsto x realizado (Financeiro > Previsto x realizado), para os prints e os testes: cenários do ano corrente da
// empresa 1, com a previsão tirada do movimento fictício que as etapas anteriores já gravaram (média mensal de cada
// conta por competência, com uma folga diferente por conta, para haver contas acima e abaixo do previsto):
//   - "Orçamento <ano> - loja e depósito" (sem centro de custo), base da visão por cenário;
//   - "Revisão do orçamento <ano>" com as vendas e a compra de mercadorias corrigidas, para a comparação de cenários;
//   - "Teto de gastos <ano> - Administrativo" (centro 3, teto) com o limite abaixo do gasto em alguns meses;
//   - "Orçamento <ano> - Loja" (centro 1) só com as vendas, para a visão por centro de custo.
// Gravados pela API (histórico real). Reexecutável: os cenários são reconhecidos pela descrição.
const u = require('./util');

const T = u.T;
const ano = Number(u.dia(0).slice(0, 4));
const cem = (v) => Math.max(0, Math.round(v / 100) * 100);

// Folga de cada conta no orçamento (1 = igual à média realizada): receitas um pouco otimistas, energia e
// telefone subestimados (aparecem acima do previsto), salários e aluguel justos
const FOLGA = {
  3: 1.08, 4: 0.9, 5: 1.25, 13: 0.95, 17: 1, 18: 1.02, 20: 1.5, 22: 1, 23: 0.85, 24: 0.9, 25: 1.05, 27: 1.1,
  29: 1.2, 30: 0.8, 33: 1.3, 36: 1, 40: 1.05,
};

async function mediaPorConta(filial, depart) {
  const filtroDep = depart ? 'AND P.DEPART = ?' : '';
  const par = depart ? [filial, depart] : [filial];
  const linhas = await u.sql(`
    SELECT CENTRO_CUSTO conta, SUM(VALOR) / 12 media FROM (
      SELECT P.CENTRO_CUSTO, P.VALOR FROM ${T('financeiro', 'ct_receb')} P WHERE P.FILIAL = ? AND RIGHT(P.COMPETENCIA, 4) = '${ano}' ${filtroDep}
      UNION ALL
      SELECT P.CENTRO_CUSTO, P.VALOR FROM ${T('financeiro', 'ct_pagar')} P WHERE P.FILIAL = ? AND RIGHT(P.COMPETENCIA, 4) = '${ano}' ${filtroDep}
    ) x GROUP BY CENTRO_CUSTO`, [...par, ...par]);
  const mapa = {};
  for (const l of linhas) mapa[Number(l.conta)] = Number(l.media) || 0;
  return mapa;
}

const previsao = (medias, contas, ajuste = () => 1) => contas
  .filter((c) => medias[c])
  .map((c) => ({ conta: c, meses: Array.from({ length: 12 }, (_, m) => cem(medias[c] * (FOLGA[c] || 1) * ajuste(c, m))) }));

async function existente(nome) {
  const [c] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cenarios')} WHERE CONVERT(NOME USING utf8) = ?`, [nome]);
  return c ? c.CODIGO : 0;
}

async function criar(dados, valores) {
  if (await existente(dados.nome)) return 0;
  const r = await u.api('POST', '/cenario', dados);
  const codigo = r && r.codigo;
  if (codigo && valores.length) await u.api('PUT', `/cenario/${codigo}/previsao`, { valores });
  return codigo;
}

async function gerar(ctx) {
  const geral = await mediaPorConta(1);
  const contas = Object.keys(FOLGA).map(Number);
  await criar({ nome: `Orçamento ${ano} - loja e depósito`, ano, filial: 1, teto_gastos: 'N' }, previsao(geral, contas));
  // Revisão de julho: vendas no balcão 10% menores e compra de mercadorias 5% maior no 2º semestre
  await criar({ nome: `Revisão do orçamento ${ano}`, ano, filial: 1, teto_gastos: 'N' }, previsao(geral, contas, (c, m) => {
    if (m < 6) return 1;
    if (c === 3) return 0.9;
    if (c === 13) return 1.05;
    return 1;
  }));

  // Teto do administrativo: limite 5% abaixo da média em energia e telefone, e dezembro mais apertado
  const adm = await mediaPorConta(1, 3);
  await criar({ nome: `Teto de gastos ${ano} - Administrativo`, ano, filial: 1, centro: 3, teto_gastos: 'S' },
    previsao(adm, [13, 17, 18, 22, 23, 24, 25, 27, 40], (c, m) => (m === 11 ? 0.8 : [23, 24].includes(c) ? 0.95 : 1)));

  const loja = await mediaPorConta(1, 1);
  await criar({ nome: `Orçamento ${ano} - Loja`, ano, filial: 1, centro: 1, teto_gastos: 'N' }, previsao(loja, [3, 4, 5, 13, 20]));

  const [qtd] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cenarios')} WHERE ANO = ? AND FILIAL = 1`, [ano]);
  ctx.contagem.previsto_realizado = Number(qtd.qtd) || 0;
}

module.exports = { gerar };
