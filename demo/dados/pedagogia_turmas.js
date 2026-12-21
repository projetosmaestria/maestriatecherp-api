// Pedagogia > Turmas: depois de pedagogia_salas.js (horários das duas turmas da escola fictícia).
// Por SQL: status de turma e de aluno (Vendas > Status com "Mostrar em turma"), o status inicial do parâmetro da empresa 1,
// contratos de matrícula (cad_orca tipo 4 com o curso) de clientes fictícios pessoa física e as primeiras aulas da turma
// da manhã como lançadas (exclusão bloqueada e recálculo que mantém as lançadas).
// Pela API (com auditoria): pré-pautas das duas turmas, uma turma nova à noite (e a alteração da capacidade), alunos
// incluídos (um removido com justificativa), um dia sem aula justificado, troca de professor e uma turma criada a partir
// da de sábado.
// Sozinho: node demo/dados/pedagogia_turmas.js
const u = require('./util');

// [descrição, mostrar em turma, não exibir na consulta de turmas, mostrar em contrato, conta aluno na turma, cor]
const STATUS = [
  ['Turma em formação', 'True', 'False', 'False', 'False', 42495],
  ['Turma em andamento', 'True', 'False', 'False', 'False', 3381606],
  ['Turma concluída', 'True', 'False', 'False', 'False', 8421504],
  ['Turma cancelada', 'True', 'True', 'False', 'False', 255],
  ['Aluno matriculado', 'False', 'False', 'True', 'True', 3381606],
];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('pedagogico', 'turma'))) return 0;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('pedagogico', 'contrato_turma')}`);
  if (ja.qtd > 0) {
    const aviso = 'Pedagogia (turmas): já existem alunos em turmas no banco demo; apague contrato_turma e as pautas e gere de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  if (!ctx) await u.prepararApi();

  // Status (procurados pelo nome: o gerador dos parâmetros do Pedagógico pode já ter criado alguns)
  const st = {};
  for (const [descricao, turma, oculto, contrato, conta, cor] of STATUS) {
    const [achado] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_status')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]);
    if (achado) {
      st[descricao] = achado.CODIGO;
      await u.sql(`UPDATE ${T('publico', 'cad_status')} SET MOSTRAR_TURMA = ?, NAO_EXIBIR_TURMA_CONSULTA = ?, MOSTRAR_CONTRATO = ?, CONTAR_ALUNO_TURMA = ? WHERE CODIGO = ?`,
        [turma, oculto, contrato, conta, achado.CODIGO]);
    } else {
      st[descricao] = (await u.sql(`INSERT INTO ${T('publico', 'cad_status')} SET DESCRICAO = ?, COR = ?, SITUACAO = 'True', DATA_CADASTRO = CURDATE(),
        MOSTRAR_TURMA = ?, NAO_EXIBIR_TURMA_CONSULTA = ?, MOSTRAR_CONTRATO = ?, CONTAR_ALUNO_TURMA = ?`, [descricao, cor, turma, oculto, contrato, conta])).insertId;
    }
  }

  // Status inicial das turmas da empresa 1 (Parâmetros da empresa > Pedagógico)
  const [param] = await u.sql(`SELECT ID_PARAMETRO id FROM ${T('pedagogico', 'parametro')} WHERE LIG_ID_EMPRESA = 1 ORDER BY ID_PARAMETRO LIMIT 1`);
  if (param) await u.sql(`UPDATE ${T('pedagogico', 'parametro')} SET LIG_ID_STATUS_TURMA01 = ? WHERE ID_PARAMETRO = ?`, [st['Turma em formação'], param.id]);
  else await u.sql(`INSERT INTO ${T('pedagogico', 'parametro')} SET LIG_ID_EMPRESA = 1, LIG_ID_STATUS_TURMA01 = ?`, [st['Turma em formação']]);

  // As duas turmas da escola: em andamento, a da manhã começou há 8 dias e a de sábado há 13
  const turmas = {};
  for (const [nome, inicio] of [['Informática completa - manhã', -8], ['Informática completa - sábado', -13]]) {
    const [t] = await u.sql(`SELECT ID_TURMA id, LIG_ID_CURSO curso FROM ${T('pedagogico', 'turma')} WHERE DESCRICAO = ?`, [nome]);
    if (!t) continue;
    turmas[nome] = t;
    await u.sql(`UPDATE ${T('pedagogico', 'turma')} SET LIG_ID_STATUS = ?, DATA_INICIO = ? WHERE ID_TURMA = ?`, [st['Turma em andamento'], u.dia(inicio), t.id]);
  }
  const manha = turmas['Informática completa - manhã'];
  const sabado = turmas['Informática completa - sábado'];
  if (!manha || !sabado) return 0;

  // Contratos de matrícula (tipo 4, com o curso) de clientes pessoa física, a partir de um contrato existente
  const [modelo] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE TIPO = 4 ORDER BY CODIGO LIMIT 1`);
  const alunos = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')}
    WHERE LENGTH(REPLACE(REPLACE(REPLACE(IFNULL(CPF, ''), '.', ''), '-', ''), '/', '')) = 11 ORDER BY CODIGO LIMIT 12`);
  const contratos = [];
  if (modelo) {
    const TMP = T('principal', 'tmp_contrato_demo');
    await u.sql(`DROP TEMPORARY TABLE IF EXISTS ${TMP}`);
    await u.sql(`CREATE TEMPORARY TABLE ${TMP} AS SELECT * FROM ${T('principal', 'cad_orca')} WHERE CODIGO = ?`, [modelo.CODIGO]);
    for (const [i, a] of alunos.entries()) {
      await u.sql(`UPDATE ${TMP} SET CODIGO = NULL, CLIENTE = ?, LIG_ID_CURSO = ?, STATUS = ?, DATA_CADASTRO = ?`, [a.CODIGO, manha.curso, st['Aluno matriculado'], u.dia(-30 + i)]);
      contratos.push((await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SELECT * FROM ${TMP}`)).insertId);
    }
    await u.sql(`DROP TEMPORARY TABLE ${TMP}`);
  }

  // Pré-pautas das duas turmas; as aulas da manhã já passadas ficam lançadas
  await u.api('POST', `/turma/${manha.id}/recalcular`, {});
  await u.api('POST', `/turma/${sabado.id}/recalcular`, {});
  await u.sql(`UPDATE ${T('pedagogico', 'pauta')} SET SITUACAO_PAUTA = 'True' WHERE LIG_ID_TURMA = ? AND AULA_DATA < CURDATE()`, [manha.id]);

  // Alunos: 8 na manhã (um removido), 4 no sábado
  for (const c of contratos.slice(0, 8)) await u.api('POST', `/turma/${manha.id}/alunos`, { contrato: c });
  for (const c of contratos.slice(8, 12)) await u.api('POST', `/turma/${sabado.id}/alunos`, { contrato: c });
  if (contratos[7]) await u.api('DELETE', `/turma/${manha.id}/alunos/${contratos[7]}`, { justificativa: 'Mudou de cidade e pediu o cancelamento da matrícula.', data: u.dia(-2) });

  // Turma nova à noite pela API (status inicial do parâmetro) e a capacidade alterada depois (histórico)
  const salas = Object.fromEntries((await u.sql(`SELECT ID_SALA id, DESCRICAO nome FROM ${T('pedagogico', 'sala')}`)).map((s) => [s.nome, s.id]));
  const [base] = await u.sql(`SELECT LIG_ID_CURSO curso, LIG_ID_PACOTE pacote FROM ${T('pedagogico', 'turma')} WHERE ID_TURMA = ?`, [manha.id]);
  const corpoNoite = {
    descricao: 'Informática completa - noite', empresa: 1, curso: base.curso, pacote: base.pacote, capacidade: 12, permitir_matricula: 'S',
    data_inicio: u.dia(15), obs: 'Turma para quem trabalha durante o dia.',
    horarios: [
      { dia: 'TERCA-FEIRA', inicio: '19:00', fim: '22:00', sala: salas['Laboratório de informática 2'], professor: 3, subpacote: 0 },
      { dia: 'QUINTA-FEIRA', inicio: '19:00', fim: '22:00', sala: salas['Laboratório de informática 2'], professor: 3, subpacote: 0 },
    ],
  };
  const noite = await u.api('POST', '/turma', corpoNoite);
  await u.api('PUT', `/turma/${noite.codigo}`, { ...corpoNoite, status: noite.status, capacidade: 16 });

  // Um dia sem aula só da turma da manhã (próxima aula) e a troca de professor da sexta-feira a partir de hoje
  const [proxima] = await u.sql(`SELECT DATE_FORMAT(MIN(AULA_DATA), '%Y-%m-%d') d FROM ${T('pedagogico', 'pauta')} WHERE LIG_ID_TURMA = ? AND AULA_DATA >= CURDATE()`, [manha.id]);
  if (proxima && proxima.d) await u.api('POST', `/turma/${manha.id}/justificar`, { inicio: proxima.d, fim: proxima.d, descricao: 'Reunião pedagógica dos professores' });
  const [sexta] = await u.sql(`SELECT ID_CONTROLE id FROM ${T('pedagogico', 'turma_horario')} WHERE LIG_ID_TURMA = ? AND DIA_SEMANA = 'SEXTA-FEIRA'`, [manha.id]);
  if (sexta) await u.api('PUT', `/turma/${manha.id}/professor_sala`, { trocas: [{ horario: sexta.id, professor: 4, sala: salas['Laboratório de informática 1'] }], a_partir_de: u.dia(0) });

  // Turma criada a partir da de sábado, para o próximo semestre
  await u.api('POST', `/turma/${sabado.id}/copia`, { descricao: 'Informática completa - sábado (próximo semestre)', data_inicio: u.dia(120), levar_alunos: false });

  if (ctx && ctx.contagem) ctx.contagem['Pedagogia: turmas / contratos de alunos'] = `4/${contratos.length}`;
  return contratos.length;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    const qtd = await gerar();
    console.log(`Pedagogia: ${qtd} contratos de alunos nas turmas`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
