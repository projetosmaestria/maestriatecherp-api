// Compras / Estoque > Custos e preços > Níveis de margem e Margens adicionais: níveis A, B e C (e um inativo sem
// uso) com o LBV padrão de cada um na tabela Varejo, produtos com a letra do nível (exclusão e troca de sigla
// bloqueadas, 409), margens adicionais dos quatro tipos, uma ligada a um produto (exclusão bloqueada) e uma
// inativa. Gravados pela API (para o histórico ter inclusões e alterações reais); o que não tem endpoint
// (tab_precos_niveis, cad_prod.NIVEL, margem_prod) vai por SQL.
// Reexecutável: o que já existe (mesma sigla ou descrição) não é criado de novo.
const u = require('./util');

const NIVEIS = [
  { sigla: 'A', descricao: 'Atacado e construtoras', lbv: 18, produtos: 0.35 },
  { sigla: 'B', descricao: 'Balcão', lbv: 32, produtos: 0.45, depois: { descricao: 'Balcão (varejo)' } },
  { sigla: 'C', descricao: 'Curva C (baixo giro)', lbv: 45, produtos: 0.2 },
  { sigla: 'D', descricao: 'Ponta de estoque', depois: { ativo: 'N' } }, // inativo e sem uso: pode ser excluído
];

const MARGENS = [
  { tipo: 'O', despesa: 'V', descricao: 'Frete de entrega', perc: 2.5, depois: { perc: 3 } },
  { tipo: 'O', despesa: 'F', descricao: 'Despesas administrativas', perc: 6 },
  { tipo: 'O', despesa: 'V', descricao: 'Embalagens e sacolas', perc: 0.8, produto: true }, // ligada a um produto (409)
  { tipo: 'O', despesa: 'F', descricao: 'Propaganda (feirão de 2025)', perc: 1.5, depois: { ativo: 'N' } }, // inativa
  { tipo: 'C', despesa: 'V' },
  { tipo: 'I', despesa: 'V' },
  { tipo: 'T', despesa: 'V' },
];
const TIPOS = { C: 'Comissões', I: 'Impostos', T: 'Taxas' };

async function gerar(ctx) {
  const T = u.T;

  // ---------- Níveis ----------
  const niveis = [];
  for (const n of NIVEIS) {
    const [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'niveis')} WHERE UPPER(LEFT(TRIM(SIGLA), 1)) = ?`, [n.sigla]);
    let codigo = existe && existe.CODIGO;
    if (!codigo) {
      codigo = u.idDe(await u.api('POST', '/nivel/', { sigla: n.sigla, descricao: n.descricao, ativo: 'S' }));
      if (n.depois) await u.api('PUT', `/nivel/${codigo}`, { sigla: n.sigla, descricao: n.descricao, ativo: 'S', ...n.depois });
    }
    niveis.push({ ...n, codigo });
  }

  // LBV padrão de cada nível na tabela Varejo (a de menor código)
  const [tabela] = await u.sql(`SELECT MIN(CODIGO) codigo FROM ${T('publico', 'tab_precos')}`);
  if (tabela && tabela.codigo) {
    for (const n of niveis.filter((x) => x.lbv)) {
      const [ja] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'tab_precos_niveis')} WHERE TAB_PRECO = ? AND NIVEL = ?`, [tabela.codigo, n.codigo]);
      if (!ja) await u.inserir('publico', 'tab_precos_niveis', [{ DESCRICAO: '', TAB_PRECO: tabela.codigo, DATA_CADASTRO: u.dia(0), LBV_PADRAO: n.lbv, NIVEL: n.codigo }]);
    }
  }

  // Produtos com a letra do nível (cadastro e preços por tabela), na proporção de cada nível
  const produtos = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} ORDER BY CODIGO`)).map((p) => p.CODIGO);
  let inicio = 0;
  for (const n of niveis.filter((x) => x.produtos)) {
    const lote = produtos.slice(inicio, inicio + Math.round(produtos.length * n.produtos));
    inicio += lote.length;
    if (!lote.length) continue;
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET NIVEL = ? WHERE CODIGO IN (?) AND TRIM(NIVEL) = ''`, [n.sigla, lote]);
    await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} SET NIVEL = ? WHERE PRODUTO IN (?) AND (NIVEL IS NULL OR TRIM(NIVEL) = '')`, [n.sigla, lote]);
  }

  // ---------- Margens adicionais ----------
  let ligada = null;
  for (const m of MARGENS) {
    const descricao = m.descricao || TIPOS[m.tipo];
    const [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'comp_margem')} WHERE LOWER(TRIM(DESCRICAO)) = LOWER(?)`, [descricao]);
    let codigo = existe && existe.CODIGO;
    if (!codigo) {
      const corpo = { tipo: m.tipo, despesa: m.despesa, descricao, perc: m.perc || 0, ativo: 'S' };
      codigo = u.idDe(await u.api('POST', '/margem_adicional/', corpo));
      if (m.depois) await u.api('PUT', `/margem_adicional/${codigo}`, { ...corpo, ...m.depois });
    }
    if (m.produto) ligada = codigo;
  }

  // Margem própria de um produto na tabela Varejo (percentual diferente do cadastro)
  if (ligada && tabela && tabela.codigo && produtos.length) {
    await u.sql(`INSERT IGNORE INTO ${T('publico', 'margem_prod')} (MARGEM, PRODUTO, TABELA, PROMOCAO, PERCENTUAL, LBV_LBC) VALUES (?, ?, ?, 'N', 1.2, 'LBV')`,
      [ligada, produtos[0], tabela.codigo]);
  }

  ctx.contagem['Níveis de margem'] = niveis.length;
  ctx.contagem['Margens adicionais'] = MARGENS.length;
}

module.exports = { gerar };
