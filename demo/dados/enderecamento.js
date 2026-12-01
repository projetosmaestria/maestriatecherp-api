// Compras > Estoque > Endereços, Áreas e Setores de endereçamento (API /enderecamento*, etapa 1 de
// docs/enderecamento/decisoes.md). Dados FICTÍCIOS gravados pela API (histórico de alterações real):
//   1. áreas: Depósito porta-paletes (exige mínimo e máximo), Depósito piso, Loja gôndolas, Loja Londrina (empresa 2)
//      e Mezanino antigo (inativada depois de ter setor e endereço: os filhos continuam ativos, com aviso);
//   2. setores: Rua A, Rua B, Blocado, Corredor 1, Corredor 2, Estante 1 (empresa 2), Mezanino (inativado);
//   3. endereços A1-1 … G2-01 com seta em alguns, um inativo (A1-9, some do QR Code e da separação), L-01 na empresa 2
//      e A2-2 sem produtos (o único que pode ser excluído);
//   4. produtos nos endereços: o cimento em A1-1, A1-2 (principal, a marcação passou do A1-1 para ele) e G2-01 (principal
//      no setor Loja); argamassas, cal, areia, brita, bloco e rejunte; B1-2 com um produto sem mínimo e máximo gravado
//      antes da regra (direto no banco, como os dados antigos da Grupar);
//   5. reposição: cimento em A1-2 e rejunte em G1-01 pendentes, argamassa em A1-3 finalizada;
//   6. Rafael (3) só consulta (1039.01, 1040.01, 1041.01), para os avisos de "Acesso Negado".
// Casos de bloqueio: excluir a área Depósito porta-paletes (setores e endereços), o setor Rua A (endereços), o endereço
// A1-2 (produtos e reposição) e tirar o rejunte de G1-01 (reposição pendente) respondem 409.
// Reexecutável: procura cada registro pelo nome e só cria o que falta.
//   node demo/dados/enderecamento.js
const u = require('./util');

const RAFAEL = 3;
// Setores de estoque do demo (dados/base.js): 1 Loja e 2 Depósito (empresa 1), 7 Loja Londrina (empresa 2)
const AREAS = [
  { descricao: 'Depósito – porta-paletes', setor_id: 2, exige_qtd_min_max: 'S' },
  { descricao: 'Depósito – piso', setor_id: 2, exige_qtd_min_max: 'N' },
  { descricao: 'Loja – gôndolas', setor_id: 1, exige_qtd_min_max: 'N' },
  { descricao: 'Loja Londrina – prateleiras', setor_id: 7, exige_qtd_min_max: 'N' },
  { descricao: 'Mezanino antigo', setor_id: 2, exige_qtd_min_max: 'N', inativar: true },
];
const SETORES = [
  { descricao: 'Rua A', area: 'Depósito – porta-paletes' },
  { descricao: 'Rua B', area: 'Depósito – porta-paletes' },
  { descricao: 'Blocado', area: 'Depósito – piso' },
  { descricao: 'Corredor 1', area: 'Loja – gôndolas' },
  { descricao: 'Corredor 2', area: 'Loja – gôndolas' },
  { descricao: 'Estante 1', area: 'Loja Londrina – prateleiras' },
  { descricao: 'Mezanino', area: 'Mezanino antigo', inativar: true },
];
const ENDERECOS = [
  { nome: 'A1-1', setor: 'Rua A', seta: 'C' }, { nome: 'A1-2', setor: 'Rua A', seta: 'B' }, { nome: 'A1-3', setor: 'Rua A' },
  { nome: 'A2-1', setor: 'Rua A', seta: 'D' }, { nome: 'A2-2', setor: 'Rua A' }, { nome: 'A1-9', setor: 'Rua A', inativar: true },
  { nome: 'B1-1', setor: 'Rua B', seta: 'E' }, { nome: 'B1-2', setor: 'Rua B' },
  { nome: 'P-01', setor: 'Blocado' },
  { nome: 'G1-01', setor: 'Corredor 1', seta: 'CD' }, { nome: 'G1-02', setor: 'Corredor 1' }, { nome: 'G2-01', setor: 'Corredor 2' },
  { nome: 'L-01', setor: 'Estante 1' },
  { nome: 'M-01', setor: 'Mezanino' },
];
// Produtos do demo (dados/produtos.js): 1 cimento, 2 e 3 argamassas, 4 rejunte, 5 cal, 6 areia, 7 brita, 8 bloco
const PRODUTOS = {
  'A1-1': [{ produto_id: 1, qtd_minima: 10, qtd_maxima: 80, principal: 'S' }],
  'A1-2': [{ produto_id: 1, qtd_minima: 20, qtd_maxima: 120, principal: 'S' }], // a marcação passa do A1-1 para cá
  'A1-3': [{ produto_id: 2, qtd_minima: 15, qtd_maxima: 60 }, { produto_id: 3, qtd_minima: 5, qtd_maxima: 30 }],
  'A2-1': [{ produto_id: 8, qtd_minima: 200, qtd_maxima: 1200 }],
  'B1-1': [{ produto_id: 5, qtd_minima: 8, qtd_maxima: 40 }],
  'P-01': [{ produto_id: 6, qtd_minima: 0, qtd_maxima: 0 }, { produto_id: 7, qtd_minima: 2.5, qtd_maxima: 12.5 }],
  'G1-01': [{ produto_id: 4, qtd_minima: 6, qtd_maxima: 24 }, { produto_id: 2, qtd_minima: 4, qtd_maxima: 16 }],
  'G2-01': [{ produto_id: 1, qtd_minima: 5, qtd_maxima: 20, principal: 'S' }],
  'L-01': [{ produto_id: 4, qtd_minima: 3, qtd_maxima: 12 }],
  'M-01': [{ produto_id: 5 }],
};

