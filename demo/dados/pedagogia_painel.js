// Pedagogia > Dashboard: depois de pedagogia_turmas.js e pedagogia_pautas.js.
//   - duas pré-pautas manuais em dias passados, sem a chamada lançada (chamadas atrasadas), pela API;
//   - uma pré-pauta manual para hoje (Aulas de hoje), pela API;
//   - o link de BI do usuário de demonstração (cadastro de vendedores do desktop, sem tela no SAX Web), por SQL.
// Sozinho: node demo/dados/pedagogia_painel.js
const u = require('./util');

const URL_BI = 'https://bi.exemplo.com.br/painel-pedagogico';
const TURMA = 'Informática completa - manhã';
// [dias a partir de hoje, hora, duração]: horário da tarde, fora do horário da turma
const AULAS = [[-5, '14:00', '02:00'], [-1, '14:00', '02:00'], [0, '19:00', '02:00']];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('pedagogico', 'pauta'))) return 0;
  await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET URL_BI_MENU_PEDAGOGICO = ? WHERE CODIGO = 1`, [URL_BI]);
  const [turma] = await u.sql(`SELECT ID_TURMA id FROM ${T('pedagogico', 'turma')} WHERE DESCRICAO = ? LIMIT 1`, [TURMA]);
  if (!turma) return 0;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('pedagogico', 'pauta')} WHERE LIG_ID_TURMA = ? AND SITUACAO_PAUTA <> 'True' AND AULA_DATA < CURDATE()`, [turma.id]);
  if (ja.qtd > 0) return 0;
  if (!ctx) await u.prepararApi();
  const [aula] = await u.sql(`SELECT LIG_ID_DISCIPLINA disciplina, LIG_ID_PROFESSOR professor FROM ${T('pedagogico', 'pauta')} WHERE LIG_ID_TURMA = ? ORDER BY AULA_DATA DESC LIMIT 1`, [turma.id]);
  let feitas = 0;
  for (const [dias, hora, tempo] of AULAS) {
    const r = await u.api('POST', `/turma/${turma.id}/pre_pauta`, { data: u.dia(dias), hora, tempo, disciplina: aula.disciplina, professor: aula.professor }, { tolerar: true });
    if (r) feitas += 1;
  }
  if (ctx && ctx.contagem) ctx.contagem['Pedagogia: aulas sem chamada para o dashboard'] = feitas;
  return feitas;
}
module.exports = { gerar };

if (require.main === module) {
  (async () => {
    const qtd = await gerar();
    console.log(`Pedagogia: ${qtd} aulas para o dashboard`);
    if (u.falhas.length) console.log(u.falhas.join('\n'));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
