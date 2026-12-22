// Pedagogia > Atividade extra classe: depois de pedagogia_salas.js e dos clientes.
// Tipos (status com "Atividade extra classe") por SQL; atividades, matrículas e chamadas pela API (com auditoria):
//   - Oficina de planilhas: em andamento, duas aulas com chamada (uma corrigida, para o histórico) e aulas por vir;
//   - Palestra (capacidade 3): lotada, mostra a confirmação e o bloqueio sem a 463.08;
//   - Conversação em inglês: em Londrina, a iniciar, só com matrículas (uma inativa);
//   - Visita técnica: aulas encerradas e concluída; Clube de robótica: sem matrículas (pode ser excluída).
// Sozinho: node demo/dados/pedagogia_extra_classe.js
const u = require('./util');

const TIPOS = [['Oficina', 5287936], ['Palestra', 12874308], ['Curso livre', 3243501]];
// [descrição, tipo, responsável, capacidade, valor, aulas [[dias, início, fim, sala]], alunos, obs]
const ATIVIDADES = [
  ['Oficina de planilhas', 'Oficina', 4, 12, '150,00', [[-14, '14:00', '17:00', 'Sala 3 - aulas teóricas'], [-7, '14:00', '17:00', 'Sala 3 - aulas teóricas'],
    [7, '14:00', '17:00', 'Sala 3 - aulas teóricas'], [14, '14:00', '16:30', 'Sala 3 - aulas teóricas']], 6, 'Trazer o notebook com o programa de planilhas instalado.'],
  ['Palestra: primeiro emprego', 'Palestra', 2, 3, '0,00', [[10, '19:00', '21:00', 'Sala 3 - aulas teóricas']], 3, 'Aberta à comunidade.'],
  ['Conversação em inglês', 'Curso livre', 9, 10, '89,90', [[15, '09:00', '11:00', 'Auditório'], [22, '09:00', '11:00', 'Auditório'], [29, '09:00', '11:00', 'Auditório']], 4, ''],
  ['Visita técnica à gráfica', 'Oficina', 5, 0, '35,00', [[-30, '13:00', '17:30', 'Sala 3 - aulas teóricas']], 5, 'Saída da recepção às 13h.'],
  ['Clube de robótica', 'Curso livre', 7, 15, '1.250,00', [[20, '14:00', '16:00', 'Sala 3 - aulas teóricas'], [27, '14:00', '16:00', 'Sala 3 - aulas teóricas']], 0, ''],
];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('pedagogico', 'extra_classe'))) return 0;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('pedagogico', 'extra_classe')}`);
  if (ja.qtd > 0) return 0;
  if (!ctx) await u.prepararApi();

  const tipos = {};
  for (const [descricao, cor] of TIPOS) {
    const [achado] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_status')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]);
    if (achado) await u.sql(`UPDATE ${T('publico', 'cad_status')} SET MOSTRAR_EXTRA_CLASSE = 'True', SITUACAO = 'True' WHERE CODIGO = ?`, [achado.CODIGO]);
    tipos[descricao] = achado ? achado.CODIGO
      : (await u.sql(`INSERT INTO ${T('publico', 'cad_status')} SET DESCRICAO = ?, COR = ?, SITUACAO = 'True', DATA_CADASTRO = CURDATE(), MOSTRAR_EXTRA_CLASSE = 'True'`, [descricao, cor])).insertId;
  }
  const salas = Object.fromEntries((await u.sql(`SELECT ID_SALA id, DESCRICAO nome FROM ${T('pedagogico', 'sala')}`)).map((s) => [s.nome, s.id]));
  // Pessoas físicas fictícias, uma por nome
  const pessoas = await u.sql(`SELECT MIN(CODIGO) id, NOME FROM ${T('publico', 'cad_clie')} WHERE LENGTH(REPLACE(REPLACE(IFNULL(CPF, ''), '.', ''), '-', '')) = 11
    AND NOME NOT LIKE '%Demonstra%' AND NOME NOT LIKE '%Exemplo%' AND NOME NOT LIKE '%Fict%' GROUP BY NOME ORDER BY id LIMIT 12`);

  const criadas = {};
  let feitas = 0;
  for (const [descricao, tipo, responsavel, capacidade, valor, aulas, alunos, obs] of ATIVIDADES) {
    const r = await u.api('POST', '/extra_classe', {
      descricao, tipo: tipos[tipo], responsavel, capacidade, valor, permite_aluno: 'S', ativo: 'S', concluido: 'N', obs, confirmar: true,
      aulas: aulas.map(([dias, inicio, fim, sala]) => ({ data: u.dia(dias), inicio, fim, sala: salas[sala] })),
    }, { tolerar: true });
    if (!r) continue;
    const id = u.idDe(r);
    feitas += 1;
    criadas[descricao] = { id, matriculas: [] };
    for (let i = 0; i < alunos && pessoas.length; i += 1) {
      const pessoa = pessoas[(i + feitas * 2) % pessoas.length];
      const m = await u.api('POST', '/extra_classe_matricula', { atividade: id, pessoa: pessoa.id, ativo: 'S', obs: i === 0 ? 'Pediu material impresso.' : '' }, { tolerar: true });
      if (m) criadas[descricao].matriculas.push(u.idDe(m));
    }
  }

  const chamada = (nome, dias, faltas) => criadas[nome] && u.api('PUT', `/extra_classe/${criadas[nome].id}/chamada`, {
    data: u.dia(dias), presencas: criadas[nome].matriculas.map((matricula, i) => ({ matricula, presente: faltas.includes(i) ? 'N' : 'S' })),
  }, { tolerar: true });
  await chamada('Oficina de planilhas', -14, [1, 4]);
  await chamada('Oficina de planilhas', -14, [4]); // corrigida: o segundo aluno chegou atrasado
  await chamada('Oficina de planilhas', -7, [2, 4]);
  await chamada('Visita técnica à gráfica', -30, [3]);

  const visita = criadas['Visita técnica à gráfica'];
  if (visita) {
    const atual = await u.api('GET', `/extra_classe/${visita.id}`, undefined, { tolerar: true });
    if (atual) await u.api('PUT', `/extra_classe/${visita.id}`, { ...atual, concluido: 'S', confirmar: true }, { tolerar: true });
  }
  const ingles = criadas['Conversação em inglês'];
  if (ingles && ingles.matriculas.length) {
    const id = ingles.matriculas[ingles.matriculas.length - 1];
    const atual = await u.api('GET', `/extra_classe_matricula/${id}`, undefined, { tolerar: true });
    if (atual) await u.api('PUT', `/extra_classe_matricula/${id}`, { ...atual, ativo: 'N', obs: 'Desistiu: mudou de cidade.' }, { tolerar: true });
  }
  if (ctx && ctx.contagem) ctx.contagem['Pedagogia: atividades extra classe'] = feitas;
  return feitas;
}
module.exports = { gerar };

if (require.main === module) {
  (async () => {
    const qtd = await gerar();
    console.log(`Pedagogia: ${qtd} atividades extra classe`);
    if (u.falhas.length) console.log(u.falhas.join('\n'));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
