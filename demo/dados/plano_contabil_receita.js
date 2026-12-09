// Contábil > Plano contábil Receita Federal: o catálogo da Receita (713 contas) vem de copiar_catalogos.sh; aqui as
// contas do plano financeiro demo ganham a conta da Receita, pela API (o histórico do plano financeiro mostra a
// alteração "Conta da Receita Federal"), para a listagem (coluna "Plano financeiro ligado", filtro "Ligadas"), a prévia
// e os prints da wiki:
//   - receitas de venda, custo da mercadoria, salários, encargos, energia, telefone, seguros, propaganda, caixa e banco
//     ligados à conta analítica equivalente (as vendas usam a mesma conta: a prévia mostra três contas ligadas);
//   - Aluguel passa primeiro por outra conta e depois vai para "(-) Aluguéis" (o histórico mostra a troca);
//   - as demais contas ficam sem conta da Receita (atalho "Operacionais sem conta da Receita Federal").
// Reexecutável: só grava a conta que mudou; a troca do Aluguel só acontece enquanto ele não tem conta.
const u = require('./util');

// Código no plano financeiro demo → código da conta no plano da Receita
const LIGACOES = {
  '01.01.001': '3.01.01.01.01.05',
  '01.01.002': '3.01.01.01.01.05',
  '01.01.003': '3.01.01.01.01.05',
  '02.01.001': '3.01.01.03.01.02',
  '03.01.001': '3.01.01.07.01.02',
  '03.01.002': '3.01.01.07.01.05',
  '03.02.002': '3.01.01.07.01.36',
  '03.02.003': '3.01.01.07.01.38',
  '03.02.006': '3.01.01.07.01.40',
  '03.04.001': '3.01.01.07.01.20',
  '1.1.01.001': '1.01.01.01.01',
  '1.1.01.002': '1.01.01.02.01',
};
const ALUGUEL = { plano: '03.02.001', primeiro: '3.01.01.09.01.19', final: '3.01.01.07.01.18' };

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['plano_contabil_receita', 'plano_financeiro']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`Plano da Receita: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  const receita = new Map((await u.sql(`SELECT ID, TRIM(CODIGO) cod FROM ${T('principal', 'plano_contabil_receita')}`)).map((r) => [r.cod, Number(r.ID)]));
  if (!receita.size) { ctx.avisos.push('Plano da Receita: catálogo vazio no demo (rode copiar_catalogos.sh).'); return; }
  const planos = new Map((await u.sql(`SELECT CODIGO, TRIM(COD_CONTABIL) cod, RECEITA_ID FROM ${T('principal', 'plano_financeiro')}`))
    .map((p) => [p.cod, { id: Number(p.CODIGO), receita: Number(p.RECEITA_ID) || 0 }]));

  const ligar = async (codPlano, codReceita) => {
    const plano = planos.get(codPlano);
    const id = receita.get(codReceita);
    if (!plano || !id) { ctx.avisos.push(`Plano da Receita: sem o plano ${codPlano} ou a conta ${codReceita}.`); return; }
    if (plano.receita === id) return;
    if (await u.api('PUT', `/plano_financeiro/${plano.id}`, { receita_id: id }, { tolerar: true })) plano.receita = id;
  };

  for (const [codPlano, codReceita] of Object.entries(LIGACOES)) await ligar(codPlano, codReceita);
  const aluguel = planos.get(ALUGUEL.plano);
  if (aluguel && !aluguel.receita) await ligar(ALUGUEL.plano, ALUGUEL.primeiro);
  await ligar(ALUGUEL.plano, ALUGUEL.final);

  const [{ total }] = await u.sql(`SELECT COUNT(*) total FROM ${T('principal', 'plano_financeiro')} WHERE RECEITA_ID > 0`);
  ctx.contagem['Plano financeiro com conta da Receita'] = Number(total);
}

module.exports = { gerar };
