// Pedagogia > Pautas de chamada: depois de pedagogia_turmas.js.
// Por SQL: status de aluno com "Mostrar na pauta" e "Conta frequência", parâmetros do Pedagógico da empresa 1 (status
// por presença, sem presença, evasão com 3 faltas seguidas; status da turma em andamento e concluída), entrada dos
// alunos na turma no início dela, e as aulas da manhã marcadas como lançadas pelo gerador das turmas voltam a previstas
// (para serem lançadas de verdade, pela API, com a chamada).
// Pela API (com auditoria e status refeitos): chamada das aulas já passadas das duas turmas (um aluno faltando seguido
// até entrar em evasão, uma falta justificada, troca de professor numa aula), conteúdos e diário de classe, e uma
// reposição agendada para um dia especial.
// Sozinho: node demo/dados/pedagogia_pautas.js
const u = require('./util');

// [descrição, mostrar na pauta, conta frequência]
const STATUS_ALUNO = [
  ['Aluno matriculado', 'True', 'True'],
  ['Aluno frequentando', 'True', 'True'],
  ['Aluno sem presença', 'True', 'False'],
  ['Aluno em evasão', 'True', 'False'],
];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('pedagogico', 'pauta_aula'))) return 0;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('pedagogico', 'pauta_aula')}`);
  if (ja.qtd > 0) {
    const aviso = 'Pedagogia (pautas): já existem chamadas no banco demo; apague pauta_aula e gere de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  if (!ctx) await u.prepararApi();

  const st = {};
  for (const [descricao, pauta, frequencia] of STATUS_ALUNO) {
    const [achado] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_status')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]);
    if (achado) {
      st[descricao] = achado.CODIGO;
      await u.sql(`UPDATE ${T('publico', 'cad_status')} SET MOSTRAR_PAUTA = ?, FREQUENCIA_ALUNO_TURMA = ?, MOSTRAR_CONTRATO = 'True' WHERE CODIGO = ?`, [pauta, frequencia, achado.CODIGO]);
    } else {
      st[descricao] = (await u.sql(`INSERT INTO ${T('publico', 'cad_status')} SET DESCRICAO = ?, COR = 3381606, SITUACAO = 'True', DATA_CADASTRO = CURDATE(),
        MOSTRAR_PAUTA = ?, FREQUENCIA_ALUNO_TURMA = ?, MOSTRAR_CONTRATO = 'True'`, [descricao, pauta, frequencia])).insertId;
    }
  }
  const turmaSt = {};
  for (const d of ['Turma em andamento', 'Turma concluída']) {
    const [s] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_status')} WHERE DESCRICAO = ? LIMIT 1`, [d]);
    turmaSt[d] = s ? s.CODIGO : null;
  }
  const [param] = await u.sql(`SELECT ID_PARAMETRO id FROM ${T('pedagogico', 'parametro')} WHERE LIG_ID_EMPRESA = 1 ORDER BY ID_PARAMETRO LIMIT 1`);
  if (param) {
    await u.sql(`UPDATE ${T('pedagogico', 'parametro')} SET LIG_STATUS_CONTRATO_03 = ?, LIG_STATUS_CONTRATO_04 = ?, LIG_STATUS_CONTRATO_05 = ?, NUM_FALTAS_CONTRATO_05 = 3,
      LIG_ID_STATUS_TURMA02 = ?, LIG_ID_STATUS_TURMA03 = ? WHERE ID_PARAMETRO = ?`,
    [st['Aluno frequentando'], st['Aluno sem presença'], st['Aluno em evasão'], turmaSt['Turma em andamento'], turmaSt['Turma concluída'], param.id]);
  }

  const turmas = {};
  for (const nome of ['Informática completa - manhã', 'Informática completa - sábado']) {
    const [t] = await u.sql(`SELECT ID_TURMA id, DATE_FORMAT(DATA_INICIO, '%Y-%m-%d') inicio FROM ${T('pedagogico', 'turma')} WHERE DESCRICAO = ?`, [nome]);
    if (t) turmas[nome] = t;
  }
  const manha = turmas['Informática completa - manhã'];
  const sabado = turmas['Informática completa - sábado'];
  if (!manha || !sabado) return 0;

  // Alunos entraram na turma no início dela; as "lançadas" do gerador das turmas voltam a previstas
  for (const t of [manha, sabado]) {
    await u.sql(`UPDATE ${T('pedagogico', 'contrato_turma')} SET DATA_CADASTRO = ? WHERE LIG_ID_TURMA_ORIGEM = ?`, [t.inicio, t.id]);
    await u.sql(`UPDATE ${T('pedagogico', 'pauta')} SET SITUACAO_PAUTA = 'False' WHERE LIG_ID_TURMA = ? AND SITUACAO_PAUTA = 'True'
      AND NOT EXISTS (SELECT 1 FROM ${T('pedagogico', 'pauta_aula')} pa WHERE pa.LIG_ID_PAUTA = ID_PAUTA)`, [t.id]);
  }

  const DIARIOS = [
    'Turma participativa. Revisamos a aula anterior antes do conteúdo novo.',
    'Exercícios em dupla no laboratório; dois alunos precisaram de ajuda com o atalho de teclado.',
    'Aula prática com a planilha de orçamento doméstico. Lição de casa: terminar o exercício 3.',
    'Avaliação rápida no fim da aula; a maioria acertou as questões.',
  ];
  let lancadas = 0;
  // Aulas já passadas, da mais antiga para a mais nova; o último aluno da manhã falta seguido (evasão com 3 faltas)
  for (const t of [manha, sabado]) {
    const aulas = await u.sql(`SELECT ID_PAUTA id FROM ${T('pedagogico', 'pauta')} WHERE LIG_ID_TURMA = ? AND AULA_DATA < CURDATE() ORDER BY AULA_DATA, AULA_HORA, ID_PAUTA`, [t.id]);
    for (const [i, a] of aulas.entries()) {
      const l = await u.api('GET', `/pauta/${a.id}/lancamento`, undefined, { tolerar: true });
      if (!l || !l.alunos.length) continue;
      const alunos = l.alunos;
      const presencas = alunos.map((al, j) => {
        let presente = 'S';
        if (t === manha && j === alunos.length - 1 && i >= 1) presente = 'N'; // faltas seguidas depois da 1ª aula (evasão)
        else if (t === manha && j === 1 && i === 1) presente = 'N'; // uma falta (justificada adiante)
        else if (t === sabado && j === 0 && i === 0) presente = 'N'; // falta com reposição
        else if ((i + j) % 5 === 4) presente = 'N';
        return { contrato: al.contrato, presente };
      });
      const conteudos = l.conteudos.filter((c) => c.dado_em === null || c.dado_em === undefined).slice(0, 2).map((c) => c.codigo);
      const corpo = {
        data: l.aula.data, professor: l.aula.professor, diario: DIARIOS[(i + (t === sabado ? 2 : 0)) % DIARIOS.length],
        presencas, conteudos,
      };
      // Uma aula da manhã com professor substituto (justificativa obrigatória)
      if (t === manha && i === 2) Object.assign(corpo, { professor: 4, justificativa_professor: 'Professor titular em capacitação nesse dia.' });
      const r = await u.api('PUT', `/pauta/${a.id}/chamada`, corpo, { tolerar: true });
      if (!r) continue;
      lancadas += 1;
      const depois = await u.api('GET', `/pauta/${a.id}/lancamento`, undefined, { tolerar: true });
      if (!depois) continue;
      if (t === manha && i === 1 && depois.alunos[1] && depois.alunos[1].presente === 'N') {
        await u.api('PUT', `/pauta/${a.id}/chamada/${depois.alunos[1].controle}/justificativa`, { justificativa: 'Atestado médico apresentado na secretaria.' }, { tolerar: true });
      }
      if (t === sabado && i === 0 && depois.alunos[0] && depois.alunos[0].presente === 'N') {
        const [sala] = await u.sql(`SELECT ID_SALA id FROM ${T('pedagogico', 'sala')} WHERE DESCRICAO = 'Laboratório de informática 1' LIMIT 1`);
        await u.api('POST', `/pauta/${a.id}/chamada/${depois.alunos[0].controle}/reposicao`, {
          tipo: 'DIA_ESPECIAL', data: u.dia(3), hora_inicio: '14:00', hora_fim: '16:00', professor: 4, sala: sala ? sala.id : 0,
          justificativa: 'Aluno viajou a trabalho; reposição combinada com a coordenação.',
        }, { tolerar: true });
      }
    }
  }

  if (ctx && ctx.contagem) ctx.contagem['Pedagogia: aulas com chamada lançada'] = lancadas;
  return lancadas;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    const qtd = await gerar();
    console.log(`Pedagogia: ${qtd} aulas com chamada lançada`);
    if (u.falhas.length) console.log(u.falhas.join('\n'));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
