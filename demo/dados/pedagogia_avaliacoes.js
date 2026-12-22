// Pedagogia > Avaliações: depois de pedagogia_pautas.js.
// Por SQL: tipos de avaliação (status marcados como "Pedagógico: tipo de avaliação": Prova, Trabalho, Participação).
// Pela API (com auditoria): avaliações das turmas da manhã e do sábado em Windows e arquivos, Editor de textos e
// Planilhas, com notas variadas (abaixo e acima da média), um aluno sem nota (pendente), uma avaliação com o peso
// alterado depois e a disciplina Windows e arquivos da manhã com os pesos completos (10 de 10) e encerrada (SQL).
// Sozinho: node demo/dados/pedagogia_avaliacoes.js
const u = require('./util');

const TIPOS = ['Prova', 'Trabalho', 'Participação'];

// [turma, disciplina, tipo, peso, dias atrás, notas base, deixar o último aluno sem nota]
const AVALIACOES = [
  ['Informática completa - manhã', 'Windows e arquivos', 'Prova', 5, 8, [8.5, 7, 9.5, 5.5, 6, 4], false],
  ['Informática completa - manhã', 'Windows e arquivos', 'Trabalho', 3, 6, [9, 8, 10, 6.5, 7, 5], false],
  ['Informática completa - manhã', 'Windows e arquivos', 'Participação', 2, 4, [10, 9, 10, 7, 8, 3], false],
  ['Informática completa - manhã', 'Editor de textos', 'Prova', 6, 3, [7.5, 6, 9, 4.5, 8, 5], true],
  ['Informática completa - manhã', 'Planilhas', 'Trabalho', 4, 1, [8, 7.5, 9, 6, 5.5, 6], false],
  ['Informática completa - sábado', 'Windows e arquivos', 'Prova', 4, 7, [9, 6.5, 7, 8, 5], false],
  ['Informática completa - sábado', 'Windows e arquivos', 'Trabalho', 3, 5, [8, 7, 9.5, 6, 4.5], true],
  ['Informática completa - sábado', 'Editor de textos', 'Participação', 2, 2, [10, 8, 9, 7, 6], false],
];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('pedagogico', 'avaliacoes'))) return 0;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('pedagogico', 'avaliacoes')}`);
  if (ja.qtd > 0) {
    const aviso = 'Pedagogia (avaliações): já existem avaliações no banco demo; apague avaliacoes/avaliacoes_notas e gere de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  if (!ctx) await u.prepararApi();

  const tipos = {};
  for (const descricao of TIPOS) {
    const [achado] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_status')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]);
    if (achado) {
      tipos[descricao] = achado.CODIGO;
      await u.sql(`UPDATE ${T('publico', 'cad_status')} SET MOSTRAR_AVALIACAO = 'True', SITUACAO = 'True' WHERE CODIGO = ?`, [achado.CODIGO]);
    } else {
      tipos[descricao] = (await u.sql(`INSERT INTO ${T('publico', 'cad_status')} SET DESCRICAO = ?, COR = 10053222, SITUACAO = 'True', DATA_CADASTRO = CURDATE(),
        MOSTRAR_AVALIACAO = 'True'`, [descricao])).insertId;
    }
  }

  const turmas = {};
  const disciplinas = {};
  let criadas = 0;
  const codigos = [];
  for (const [nomeTurma, nomeDisciplina, tipo, peso, dias, base, semNota] of AVALIACOES) {
    if (!turmas[nomeTurma]) {
      const [t] = await u.sql(`SELECT ID_TURMA id FROM ${T('pedagogico', 'turma')} WHERE DESCRICAO = ? LIMIT 1`, [nomeTurma]);
      turmas[nomeTurma] = t ? t.id : 0;
    }
    if (!disciplinas[nomeDisciplina]) {
      const [d] = await u.sql(`SELECT ID_DISCIPLINA id FROM ${T('pedagogico', 'disciplina')} WHERE DESCRICAO = ? LIMIT 1`, [nomeDisciplina]);
      disciplinas[nomeDisciplina] = d ? d.id : 0;
    }
    const turma = turmas[nomeTurma];
    const disciplina = disciplinas[nomeDisciplina];
    if (!turma || !disciplina) continue;
    const l = await u.api('GET', `/avaliacao/alunos?turma=${turma}&disciplina=${disciplina}`, undefined, { tolerar: true });
    if (!l || !l.alunos || !l.alunos.length) continue;
    const notas = l.alunos.map((a, i) => ({ contrato: a.contrato, nota: base[i % base.length] }));
    if (semNota) notas.pop();
    const r = await u.api('POST', '/avaliacao', {
      turma, disciplina, tipo: tipos[tipo], peso, data: u.dia(-dias), obs: tipo === 'Trabalho' ? 'Entrega em dupla, no laboratório.' : '', notas,
    }, { tolerar: true });
    if (!r) continue;
    criadas += 1;
    codigos.push(u.idDe(r));
  }

  // Alteração (para o histórico): o trabalho do sábado ganhou meio ponto de peso e uma nota revisada
  const trabalhoSabado = codigos[6];
  if (trabalhoSabado) {
    const atual = await u.api('GET', `/avaliacao/${trabalhoSabado}`, undefined, { tolerar: true });
    if (atual && atual.alunos) {
      const notas = atual.alunos.filter((a) => a.nota !== null && a.nota !== undefined && a.nota !== '')
        .map((a, i) => ({ contrato: a.contrato, nota: i === 1 ? 7.5 : a.nota }));
      await u.api('PUT', `/avaliacao/${trabalhoSabado}`, { peso: 3.5, data: atual.data, obs: 'Entrega em dupla; nota revisada após a apresentação.', notas }, { tolerar: true });
    }
  }

  // Windows e arquivos da manhã encerrada (como o "Encerrar disciplina" do desktop): situação final no relatório
  const manha = turmas['Informática completa - manhã'];
  const windows = disciplinas['Windows e arquivos'];
  if (manha && windows) {
    await u.sql(`UPDATE ${T('pedagogico', 'pauta')} SET SITUACAO_DISCIPLINA = 'True' WHERE LIG_ID_TURMA = ? AND LIG_ID_DISCIPLINA = ?`, [manha, windows]);
  }

  if (ctx && ctx.contagem) ctx.contagem['Pedagogia: avaliações lançadas'] = criadas;
  return criadas;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    const qtd = await gerar();
    console.log(`Pedagogia: ${qtd} avaliações lançadas`);
    if (u.falhas.length) console.log(u.falhas.join('\n'));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
