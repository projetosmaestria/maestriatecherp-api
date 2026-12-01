// Financeiro > Cadastros > Atividades do projeto: atividades fictícias de duas obras, gravadas pela API (histórico real
// de inclusão e uma alteração), com os três andamentos (concluída, em andamento — uma com o fim estimado vencido — e não
// iniciada), esforço, custos e receitas, dois tipos de atividade (cadastro do desktop, por SQL: não há endpoint) e uma
// atividade usada num título a receber (exclusão bloqueada, 409). Reexecutável: o que já existe (mesmo projeto e
// descrição) não é criado de novo.
const u = require('./util');

const TIPOS = ['Execução', 'Projeto e aprovação'];
const PROJETOS = ['Reforma da loja Centro', 'Ampliação do depósito Zona 7'];

// [projeto, tipo, descrição, datas estimadas (dias a partir de hoje), datas reais, esforço est./real, custo est./real, receita est.]
const ATIVIDADES = [
  [0, 1, 'Projeto arquitetônico e aprovação na prefeitura', [-60, -35], [-58, -30], ['40:00', '46:30'], [3800, 4150], 0],
  [0, 0, 'Demolição e retirada de entulho', [-30, -22], [-28, -20], ['16:00', '18:30'], [4500, 4820], 0],
  [0, 0, 'Instalações elétricas e de dados', [-15, -2], [-12, null], ['60:00', '41:15'], [12800, 9350], 0],
  [0, 0, 'Pintura interna e acabamento', [5, 18], [null, null], ['48:00', null], [7200, null], 0],
  [0, 0, 'Vitrines e iluminação', [20, 30], [null, null], ['24:00', null], [15600, null], 0, { descricao: 'Vitrines, balcões e iluminação de destaque', custo_estimado: 16900 }],
  [1, 0, 'Fundação e baldrame', [-90, -70], [-88, -66], ['120:00', '132:00'], [38000, 41250], 0],
  [1, 0, 'Estrutura metálica e cobertura', [-60, 10], [-55, null], ['200:00', '150:00'], [96000, 61200], 0],
  [1, 1, 'Laudo de vistoria e entrega', [15, 25], [null, null], ['12:00', null], [2400, null], 4800],
];

async function projetoId(descricao) {
  const T = u.T;
  const [p] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? ORDER BY ID_PROJETO LIMIT 1`, [descricao]);
  if (p) return p.c;
  return u.idDe(await u.api('POST', '/projeto', { descricao, status_id: await require('./projetos').statusProjeto(), ativo: 'S', data_inicio_estimado: u.dia(-95), data_fim_estimado: u.dia(40), data_inicio_real: u.dia(-90) }), 'id_projeto');
}

async function gerar(ctx) {
  const T = u.T;
  for (const descricao of TIPOS) {
    await u.sql(`INSERT IGNORE INTO ${T('publico', 'projeto_cadatividade')} (DESCRICAO, DATA_CADASTRO, DATA_ALTERACAO) VALUES (?, ?, ?)`, [descricao, u.dia(-120), u.dia(-120)]);
  }
  const tipos = [];
  for (const descricao of TIPOS) tipos.push((await u.sql(`SELECT ID_CADATIVIDADE c FROM ${T('publico', 'projeto_cadatividade')} WHERE DESCRICAO = ?`, [descricao]))[0].c);
  const projetos = [];
  for (const descricao of PROJETOS) projetos.push(await projetoId(descricao));

  const criadas = [];
  for (const [p, t, descricao, est, real, esforco, custo, receita, depois] of ATIVIDADES) {
    const finalDesc = (depois && depois.descricao) || descricao;
    const [existe] = await u.sql(`SELECT ID_ATIVIDADE c FROM ${T('publico', 'projeto_atividades')} WHERE LIG_ID_PROJETO = ? AND DESCRICAO IN (?, ?)`, [projetos[p], descricao, finalDesc]);
    if (existe) { criadas.push(existe.c); continue; }
    const corpo = {
      descricao, projeto_id: projetos[p], tipo_id: tipos[t],
      data_inicio_estimado: u.dia(est[0]), data_fim_estimado: u.dia(est[1]),
      data_inicio_real: real[0] === null ? '' : u.dia(real[0]), data_fim_real: real[1] === null ? '' : u.dia(real[1]),
      esforco_estimado: esforco[0] || '', esforco_real: esforco[1] || '',
      custo_estimado: custo[0], custo_real: custo[1] === null ? '' : custo[1],
      recebimento_estimado: receita || '',
      observacao: p === 1 && t === 0 ? 'Acompanhar com o engenheiro responsável.\nFotos do andamento na pasta da obra.' : '',
    };
    const id = u.idDe(await u.api('POST', '/projeto_atividade', corpo), 'id_atividade');
    criadas.push(id);
    // Uma alteração, para o histórico mostrar "Alterado"
    if (depois) await u.api('PUT', `/projeto_atividade/${id}`, { ...corpo, ...depois });
  }

  // "Fundação e baldrame" usada num título a receber da obra (a exclusão responde 409)
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET ID_PROJETO = ?, ID_ATIVIDADE = ?
    WHERE CODIGO = (SELECT m FROM (SELECT MIN(CODIGO) m FROM ${T('financeiro', 'ct_receb')} WHERE ID_ATIVIDADE IS NULL OR ID_ATIVIDADE = 0) x)`, [projetos[1], criadas[5]]);

  ctx.contagem['Atividades do projeto'] = criadas.length;
}

module.exports = { gerar };
