// Cadastros > Produtos > Marcas, Grupos, Subgrupos, Categorias e Unidades de medida (telas refeitas em 14/11/2026):
// completa o que dados/produtos.js já criou com os casos que as telas precisam mostrar, gravados pela API (para o
// histórico ter inclusões e alterações reais):
//   - sem uso (podem ser excluídos): uma marca, um grupo, uma categoria e uma unidade;
//   - inativos com produtos ativos (filtro pronto): a marca Duraflex e o grupo Pisos cerâmicos ganham produtos ativos;
//   - "Site" (integrações) e "Gera lote de produção" em alguns registros;
//   - um subgrupo sem grupo (COD_GRUPO = 0, como existe em bases antigas do desktop), gravado direto no banco;
//   - a unidade CX em uso por produtos e por uma grade, para a confirmação (409) ao trocar a sigla.
// Reexecutável: o que já existe (mesmo nome) não é criado de novo. Roda depois de dados/produtos.js e dados/grades.js.
const u = require('./util');

const T = u.T;
const umDe = async (sql, valores) => (await u.sql(sql, valores))[0] || null;

async function marcaSemUso() {
  const existe = await umDe(`SELECT CODIGO codigo FROM ${T('publico', 'cad_pmar')} WHERE DESCRICAO = ?`, ['Lumina Decor']);
  if (existe) return existe.codigo;
  const r = await u.api('POST', '/marca/', { descricao: 'Lumina Decor', ativo: 'S', no_site: 'N' });
  const codigo = u.idDe(r);
  // Alteração para o histórico: passa a ser enviada ao site
  await u.api('PUT', `/marca/${codigo}`, { descricao: 'Lumina Decor', ativo: 'S', no_site: 'S' });
  return codigo;
}

async function categoriaSemUso() {
  const existe = await umDe(`SELECT CODIGO codigo FROM ${T('publico', 'cad_categ')} WHERE DESCRICAO = ?`, ['Climatização']);
  if (existe) return existe.codigo;
  return u.idDe(await u.api('POST', '/categoria/', { descricao: 'Climatização', ativo: 'S', no_site: 'N' }));
}

async function grupoSemUso(categoria) {
  const existe = await umDe(`SELECT CODIGO codigo FROM ${T('publico', 'cad_pgru')} WHERE NOME = ?`, ['Ventiladores e climatizadores']);
  if (existe) return existe.codigo;
  const codigo = u.idDe(await u.api('POST', '/grupo/', { nome: 'Ventiladores e climatizadores', nome_reduzido: 'Ventiladores', categoria_produto_id: categoria, ativo: 'S' }));
  await u.api('PUT', `/grupo/${codigo}`, { nome: 'Ventiladores e climatizadores', nome_reduzido: 'Climatização', categoria_produto_id: categoria, ativo: 'S', no_site: 'S' });
  return codigo;
}

async function unidadeSemUso() {
  const existe = await umDe(`SELECT CODIGO codigo FROM ${T('publico', 'cad_unid')} WHERE TRIM(SIGLA) = ?`, ['FD']);
  if (existe) return existe.codigo;
  return u.idDe(await u.api('POST', '/unidade_medida/', {
    sigla: 'fd', descricao: 'Fardo', sigla_unidade_tributaria: '', descricao_unidade_tributaria: '', tipo_medida: 'CAIXAS', utiliza_balanca: 'N', unidade_balanca: 'tpvPeso', ativo: 'S',
  }));
}

