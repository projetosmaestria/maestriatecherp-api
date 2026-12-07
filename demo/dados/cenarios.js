// Cenários (Financeiro > Cenários), para os prints e os testes, todos pela API (histórico de alterações real):
//   - "Orçamento 2027" da empresa 1, sem centro de custo, com a previsão de receitas e despesas dos 12 meses (vendas
//     com sazonalidade, folha, aluguel, energia...), depois alterada (13º em dezembro e reajuste do aluguel);
//   - "Orçamento 2027 - Vendas externas" (centro 5) só com a equipe de rua;
//   - "Teto de gastos 2027 - Administrativo" (teto, centro 3) com o limite das despesas administrativas;
//   - "Orçamento 2027 - Londrina" (empresa 2), "Plano de investimentos 2027" de todas as empresas (centro 6 - Diretoria);
//   - "Orçamento 2028" duplicado do de 2027 (mesmos valores) e "Rascunho 2026" sem nenhum valor lançado.
// Reexecutável: os cenários são reconhecidos pela descrição.
const u = require('./util');

const T = u.T;
const ano = 2027;
const mensal = (v) => Array(12).fill(v);
// Vendas com mais movimento no 2º semestre (obra seca) e queda em janeiro e fevereiro
const SAZONAL = [0.8, 0.85, 1, 1, 1.05, 1, 1, 1.1, 1.15, 1.2, 1.15, 0.9];
const sazonal = (base) => SAZONAL.map((f) => Math.round(base * f * 100) / 100);

const ORCAMENTO = [
  [3, sazonal(185000)], [4, sazonal(92000)], [5, sazonal(38000)], [6, mensal(2400)], [8, mensal(650)], [10, mensal(1200)],
  [13, sazonal(168000)], [14, sazonal(7400)],
  [17, mensal(48500)], [18, mensal(14200)], [19, mensal(6100)], [20, sazonal(9800)],
  [22, mensal(12000)], [23, mensal(3800)], [24, mensal(950)], [25, mensal(2600)], [27, mensal(780)],
  [29, mensal(4200)], [30, mensal(1500)], [31, [0, 3900, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
  [33, mensal(3500)], [34, sazonal(4100)], [36, mensal(390)], [37, mensal(1200)], [40, sazonal(19500)],
];
const VENDAS_EXTERNAS = [[4, sazonal(92000)], [20, sazonal(4600)], [29, mensal(2800)], [30, mensal(900)], [33, mensal(1200)]];
const TETO_ADMINISTRATIVO = [[22, mensal(12500)], [23, mensal(4000)], [24, mensal(1000)], [25, mensal(2800)], [27, mensal(800)]];
const LONDRINA = [[3, sazonal(140000)], [6, mensal(800)], [13, sazonal(95000)], [17, mensal(15800)], [18, mensal(4700)], [22, mensal(6500)], [23, mensal(1400)], [40, sazonal(6400)]];
const INVESTIMENTOS = [[33, [0, 0, 15000, 0, 0, 15000, 0, 0, 25000, 0, 0, 0]], [30, [0, 0, 0, 0, 8000, 0, 0, 0, 0, 0, 8000, 0]]];

const valores = (lista) => lista.map(([conta, meses]) => ({ conta, meses }));

async function existente(nome) {
  const [c] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cenarios')} WHERE CONVERT(NOME USING utf8) = ?`, [nome]);
  return c ? c.CODIGO : 0;
}

async function criar(dados, previsao) {
  let codigo = await existente(dados.nome);
  if (codigo) return { codigo, novo: false };
  const r = await u.api('POST', '/cenario', dados);
  codigo = r && r.codigo;
  if (codigo && previsao) await u.api('PUT', `/cenario/${codigo}/previsao`, { valores: valores(previsao) });
  return { codigo, novo: !!codigo };
}

async function gerar(ctx) {
  // Juliana (colaboradora 4, financeiro) só consulta os cenários: print do "Acesso Negado" ao clicar em Novo cenário
  await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) SELECT 4, '168.01' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 4 AND OPCOES = '168.01')`);
  // O orçamento é renomeado depois de criado: reexecutando, vale o nome novo
  const renomeado = await existente(`Orçamento ${ano} - loja e depósito`);
  const orcamento = renomeado ? { codigo: renomeado, novo: false } : await criar({ nome: `Orçamento ${ano}`, ano, filial: 1, teto_gastos: 'N' }, ORCAMENTO);
  if (orcamento.novo) {
    // Alterado depois: 13º salário em dezembro, reajuste do aluguel a partir de julho e a descrição
    await u.api('PUT', `/cenario/${orcamento.codigo}/previsao`, {
      valores: valores([[17, [...mensal(48500).slice(0, 11), 97000]], [22, [...mensal(12000).slice(0, 6), ...mensal(12600).slice(0, 6)]]]),
    });
    await u.api('PUT', `/cenario/${orcamento.codigo}`, { nome: `Orçamento ${ano} - loja e depósito`, ano, filial: 1, teto_gastos: 'N' });
  }
  await criar({ nome: `Orçamento ${ano} - Vendas externas`, ano, filial: 1, centro: 5, teto_gastos: 'N' }, VENDAS_EXTERNAS);
  await criar({ nome: `Teto de gastos ${ano} - Administrativo`, ano, filial: 1, centro: 3, teto_gastos: 'S' }, TETO_ADMINISTRATIVO);
  await criar({ nome: `Orçamento ${ano} - Londrina`, ano, filial: 2, teto_gastos: 'N' }, LONDRINA);
  await criar({ nome: `Plano de investimentos ${ano}`, ano, filial: 0, centro: 6, teto_gastos: 'N' }, INVESTIMENTOS);
  const origem = orcamento.codigo;
  if (origem) await criar({ nome: `Orçamento ${ano + 1}`, ano: ano + 1, filial: 1, teto_gastos: 'N', duplicar_de: origem });
  await criar({ nome: 'Rascunho 2026', ano: 2026, filial: 1, centro: 1, teto_gastos: 'N' });

  const [qtd] = await u.sql(`SELECT COUNT(*) qtd, SUM(TETO_GASTOS = 'S') teto FROM ${T('principal', 'cenarios')}`);
  ctx.contagem.cenarios = { cenarios: Number(qtd.qtd) || 0, teto: Number(qtd.teto) || 0 };
}

module.exports = { gerar };