const chave = (t) => String(t).trim().toLowerCase();

async function gerar(ctx = {}) {
  if (!(await u.existeTabela('principal', 'enderecamento'))) {
    if (ctx.avisos) ctx.avisos.push('Endereçamento: tabelas ausentes (rode scripts_banco/script_enderecamento.sql na engepad e recrie os bancos demo).');
    return 'sem tabelas';
  }
  // 1. Áreas
  const areas = Object.fromEntries(((await u.api('GET', '/enderecamento_area?limit=-1')).data || []).map((a) => [chave(a.descricao), a.codigo]));
  for (const a of AREAS) {
    if (!areas[chave(a.descricao)]) areas[chave(a.descricao)] = u.idDe(await u.api('POST', '/enderecamento_area', { descricao: a.descricao, setor_id: a.setor_id, exige_qtd_min_max: a.exige_qtd_min_max, ativo: 'S' }));
  }
  // 2. Setores
  const setores = Object.fromEntries(((await u.api('GET', '/enderecamento_setor?limit=-1')).data || []).map((s) => [chave(s.descricao), s.codigo]));
  for (const s of SETORES) {
    if (!setores[chave(s.descricao)]) setores[chave(s.descricao)] = u.idDe(await u.api('POST', '/enderecamento_setor', { descricao: s.descricao, area_id: areas[chave(s.area)], ativo: 'S' }));
  }
  // 3. Endereços
  const enderecos = Object.fromEntries(((await u.api('GET', '/enderecamento?limit=-1')).data || []).map((e) => [chave(e.nome), e.codigo]));
  for (const e of ENDERECOS) {
    if (!enderecos[chave(e.nome)]) enderecos[chave(e.nome)] = u.idDe(await u.api('POST', '/enderecamento', { nome: e.nome, id_setor: setores[chave(e.setor)], seta: e.seta || null, ativo: true }));
  }
  // 4. Produtos nos endereços (na ordem: o A1-2 marca o cimento como principal depois do A1-1)
  for (const [nome, produtos] of Object.entries(PRODUTOS)) {
    await u.api('POST', '/vinculo_prod_enderecamento/sync', { enderecamento_id: enderecos[chave(nome)], produtos });
  }
  // Vínculo antigo sem mínimo e máximo numa área que exige (a API não aceita mais; os dados antigos têm)
  await u.sql(`INSERT INTO ${u.T('principal', 'vinculo_prod_enderecamento')} (enderecamento_id, produto_id, qtd_minima, qtd_maxima, principal)
    SELECT ?, 3, 0, 0, 'N' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM ${u.T('principal', 'vinculo_prod_enderecamento')} WHERE enderecamento_id = ? AND produto_id = 3)`,
  [enderecos[chave('B1-2')], enderecos[chave('B1-2')]]);
  // 5. Reposição
  const pendentes = ((await u.api('GET', '/vinculo_prod_ender_requisicao?situacao=todas')).data || []).map((r) => `${r.enderecamento_id}-${r.produto_id}-${r.situacao}`);
  const pedir = async (nome, produto) => {
    const e = enderecos[chave(nome)];
    if (pendentes.some((p) => p.startsWith(`${e}-${produto}-`))) return null;
    return u.idDe(await u.api('POST', '/vinculo_prod_ender_requisicao', { enderecamento_id: e, produto_id: produto }));
  };
  await pedir('A1-2', 1);
  await pedir('G1-01', 4);
  const finalizar = await pedir('A1-3', 2);
  if (finalizar) await u.api('PUT', `/vinculo_prod_ender_requisicao/${finalizar}/finalizar`);
  // Inativações (depois dos filhos: a API só avisa que eles continuam ativos)
  for (const e of ENDERECOS.filter((x) => x.inativar)) await u.api('PUT', `/enderecamento/${enderecos[chave(e.nome)]}`, { ativo: false });
  for (const s of SETORES.filter((x) => x.inativar)) await u.api('PUT', `/enderecamento_setor/${setores[chave(s.descricao)]}`, { ativo: 'N' });
  for (const a of AREAS.filter((x) => x.inativar)) await u.api('PUT', `/enderecamento_area/${areas[chave(a.descricao)]}`, { ativo: 'N' });
  // 6. Rafael só consulta
  await u.sql(`DELETE FROM ${u.T('principal', 'permissoes')} WHERE VENDEDOR = ? AND (OPCOES LIKE '1039.%' OR OPCOES LIKE '1040.%' OR OPCOES LIKE '1041.%')`, [RAFAEL]);
  await u.inserir('principal', 'permissoes', ['1039.01', '1040.01', '1041.01'].map((OPCOES) => ({ VENDEDOR: RAFAEL, OPCOES })));

  if (ctx.contagem) {
    ctx.contagem['áreas de endereçamento'] = AREAS.length;
    ctx.contagem['setores de endereçamento'] = SETORES.length;
    ctx.contagem['endereços'] = ENDERECOS.length;
  }
  return `${AREAS.length} áreas, ${SETORES.length} setores, ${ENDERECOS.length} endereços`;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log(`Endereçamento: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
