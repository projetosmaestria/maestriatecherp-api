// Pedagogia > Salas de Aula: depois de pedagogia_cursos.js (que grava as turmas da escola fictícia).
// Pela API (com auditoria): salas em duas empresas, uma inativa, e a alteração das observações de um laboratório para o
// histórico. Por SQL: horários das duas turmas nos laboratórios (ocupação da semana na prévia e exclusão bloqueada).
// Sozinho: node demo/dados/pedagogia_salas.js
const u = require('./util');

// [empresa, nome, ativa, observações]
const SALAS = [
  [1, 'Laboratório de informática 1', 'S', '20 computadores, projetor e quadro branco.'],
  [1, 'Laboratório de informática 2', 'S', '16 computadores.'],
  [1, 'Sala 3 - aulas teóricas', 'S', ''],
  [1, 'Sala 5 (em reforma)', 'N', 'Desativada durante a reforma do segundo andar.'],
  [2, 'Laboratório Londrina', 'S', '12 computadores e impressora.'],
  [2, 'Auditório', 'S', 'Palestras e aulas inaugurais, até 60 pessoas.'],
];

// [turma (início do nome), sala, dia, início, fim, professor]
const HORARIOS = [
  ['Informática completa - manhã', 'Laboratório de informática 1', 'SEGUNDA-FEIRA', '08:00', '11:00', 2],
  ['Informática completa - manhã', 'Laboratório de informática 1', 'QUARTA-FEIRA', '08:00', '11:00', 2],
  ['Informática completa - manhã', 'Laboratório de informática 1', 'SEXTA-FEIRA', '08:00', '11:00', 3],
  ['Informática completa - sábado', 'Laboratório de informática 2', 'SABADO', '08:00', '12:00', 4],
  ['Informática completa - sábado', 'Laboratório de informática 1', 'SABADO', '13:00', '17:00', 4],
];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('pedagogico', 'sala'))) return 0;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('pedagogico', 'sala')}`);
  if (ja.qtd > 0) {
    const aviso = 'Pedagogia (salas): já existem no banco demo; apague as salas e os horários das turmas e gere de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  if (!ctx) await u.prepararApi();

  const ids = {};
  for (const [empresa, descricao, ativo, obs] of SALAS) {
    const r = await u.api('POST', '/sala', { empresa, descricao, ativo, obs });
    ids[descricao] = Number(r.codigo);
  }

  for (const [turma, sala, dia, inicio, fim, professor] of HORARIOS) {
    const [t] = await u.sql(`SELECT ID_TURMA id FROM ${T('pedagogico', 'turma')} WHERE DESCRICAO LIKE ? ORDER BY ID_TURMA LIMIT 1`, [`${turma}%`]);
    if (!t || !ids[sala]) continue;
    await u.sql(`INSERT INTO ${T('pedagogico', 'turma_horario')} SET LIG_ID_TURMA = ?, LIG_ID_SUBPACOTE = 0, LIG_ID_SALA = ?, LIG_ID_PROFESSOR = ?,
      DIA_SEMANA = ?, HORA_INICIAL = ?, HORA_FINAL = ?, DATA_CADASTRO = ?`, [t.id, ids[sala], professor, dia, `${inicio}:00`, `${fim}:00`, u.dia(-40)]);
  }

  // Alteração para o histórico: o laboratório 2 ganhou computadores
  const lab2 = ids['Laboratório de informática 2'];
  if (lab2) await u.api('PUT', `/sala/${lab2}`, { empresa: 1, descricao: 'Laboratório de informática 2', ativo: 'S', obs: '18 computadores e projetor.' });

  if (ctx && ctx.contagem) ctx.contagem['Pedagogia: salas pela API'] = SALAS.length;
  return SALAS.length;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    const qtd = await gerar();
    console.log(`Pedagogia: ${qtd} salas`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
