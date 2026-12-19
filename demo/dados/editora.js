// Editora > Cadastro: tipos de periódico, periodicidades e periódicos (com planos de assinatura), para os prints da
// wiki. Tudo fictício. Tipos, periodicidades e periódicos vão pela API demo (o histórico de alterações fica real, com
// uma alteração em cada cadastro); as mídias e as edições não têm tela no SAX Web e vão direto por SQL.
// Casos para as mensagens: periodicidade "Quinzenal" e tipo "Boletim" sem uso (excluem), "Mensal" e "Revista" em uso
// (exclusão recusada), periódico com edições (exclusão recusada, o caminho é inativar), um inativo e um como serviço.
// Sozinho: node demo/dados/editora.js [--limpar]   (com a API demo no ar)
const u = require('./util');

const MIDIAS = ['Impresso', 'Digital (PDF)', 'Impresso + digital', 'Áudio (podcast)'];
const PERIODICIDADES = [['Semanal', 7], ['Quinzenal', 15], ['Mensal', 30], ['Bimestral', 60], ['Trimestral', 90], ['Semestral', 180], ['Anual', 365]];
const TIPOS = [
  ['Revista', u.dia(-900), 'Publicações com reportagens e ensaios fotográficos.'],
  ['Jornal', u.dia(-1200), 'Notícias do setor com circulação regional.'],
  ['Boletim', u.dia(-200), ''],
  ['Anuário', u.dia(-700), 'Edição única por ano com o guia de fornecedores.'],
];

async function limpar() {
  const P = (t) => u.T('principal', t);
  for (const t of ['editora_planoperiodico', 'editora_precosperiodico', 'editora_midiasperiodico', 'editora_midiasedicao', 'editora_edicao', 'editora_periodico', 'editora_midias', 'editora_periodicidade', 'editora_tipoperiodico']) {
    await u.sql(`DELETE FROM ${P(t)}`).catch(() => {});
  }
  await u.sql(`DELETE FROM ${u.T('xlog', 'log_alteracao')} WHERE TABELA IN ('editora_tipoperiodico', 'editora_periodicidade', 'editora_periodico')`).catch(() => {});
}

