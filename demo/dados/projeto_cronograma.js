// Projetos > Cronograma e Horas > Capacidade da equipe (gestão de projetos, etapa 4), no projeto "Implantação das lojas
// do Norte do Paraná" (tarefas de ./projeto_tarefas), gravados pela API como a Carla, para o histórico ser real:
//  - jornadas: Carla seg a sex 8h; Rafael seg a qui 8h, sex 6h30 e sáb 4h (feriados da empresa 2, Londrina);
//    Juliana meio período (seg a sex 4h) — a carga dela passa da capacidade nos dias do treinamento;
//  - ausências: treinamento do Rafael (2 dias), atestado de meio período da Juliana e folga da Carla;
//  - linha de base 1 ("Aprovada com o cliente") e, depois dela, a Iluminação das vitrines adiada 3 dias pelo
//    cronograma (desvio +3 na tarefa e na tarefa-mãe).
// Permissões: Carla (2) com a 1023.07 (linha de base); a 1047 vem de ./projeto_horas.
// Reexecutável: com a linha de base já gravada no projeto, não grava de novo. Avulso: node demo/dados/projeto_cronograma.js
const u = require('./util');
const { como } = require('./projeto_horas');

const PROJETO = 'Implantação das lojas do Norte do Paraná';
const [CARLA, RAFAEL, JULIANA, MARCOS] = [2, 3, 4, 5];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('publico', 'projeto_linha_base')) || !(await u.existeTabela('publico', 'colaborador_jornada'))) {
    ctx.avisos.push('Cronograma: rode api/scripts_banco/script_projetos_gantt.sql na base demo.');
    return 0;
  }
  const [projeto] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [PROJETO]);
  if (!projeto) { ctx.avisos.push(`Cronograma: projeto "${PROJETO}" não encontrado (rode antes ./projetos e ./projeto_tarefas).`); return 0; }
  const p = projeto.c;

  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR IN (?, ?, ?, ?) AND OPCOES = '1023.07'`, [CARLA, RAFAEL, JULIANA, MARCOS]);
  await u.inserir('principal', 'permissoes', [{ VENDEDOR: CARLA, OPCOES: '1023.07' }]);

  // Jornadas e ausências (só quem ainda não tem jornada)
  const jornadas = [
    { colaborador_id: CARLA, dias: { seg: 8, ter: 8, qua: 8, qui: 8, sex: 8 }, observacao: 'Gerente do projeto' },
    { colaborador_id: RAFAEL, dias: { seg: 8, ter: 8, qua: 8, qui: 8, sex: '6:30', sab: 4 }, empresa_feriados: 2, observacao: 'Sexta até as 15h30; sábado de manhã nas obras' },
    { colaborador_id: JULIANA, dias: { seg: 4, ter: 4, qua: 4, qui: 4, sex: 4 }, observacao: 'Meio período (tarde)' },
  ];
  const ausencias = {
    [RAFAEL]: [{ inicio: u.dia(8), fim: u.dia(9), tipo: 'T', dia_inteiro: 1, motivo: 'Curso de NR-10' }],
    [JULIANA]: [{ inicio: u.dia(2), fim: u.dia(2), tipo: 'A', dia_inteiro: 0, horas_dia: 2, motivo: 'Consulta médica' }],
    [CARLA]: [{ inicio: u.dia(16), fim: u.dia(16), tipo: 'F', dia_inteiro: 1, motivo: 'Folga do banco de horas' }],
  };
  for (const j of jornadas) {
    const [existe] = await u.sql(`SELECT ID FROM ${T('publico', 'colaborador_jornada')} WHERE COLABORADOR_ID = ?`, [j.colaborador_id]);
    if (existe) continue;
    if (!(await como(CARLA, 'POST', '/colaborador_jornada', j))) continue;
    for (const a of ausencias[j.colaborador_id] || []) await como(CARLA, 'POST', '/colaborador_jornada/ausencia', { colaborador_id: j.colaborador_id, ...a });
  }

  // Linha de base e um adiamento depois dela
  const [base] = await u.sql(`SELECT ID FROM ${T('publico', 'projeto_linha_base')} WHERE PROJETO_ID = ? LIMIT 1`, [p]);
  if (!base && (await como(CARLA, 'POST', `/projeto_cronograma/${p}/linha_base`, { descricao: 'Aprovada com o cliente' }))) {
    const [t] = await u.sql(`SELECT ID id, DATE_FORMAT(INICIO_PREVISTO, '%Y-%m-%d') ini, DATE_FORMAT(FIM_PREVISTO, '%Y-%m-%d') fim, VERSAO v
      FROM ${T('publico', 'projeto_tarefa')} WHERE PROJETO_ID = ? AND TITULO = 'Iluminação das vitrines'`, [p]);
    const mais3 = (d) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + 3); return x.toLocaleDateString('sv-SE'); };
    if (t && t.ini && t.fim) await como(CARLA, 'POST', `/projeto_cronograma/${p}/aplicar`, { tarefa_id: t.id, inicio: mais3(t.ini), fim: mais3(t.fim), versao: t.v });
  }

  const [{ total }] = await u.sql(`SELECT COUNT(*) total FROM ${T('publico', 'colaborador_jornada')}`);
  ctx.contagem['Jornadas da equipe'] = Number(total);
  return Number(total);
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Cronograma: ${ctx.contagem['Jornadas da equipe'] || 0} jornada(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