async function gerar(ctx) {
  const contagem = {};

  contagem.marca_sem_uso = await marcaSemUso();
  const categoria = await categoriaSemUso();
  contagem.categoria_sem_uso = categoria;
  // O grupo novo usa a categoria: ela deixa de estar "sem uso" (fica com um grupo e nenhum produto)
  contagem.grupo_sem_uso = await grupoSemUso(categoria);
  // Outra categoria realmente sem uso (sem grupo nem produto)
  if (!(await umDe(`SELECT CODIGO FROM ${T('publico', 'cad_categ')} WHERE DESCRICAO = ?`, ['Decoração']))) {
    await u.api('POST', '/categoria/', { descricao: 'Decoração', ativo: 'S' });
  }
  contagem.unidade_sem_uso = await unidadeSemUso();

  // Marca e grupo inativos com produtos ativos (filtro pronto "Inativas/Inativos com produtos ativos")
  const duraflex = await umDe(`SELECT CODIGO codigo FROM ${T('publico', 'cad_pmar')} WHERE DESCRICAO = 'Duraflex'`);
  const pisos = await umDe(`SELECT CODIGO codigo FROM ${T('publico', 'cad_pgru')} WHERE NOME = 'Pisos cerâmicos'`);
  if (duraflex) {
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET MARCA = ? WHERE ATIVO <> 'N' AND MARCA <> ? AND CODIGO IN (SELECT c FROM (SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE ATIVO <> 'N' AND GRADE = 0 ORDER BY CODIGO DESC LIMIT 2) x)`, [duraflex.codigo, duraflex.codigo]);
  }
  if (pisos) {
    const [qtd] = await u.sql(`SELECT COUNT(*) n FROM ${T('publico', 'cad_prod')} WHERE GRUPO = ? AND ATIVO <> 'N'`, [pisos.codigo]);
    if (!qtd.n) ctx.avisos.push('Pisos cerâmicos (grupo inativo) sem produtos ativos no demo.');
  }

  // "Site" e "Gera lote de produção" em alguns registros (pela API, ficam no histórico)
  for (const nome of ['Ferrabrás', 'Tintas Aurora']) {
    const m = await umDe(`SELECT CODIGO codigo, DESCRICAO descricao, ATIVO ativo FROM ${T('publico', 'cad_pmar')} WHERE DESCRICAO = ?`, [nome]);
    if (m) await u.api('PUT', `/marca/${m.codigo}`, { descricao: m.descricao, ativo: m.ativo || 'S', no_site: 'S' }, { tolerar: true });
  }
  const tintas = await umDe(`SELECT CODIGO codigo, NOME nome, NOME_REDUZIDO reduzido, CATEGORIA_PRODUTO_ID categoria FROM ${T('publico', 'cad_pgru')} WHERE NOME = 'Tintas e vernizes'`);
  if (tintas) {
    await u.api('PUT', `/grupo/${tintas.codigo}`, { nome: tintas.nome, nome_reduzido: tintas.reduzido, categoria_produto_id: tintas.categoria, ativo: 'S', no_site: 'S', gerar_loteproducao: 'S' }, { tolerar: true });
  }
  const pintura = await umDe(`SELECT CODIGO codigo, DESCRICAO descricao FROM ${T('publico', 'cad_categ')} WHERE DESCRICAO = 'Pintura'`);
  if (pintura) await u.api('PUT', `/categoria/${pintura.codigo}`, { descricao: pintura.descricao, ativo: 'S', no_site: 'S' }, { tolerar: true });

  // Subgrupo sem grupo (desktop antigo): aparece como "Sem grupo" e o formulário pede o grupo ao editar
  if (!(await umDe(`SELECT ID FROM ${T('publico', 'subgrupos')} WHERE COD_GRUPO = 0 AND DESCRICAO = ?`, ['Diversos (sem grupo)']))) {
    const [max] = await u.sql(`SELECT COALESCE(MAX(CODIGO), 0) + 1 proximo FROM ${T('publico', 'subgrupos')} WHERE COD_GRUPO = 0`);
    await u.sql(`INSERT INTO ${T('publico', 'subgrupos')} (CODIGO, COD_GRUPO, DESCRICAO, DESCRICAO_REDUZIDA, NO_SITE, ATIVO, DATA_CADASTRO) VALUES (?, 0, 'Diversos (sem grupo)', 'Diversos', 'N', 'S', CURDATE())`, [max.proximo]);
  }

  // Unidade CX também numa grade (a confirmação ao trocar a sigla mostra produtos e grades)
  const cx = await umDe(`SELECT CODIGO codigo, TRIM(SIGLA) sigla, DESCRICAO descricao FROM ${T('publico', 'cad_unid')} WHERE TRIM(SIGLA) = 'CX'`);
  const grade = await umDe(`SELECT CODIGO codigo FROM ${T('publico', 'grades')} ORDER BY CODIGO LIMIT 1`);
  if (cx && grade && !(await umDe(`SELECT 1 FROM ${T('publico', 'unid_grade')} WHERE GRADE = ? AND CODUNID = ?`, [grade.codigo, cx.codigo]))) {
    const [item] = await u.sql(`SELECT COALESCE(MAX(ITEM), 0) + 1 proximo FROM ${T('publico', 'unid_grade')} WHERE GRADE = ?`, [grade.codigo]);
    await u.sql(`INSERT INTO ${T('publico', 'unid_grade')} (GRADE, ITEM, DESCRICAO, SIGLA, FRACIONAVEL, FATOR_VAL, FATOR_QTDE, PADR_ENT, PADR_SAI, CODUNID) VALUES (?, ?, ?, ?, 'N', 12, 12, 'N', 'N', ?)`,
      [grade.codigo, item.proximo, cx.descricao, cx.sigla, cx.codigo]);
  }
  if (cx) {
    const [uso] = await u.sql(`SELECT COUNT(DISTINCT PRODUTO) n FROM ${T('publico', 'unid_prod')} WHERE CODUNID = ?`, [cx.codigo]);
    if (!uso.n) ctx.avisos.push('Unidade CX sem produtos no demo (a confirmação ao trocar a sigla não aparece).');
  }

  ctx.contagem['Cadastros auxiliares de produtos (casos das telas)'] = Object.values(contagem).filter(Boolean).length + 2;
}

module.exports = { gerar };
