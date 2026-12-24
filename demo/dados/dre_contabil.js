// Contábil > DRE contábil: as linhas do modelo pronto com as contas da empresa 31 (lançamentos de dados/balanco_patrimonial.js),
// gravadas pela API, com uma alteração no histórico. "Perdas estimadas com clientes" fica de propósito sem linha, para a
// tela mostrar o aviso. Rodar depois do balanço patrimonial. Reexecutável: as linhas são recriadas.
const u = require('./util');

const CONTAS = {
  'Receita bruta de vendas e serviços': [9145],
  'Deduções, abatimentos e impostos sobre vendas': [9178],
  'Custo das mercadorias e dos serviços vendidos': [9146],
  'Despesas com vendas': [9176],
  'Receitas financeiras': [9179],
  'Despesas financeiras': [9025, 9177],
  'Despesas gerais e administrativas': [9022, 9023, 9024, 9174],
};

async function gerar(ctx) {
  const T = (t) => u.T('principal', t);
  const codigos = Object.values(CONTAS).flat();
  const existentes = await u.sql(`SELECT CODIGO c FROM ${T('plano_contabil')} WHERE CODIGO IN (?)`, [codigos]);
  if (existentes.length < codigos.length) {
    ctx.avisos.push('DRE contábil: faltam contas no plano contábil demo.');
    return;
  }
  for (const t of ['contabil_dre_conta', 'contabil_dre_linha']) await u.sql(`DELETE FROM ${T(t)}`);
  await u.api('POST', '/contabil_dre/linhas/modelo', {});
  const { data: linhas } = await u.api('GET', '/contabil_dre/linhas');
  for (const l of linhas.filter((x) => CONTAS[x.nome])) {
    const contas = CONTAS[l.nome];
    // Em duas gravações quando há mais de uma conta: a segunda aparece no histórico da linha
    if (contas.length > 1) await u.api('PUT', `/contabil_dre/linhas/${l.id}`, { tipo: l.tipo, nome: l.nome, contas: contas.slice(0, -1) });
    await u.api('PUT', `/contabil_dre/linhas/${l.id}`, { tipo: l.tipo, nome: l.nome, contas });
  }
  ctx.contagem['DRE contábil: linhas'] = linhas.length;
}

module.exports = { gerar };
