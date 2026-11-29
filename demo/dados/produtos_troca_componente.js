// Produtos > Mais ações > Alterar item na engenharia (009.43): casos para trocar o eletrodo E6013 (PCP-04, usado na
// estrutura de 8 produtos da oficina, dados/ppcp.js) por outro componente:
//   - Eletrodo E7018 2,5 mm (TROCA-01): novo componente válido, com custo médio;
//   - Eletrodo E6013 3,25 mm (TROCA-02): sem custo médio, para a recusa (como o desktop);
//   - Kit de solda para manutenção (TROCA-03): estrutura com o E6013 trocada pela API pelo E7018, para o histórico
//     do kit mostrar a troca real (componente que saiu e o que entrou, quantidade mantida).
// Os outros bloqueios já existem nos dados do PPCP: trocar pelo tubo metalon 20 x 20 (já está em vários produtos),
// pelo portão basculante (estrutura circular: ele usa o quadro soldado) ou pelo próprio quadro soldado.
// Reexecutável: produtos procurados pelo NUM_ORIGINAL. Roda depois de dados/ppcp.js.
const u = require('./util');

const T = u.T;
const id = async (sql, valores) => { const [l] = await u.sql(sql, valores); return l ? Number(l.id) : null; };

const NOVOS = [
  ['TROCA-01', 'Eletrodo revestido E7018 2,5 mm', 'KG', 'S', 27.9],
  ['TROCA-02', 'Eletrodo revestido E6013 3,25 mm', 'KG', 'S', 0],
  ['TROCA-03', 'Kit de solda para manutenção', 'KIT', 'N', 0],
];

async function garantir(eletrodo) {
  const codigos = {};
  const [ref] = await u.sql(`SELECT GRUPO grupo, SUBGRUPO subgrupo, CATEGORIA categoria, CLASS_FISCAL classe FROM ${T('publico', 'cad_prod')} WHERE CODIGO = ?`, [eletrodo]);
  for (const [num, descricao, sigla, fracionavel, custo] of NOVOS) {
    codigos[num] = await id(`SELECT CODIGO id FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = ? LIMIT 1`, [num]);
    if (codigos[num]) continue;
    const unid = await id(`SELECT CODIGO id FROM ${T('publico', 'cad_unid')} WHERE SIGLA = ? LIMIT 1`, [sigla]);
    codigos[num] = u.idDe(await u.api('POST', '/produto', {
      descricao, descr_reduz: descricao.slice(0, 60), tipo: 1, ativo: 'S', grupo: ref.grupo, subgrupo: ref.subgrupo, marca: 0, categoria: ref.categoria,
      class_fiscal: ref.classe, num_fabricante: '', num_original: num, origem: '0', estoque_min: 0, estoque_max: 0, mov_saldo: 'S', peso: 0,
      unidades: [{ codunid: unid, fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel }],
      precos: [],
    }));
    if (custo) await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET CUSTO_MEDIO = ?, ULT_CUSTO = ? WHERE CODIGO = ?`, [custo, custo, codigos[num]]);
  }
  return codigos;
}

async function gerar(ctx) {
  const eletrodo = await id(`SELECT CODIGO id FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = 'PCP-04' LIMIT 1`);
  const zarcao = await id(`SELECT CODIGO id FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = 'PCP-05' LIMIT 1`);
  if (!eletrodo || !zarcao) { ctx.avisos.push('Troca de componente: eletrodo/zarcão do PPCP não encontrados (rode dados/ppcp.js antes).'); return; }
  const c = await garantir(eletrodo);
  const kit = c['TROCA-03'];
  // Kit montado com o E6013 (como estava antes) e trocado pela API pelo E7018: o histórico do kit mostra a troca
  const [tem] = await u.sql(`SELECT COUNT(*) n FROM ${T('publico', 'com_prod')} WHERE PRODUTO = ?`, [kit]);
  if (!Number(tem.n)) {
    await u.inserir('publico', 'com_prod', [
      { PRODUTO: kit, SEQ: 1, SUBPRODUTO: eletrodo, QUANTIDADE: 1, PERDA: 0, ORIGEM: 'ESTRUTURA' },
      { PRODUTO: kit, SEQ: 2, SUBPRODUTO: zarcao, QUANTIDADE: 1, PERDA: 0, ORIGEM: 'ESTRUTURA' },
    ]);
    await u.api('POST', `/produto/${eletrodo}/engenharia/troca`, { novo: c['TROCA-01'], produtos: [kit], recalcular_custo: true }, { tolerar: true });
  }
  ctx.contagem['troca de componente'] = Object.keys(c).length;
}

module.exports = { gerar };
