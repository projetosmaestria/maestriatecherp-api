// Projetos > Horas > Carga de trabalho (gestão de projetos, etapa 5, decisões 10 a 12): um segundo projeto com
// tarefas para o Rafael e a Juliana, para a grade ter os casos que a tela mostra:
//  - Rafael acima da capacidade nesta semana e na próxima (projeto executivo + cabeamento das lojas do Norte do
//    Paraná), com o treinamento de NR-10 (ausência) no meio, e a pintura espalhada pelas semanas seguintes;
//  - Juliana (meio período) com uma tarefa atrasada (cai em hoje) e as horas alocadas como auxiliar na demolição;
//  - parte das horas do projeto executivo já apontada pelo Rafael (a carga é o que falta).
// O projeto escolhido não tem a Carla (que consulta com a 1047.01 sem a 1045.07): para ela, as horas dele entram
// como "Outros projetos", sem o nome das tarefas. Tarefas criadas pela API como o supervisor (não participam).
// Reexecutável: não recria as tarefas que já existem. Avulso: node demo/dados/projeto_carga.js
const u = require('./util');
const { como } = require('./projeto_horas');

const PROJETO = 'Estudo de viabilidade em Ponta Grossa';
const [RAFAEL, JULIANA] = [3, 4];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('publico', 'colaborador_jornada')) || !(await u.existeTabela('publico', 'projeto_apontamento'))) {
    ctx.avisos.push('Carga de trabalho: rode api/scripts_banco/script_projetos_horas.sql e script_projetos_gantt.sql na base demo.');
    return 0;
  }
  const [projeto] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [PROJETO]);
  if (!projeto) { ctx.avisos.push(`Carga de trabalho: projeto "${PROJETO}" não encontrado (rode antes ./projetos).`); return 0; }
  const p = projeto.c;

  const existentes = new Map((await u.sql(`SELECT ID id, TITULO t FROM ${T('publico', 'projeto_tarefa')} WHERE PROJETO_ID = ?`, [p])).map((l) => [l.t, l.id]));
  let criadas = 0;
  const tarefa = async (titulo, corpo, situacao) => {
    if (existentes.has(titulo)) return existentes.get(titulo);
    const id = u.idDe(await u.api('POST', '/projeto_tarefa', { titulo, projeto_id: p, ...corpo }), 'id');
    for (const s of situacao || []) {
      const atual = await u.api('GET', `/projeto_tarefa/${id}`);
      await u.api('PUT', `/projeto_tarefa/${id}/situacao`, { situacao: s, versao: atual.versao });
    }
    existentes.set(titulo, id);
    criadas++;
    return id;
  };

  const executivo = await tarefa('Projeto executivo da nova loja', {
    responsavel_id: RAFAEL, prioridade: 3, inicio_previsto: u.dia(-2), fim_previsto: u.dia(4), horas_previstas: 40,
    descricao: 'Plantas, cortes e memorial descritivo para a prefeitura.',
  }, ['E']);
  await tarefa('Orçamento das esquadrias', {
    responsavel_id: JULIANA, prioridade: 2, inicio_previsto: u.dia(-6), fim_previsto: u.dia(-1), horas_previstas: 6,
    descricao: 'Três orçamentos de vidraçarias da região.',
  }, ['E']);
  await tarefa('Demolição das divisórias', {
    responsavel_id: RAFAEL, inicio_previsto: u.dia(7), fim_previsto: u.dia(11), horas_previstas: 30,
    auxiliares: [{ colaborador_id: JULIANA, horas_alocadas: 8 }],
  });
  await tarefa('Pintura e acabamento', {
    responsavel_id: RAFAEL, inicio_previsto: u.dia(14), fim_previsto: u.dia(35), horas_previstas: 60,
  });

  // Horas já apontadas no projeto executivo (a carga mostra só o que falta)
  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'projeto_apontamento')} WHERE TAREFA_ID = ?`, [executivo]);
  if (!Number(qtd)) {
    await como(RAFAEL, 'POST', '/projeto_apontamento', { tarefa_id: executivo, data: u.dia(-2), duracao: '6', descricao: 'Levantamento das medidas da loja' });
    await como(RAFAEL, 'POST', '/projeto_apontamento', { tarefa_id: executivo, data: u.dia(-1), duracao: '4', descricao: 'Plantas baixas' });
  }

  ctx.contagem['Tarefas da carga de trabalho'] = criadas;
  return criadas;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Carga de trabalho: ${ctx.contagem['Tarefas da carga de trabalho'] || 0} tarefa(s) criada(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
