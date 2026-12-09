// Gestão de projetos, etapa 6 (saúde dos projetos e portfólio): os casos de saúde que faltavam no demo.
//  - "Mudança do escritório de Cascavel": concluído (fim real há 32 dias) — saúde Concluído;
//  - "Feira regional de Londrina": fim estimado daqui a 40 dias, com o marco "Entrega do estande" vencido há 3 dias
//    (Atrasado pelo marco, mesmo com o fim no prazo) e a tarefa "Montagem do estande" com mais horas apontadas que as
//    previstas (6h × 4h, sinal de Atenção listado nos motivos). Carla é a responsável (vê os nomes).
// Os demais casos já vêm dos outros dados: Atrasado pelo fim (lojas do Norte do Paraná, sede em Curitiba), pelo físico
// (obras com atividades), Atenção por tarefa vencida (Ponta Grossa) e por físico/custo (Paranavaí, Sarandi), No prazo
// (Cianorte, Maringá) e Sem cronograma (projetos jurídicos sem datas).
// Reexecutável: o que já existe não é criado de novo. Avulso: node demo/dados/projeto_saude.js
const u = require('./util');
const { statusProjeto } = require('./projetos');

const CASCAVEL = 'Mudança do escritório de Cascavel';
const LONDRINA = 'Feira regional de Londrina';
const CARLA = 2;

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('publico', 'projeto_linha_base')) || !(await u.existeTabela('publico', 'projeto_apontamento'))) {
    ctx.avisos.push('Saúde dos projetos: rode api/scripts_banco/script_projetos_horas.sql e script_projetos_gantt.sql na base demo.');
    return 0;
  }
  const existe = async (descricao) => (await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]))[0];
  let criados = 0;

  if (!(await existe(CASCAVEL))) {
    await u.api('POST', '/projeto', {
      descricao: CASCAVEL, status_id: await statusProjeto('Concluído'), ativo: 'S', responsavel_id: CARLA,
      data_inicio_estimado: u.dia(-120), data_fim_estimado: u.dia(-30), data_inicio_real: u.dia(-118), data_fim_real: u.dia(-32),
      custo_estimado: 15000, observacao: 'Escritório novo entregue dois dias antes do previsto.',
    });
    criados += 1;
  }

  let londrina = await existe(LONDRINA);
  if (!londrina) {
    const id = u.idDe(await u.api('POST', '/projeto', {
      descricao: LONDRINA, status_id: await statusProjeto('Em execução'), ativo: 'S', responsavel_id: CARLA,
      data_inicio_estimado: u.dia(-20), data_fim_estimado: u.dia(40), data_inicio_real: u.dia(-18), custo_estimado: 9000,
    }), 'id_projeto');
    londrina = { c: id };
    criados += 1;
  }
  const p = londrina.c;
  const existentes = new Map((await u.sql(`SELECT ID id, TITULO t FROM ${T('publico', 'projeto_tarefa')} WHERE PROJETO_ID = ?`, [p])).map((l) => [l.t, l.id]));
  const tarefa = async (titulo, corpo) => {
    if (existentes.has(titulo)) return existentes.get(titulo);
    const id = u.idDe(await u.api('POST', '/projeto_tarefa', { titulo, projeto_id: p, responsavel_id: CARLA, ...corpo }), 'id');
    existentes.set(titulo, id);
    return id;
  };
  await tarefa('Entrega do estande', { tipo: 'M', fim_previsto: u.dia(-3) });
  const montagem = await tarefa('Montagem do estande', { inicio_previsto: u.dia(-10), fim_previsto: u.dia(5), horas_previstas: 4, situacao: 'E' });
  await tarefa('Divulgação nas redes sociais', { inicio_previsto: u.dia(-5), fim_previsto: u.dia(30), horas_previstas: 10 });
  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'projeto_apontamento')} WHERE TAREFA_ID = ?`, [montagem]);
  if (!Number(qtd)) {
    await u.api('POST', '/projeto_apontamento', { tarefa_id: montagem, colaborador_id: CARLA, data: u.dia(-2), duracao: '3', descricao: 'Montagem da estrutura' });
    await u.api('POST', '/projeto_apontamento', { tarefa_id: montagem, colaborador_id: CARLA, data: u.dia(-1), duracao: '3', descricao: 'Iluminação e acabamento' });
  }

  ctx.contagem['Projetos da saúde (etapa 6)'] = criados;
  return criados;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Saúde dos projetos: ${ctx.contagem['Projetos da saúde (etapa 6)'] || 0} projeto(s) criado(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