async function gerar(ctx) {
  const P = (t) => u.T('principal', t);
  const [existentes] = await u.sql(`SELECT COUNT(*) qtd FROM ${P('editora_periodico')}`);
  if (existentes.qtd > 0) {
    const aviso = 'editora: já há periódicos no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const midias = {};
  // Mídias pela API (o histórico ganha a inclusão e uma alteração); "Áudio (podcast)" fica sem uso, para a exclusão liberada
  for (const m of MIDIAS) midias[m] = u.idDe(await u.api('POST', '/editora/midia', { nome: m === 'Digital (PDF)' ? 'Digital' : m }));
  await u.api('PUT', `/editora/midia/${midias['Digital (PDF)']}`, { nome: 'Digital (PDF)' });

  const per = {};
  for (const [nome, dias] of PERIODICIDADES) per[nome] = u.idDe(await u.api('POST', '/editora/periodicidade', { nome, periodo_dias: dias }));
  // Alteração para o histórico: a quinzenal passa de 15 para 14 dias
  await u.api('PUT', `/editora/periodicidade/${per.Quinzenal}`, { nome: 'Quinzenal', periodo_dias: 14 });

  const tipo = {};
  for (const [nome, data, obs] of TIPOS) tipo[nome] = u.idDe(await u.api('POST', '/editora/tipo_periodico', { nome, data_inicio: data, observacoes: obs }));
  await u.api('PUT', `/editora/tipo_periodico/${tipo.Jornal}`, { nome: 'Jornal', data_inicio: TIPOS[1][1], observacoes: 'Notícias do setor com circulação regional e edição digital.' });

  const [tabela] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'tab_precos')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
  const tab = tabela ? Number(tabela.CODIGO) : 1;
  const plano = (periodicidade, midia, edicoes, valor, promocao = 0, validade = '') => ({
    tabela_id: tab, periodicidade_id: per[periodicidade], midia_id: midias[midia] || 0, quantidade_edicoes: edicoes, valor, valor_promocao: promocao, validade,
  });
  const PERIODICOS = [
    { nome: 'Revista Casa & Obra', tipo_id: tipo.Revista, periodicidade_id: per.Mensal, editor_id: 2, dia_publicacao: 10, data_inicio: u.dia(-800),
      valor_exemplar: 24.9, permitir_assinaturas: 'S', planos: [plano('Semestral', 'Impresso', 6, 134.4), plano('Anual', 'Impresso + digital', 12, 249, 219, u.dia(60)), plano('Anual', 'Digital (PDF)', 12, 149)] },
    { nome: 'Jornal do Construtor', tipo_id: tipo.Jornal, periodicidade_id: per.Semanal, editor_id: 3, dia_publicacao: 1, data_inicio: u.dia(-1100),
      valor_exemplar: 6.5, permitir_assinaturas: 'S', planos: [plano('Trimestral', 'Impresso', 13, 78), plano('Anual', 'Impresso', 52, 289)] },
    { nome: 'Revista Jardim Vivo', tipo_id: tipo.Revista, periodicidade_id: per.Bimestral, editor_id: 4, dia_publicacao: 15, data_inicio: u.dia(-600),
      data_fim: u.dia(-30), valor_exemplar: 29.9, ativo: 'N', permitir_assinaturas: 'N' },
    { nome: 'Anuário de Fornecedores', tipo_id: tipo['Anuário'], periodicidade_id: per.Anual, editor_id: 2, dia_publicacao: 20, data_inicio: u.dia(-650),
      valor_exemplar: 89, permitir_assinaturas: 'N', definir_como_servico: 'S', servico_id: 1, valor_servico: 89 },
    { nome: 'Revista Arquitetura Hoje', tipo_id: tipo.Revista, periodicidade_id: per.Mensal, dia_publicacao: 5, data_inicio: u.dia(-90),
      valor_exemplar: 32, permitir_assinaturas: 'S', planos: [plano('Anual', 'Digital (PDF)', 12, 199, 179, u.dia(30))] },
  ];
  const ids = [];
  for (const p of PERIODICOS) ids.push(u.idDe(await u.api('POST', '/editora/periodico', { ativo: 'S', ...p })));
  // Alteração para o histórico: o valor do exemplar da Casa & Obra sobe e ganha o plano trimestral
  const casa = await u.api('GET', `/editora/periodico/${ids[0]}`);
  await u.api('PUT', `/editora/periodico/${ids[0]}`, {
    ...PERIODICOS[0], ativo: 'S', valor_exemplar: 27.9, planos: [...casa.planos.map((p) => ({ ...p })), plano('Trimestral', 'Impresso', 3, 74.7)],
  });

  // Edições das duas primeiras (sem tela no SAX Web): impedem a exclusão do periódico
  let edicao = 1;
  for (const [i, qtd] of [[0, 6], [1, 8]]) {
    for (let n = qtd; n >= 1; n--) {
      const dias = i === 0 ? -30 * n : -7 * n;
      await u.sql(`INSERT INTO ${P('editora_edicao')} SET id = ?, id_periodico = ?, nomeEdicao = ?, dataLancamento = ?, nroedicao = ?, volume = ?, tiragem = ?, status = 'FECHADA'`,
        [edicao++, ids[i], `${PERIODICOS[i].nome} nº ${100 + qtd - n + 1}`, u.dia(dias), 100 + qtd - n + 1, 1, i === 0 ? 5000 : 12000]);
      // Mídia da edição (vínculo do desktop): o jornal sai impresso
      if (i === 1) await u.sql(`INSERT INTO ${P('editora_midiasedicao')} SET id_Midias = ?, id_Edicao = ?`, [midias.Impresso, edicao - 1]);
    }
  }
  if (ctx && ctx.contagem) ctx.contagem['Editora (periódicos)'] = `${PERIODICOS.length} periódicos, ${TIPOS.length} tipos, ${PERIODICIDADES.length} periodicidades, ${MIDIAS.length} mídias, ${edicao - 1} edições`;
  return PERIODICOS.length;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`editora: ${qtd} periódicos gerados`);
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
