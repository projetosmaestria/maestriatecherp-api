// Pedagogia > Cursos (Cursos, Pacotes e Sub-pacotes): escola fictícia de informática e idiomas.
// Por SQL (sem endpoint no SAX Web): categorias de curso (cad_status com Mostrar em curso), disciplinas com aulas
// (a carga horária do curso é a soma da duração das aulas), tipos de condição de parcelamento, um modelo de contrato
// e uma turma (para o bloqueio de exclusão do curso em uso).
// Pela API (com auditoria): pacotes (um inativo), sub-pacotes, cursos modulares e regulares (um inativo) e uma
// alteração de curso para o histórico.
// Sozinho: node demo/dados/pedagogia_cursos.js [--limpar]
const u = require('./util');

const CATEGORIAS = ['Informática', 'Idiomas', 'Profissionalizante'];
// [descrição, sigla, valor da hora-aula, aulas [descrição, minutos]]
const DISCIPLINAS = [
  ['Windows e arquivos', 'WIN', 38, [['Área de trabalho e pastas', 90], ['Arquivos e nuvem', 90]]],
  ['Editor de textos', 'TXT', 38, [['Formatação básica', 90], ['Tabelas e imagens', 90], ['Mala direta', 90]]],
  ['Planilhas', 'PLA', 42, [['Fórmulas', 90], ['Gráficos', 90], ['Tabela dinâmica', 120]]],
  ['Apresentações', 'APR', 38, [['Slides e temas', 90], ['Animações', 60]]],
  ['Internet e segurança', 'NET', 35, [['Navegação segura', 60], ['E-mail e golpes', 60]]],
  ['Design gráfico', 'DSG', 55, [['Cores e tipografia', 120], ['Edição de imagens', 120], ['Peças para redes sociais', 120]]],
  ['Inglês básico', 'ING1', 45, [['Apresentações pessoais', 90], ['Rotina e horas', 90], ['Compras e viagens', 90]]],
  ['Inglês intermediário', 'ING2', 48, [['Passado e futuro', 90], ['Conversação', 90]]],
  ['Espanhol básico', 'ESP1', 45, [['Saudações', 90], ['Números e datas', 90]]],
  ['Atendimento ao cliente', 'ATD', 40, [['Comunicação', 90], ['Reclamações', 90]]],
  ['Rotinas administrativas', 'ADM', 40, [['Arquivo e protocolo', 90], ['Contas a pagar e receber', 120]]],
  ['Lógica de programação', 'LOG', 60, []],
];
// [descrição, tipo do desconto de pontualidade, valor, carência, ativo]
const CONDICOES = [
  ['Mensal em 12 parcelas', 'VALOR', 25, 5, 1],
  ['Mensal em 6 parcelas', 'PERCENTUAL', 5, 3, 1],
  ['À vista', 'PERCENTUAL', 10, 0, 1],
  ['Bimestral (antigo)', 'VALOR', 15, 0, 0],
];
// [descrição, ativo, sub-pacotes [descrição, ativo]]
const PACOTES = [
  ['Informática essencial', 'S', [['Módulo 1 - Sistema e textos', 'S'], ['Módulo 2 - Planilhas e apresentações', 'S']]],
  ['Escritório digital', 'S', [['Módulo 1 - Planilhas', 'S'], ['Módulo 2 - Internet', 'S'], ['Módulo extra (2025)', 'N']]],
  ['Design para redes sociais', 'S', []],
  ['Inglês para viagem', 'S', [['Nível 1', 'S'], ['Nível 2', 'S']]],
  ['Pacote de férias (2024)', 'N', []],
];

async function limpar() {
  const T = u.T;
  for (const t of ['turma', 'curso_condicao', 'curso_desconto', 'curso_empresa', 'curso_disciplina', 'curso_pacote', 'curso']) await u.sql(`DELETE FROM ${T('pedagogico', t)}`);
  await u.sql(`DELETE FROM ${T('pedagogico', 'pacote_sub')} WHERE ID_PACOTE_SUB <> 0`);
  await u.sql(`DELETE FROM ${T('pedagogico', 'pacote')} WHERE ID_PACOTE <> 0`);
  await u.sql(`DELETE FROM ${T('pedagogico', 'aula')}`);
  await u.sql(`DELETE FROM ${T('pedagogico', 'disciplina')}`);
  await u.sql(`DELETE FROM ${T('principal', 'tipo_condicao_parcela_orcamento')} WHERE DESCRICAO IN (?)`, [CONDICOES.map((c) => c[0])]);
  await u.sql(`DELETE FROM ${T('publico', 'relatorio')} WHERE NOME_DO_ARQUIVO = 'contrato_matricula_demo.fr3'`);
  await u.sql(`DELETE FROM ${T('publico', 'cad_status')} WHERE MOSTRAR_CURSO = 'True' AND DESCRICAO IN (?)`, [CATEGORIAS]);
}

const hora = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00`;

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('pedagogico', 'curso'))) {
    const aviso = 'Pedagogia: o banco demo_pedagogico não tem a tabela curso (rode criar_bancos.sh)';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const [existentes] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('pedagogico', 'curso')}`);
  if (existentes.qtd > 0) {
    const aviso = 'Pedagogia (cursos): já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  if (!ctx) await u.prepararApi();
  // Registro 0 "INDEFINIDO" do desktop (scripts_banco/script_pedagogia_cursos.sql)
  await u.sql(`SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'`);
  await u.sql(`INSERT IGNORE INTO ${T('pedagogico', 'pacote')} (ID_PACOTE, DESCRICAO, SITUACAO, DATA_CADASTRO) VALUES (0, 'INDEFINIDO', 'True', '0000-00-00')`);
  await u.sql(`INSERT IGNORE INTO ${T('pedagogico', 'pacote_sub')} (ID_PACOTE_SUB, LIG_ID_PACOTE, DESCRICAO, SITUACAO, DATA_CADASTRO) VALUES (0, 0, 'INDEFINIDO', 'True', '0000-00-00')`);
  await u.sql(`SET SESSION sql_mode = ''`);

  const categorias = {};
  for (const d of CATEGORIAS) {
    const [ja] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_status')} WHERE DESCRICAO = ? AND MOSTRAR_CURSO = 'True'`, [d]);
    categorias[d] = ja ? ja.CODIGO : (await u.sql(`INSERT INTO ${T('publico', 'cad_status')} SET DESCRICAO = ?, SITUACAO = 'True', MOSTRAR_CURSO = 'True', DATA_CADASTRO = CURDATE()`, [d])).insertId;
  }
  const disciplinas = {};
  for (const [descricao, sigla, valor, aulas] of DISCIPLINAS) {
    const id = (await u.sql(`INSERT INTO ${T('pedagogico', 'disciplina')} SET DESCRICAO = ?, SIGLA = ?, VALOR = ?, SITUACAO = ?, DATA_CADASTRO = ?`,
      [descricao, sigla, valor, sigla === 'LOG' ? 'False' : 'True', u.dia(-400)])).insertId;
    disciplinas[sigla] = id;
    for (const [i, [aula, minutos]] of aulas.entries()) {
      await u.sql(`INSERT INTO ${T('pedagogico', 'aula')} SET LIG_ID_DISCIPLINA = ?, DESCRICAO = ?, DURACAO = ?, PRIORIDADE = ?, DATA_CADASTRO = ?`, [id, aula, hora(minutos), i + 1, u.dia(-400)]);
    }
  }
  const condicoes = {};
  for (const [descricao, tipo, valor, carencia, ativo] of CONDICOES) {
    condicoes[descricao] = (await u.sql(`INSERT INTO ${T('principal', 'tipo_condicao_parcela_orcamento')}
      SET DESCRICAO = ?, TIPOVALORDESCONTOPONTUALIDADE = ?, VALOR_DESCONTO_PONTUALIDADE = ?, CARENCIA_DESCONTO_PONTUALIDADE = ?, ATIVO = ?, DataCad = CURDATE()`,
      [descricao, tipo, valor, carencia, ativo])).insertId;
  }
  const relatorio = (await u.sql(`INSERT INTO ${T('publico', 'relatorio')} SET NOME_DO_ARQUIVO = 'contrato_matricula_demo.fr3', DESCRICAO = 'Contrato de matrícula', DATA_CADASTRO = CURDATE(), TIPO = 'CONTRATO'`)).insertId;

  // ---- pacotes e sub-pacotes (API) ----
  const pacotes = {};
  const subs = {};
  for (const [descricao, ativo, lista] of PACOTES) {
    const p = await u.api('POST', '/pacote', { descricao, ativo });
    pacotes[descricao] = Number(p.codigo);
    for (const [sub, subAtivo] of lista) {
      const s = await u.api('POST', '/pacote_sub', { pacote: pacotes[descricao], descricao: sub, ativo: subAtivo });
      subs[`${descricao}|${sub}`] = Number(s.codigo);
    }
  }
  const sub = (p, s) => subs[`${p}|${s}`];
  const disc = (sigla, media = 7, frequencia = 75, pacote = 0, sub_pacote = 0) => ({ disciplina: disciplinas[sigla], media, frequencia, pacote, sub_pacote });
  const cond = (descricao, tipo_desconto, valor, carencia, padrao = 'N') => ({ tipo_condicao: condicoes[descricao], tipo_desconto, valor, carencia, padrao });
  const pIE = pacotes['Informática essencial'];
  const pED = pacotes['Escritório digital'];
  const pDS = pacotes['Design para redes sociais'];
  const pIV = pacotes['Inglês para viagem'];

  const CURSOS = [
    {
      descricao: 'Informática completa', sigla: 'INFC', categoria: categorias['Informática'], idade_minima: 10, aulas_matricula: 2,
      formato: 'MODULAR', tipo_avaliacao: 'POR PACOTE', req_fundamental: 'S', ativo: 'S', relatorio,
      obs: 'Curso principal da escola. Turmas de manhã, tarde e sábado.\nMaterial didático incluso na matrícula.',
      pacotes: [{ pacote: pIE, sub_pacote: sub('Informática essencial', 'Módulo 1 - Sistema e textos') }, { pacote: pIE, sub_pacote: sub('Informática essencial', 'Módulo 2 - Planilhas e apresentações') }, { pacote: pDS, sub_pacote: 0 }],
      disciplinas: [
        disc('WIN', 7, 75, pIE, sub('Informática essencial', 'Módulo 1 - Sistema e textos')), disc('TXT', 7, 75, pIE, sub('Informática essencial', 'Módulo 1 - Sistema e textos')),
        disc('PLA', 7, 75, pIE, sub('Informática essencial', 'Módulo 2 - Planilhas e apresentações')), disc('APR', 6, 75, pIE, sub('Informática essencial', 'Módulo 2 - Planilhas e apresentações')),
        disc('DSG', 7, 80, pDS, 0),
      ],
      condicoes: [cond('Mensal em 12 parcelas', 'VALOR', 25, 5, 'S'), cond('À vista', 'PERCENTUAL', 10, 0)],
      empresas: [1, 2],
    },
    {
      descricao: 'Assistente administrativo', sigla: 'ASSA', categoria: categorias['Profissionalizante'], idade_minima: 14, aulas_matricula: 1,
      formato: 'MODULAR', tipo_avaliacao: 'POR DISCIPLINA', req_fundamental: 'S', req_informatica: 'S', ativo: 'S', relatorio,
      pacotes: [{ pacote: pED, sub_pacote: sub('Escritório digital', 'Módulo 1 - Planilhas') }, { pacote: pED, sub_pacote: sub('Escritório digital', 'Módulo 2 - Internet') }],
      disciplinas: [disc('PLA', 7, 75, pED, sub('Escritório digital', 'Módulo 1 - Planilhas')), disc('NET', 6, 75, pED, sub('Escritório digital', 'Módulo 2 - Internet')), disc('ADM', 7, 75, pED, sub('Escritório digital', 'Módulo 1 - Planilhas')), disc('ATD', 7, 75, pED, sub('Escritório digital', 'Módulo 2 - Internet'))],
      condicoes: [cond('Mensal em 6 parcelas', 'PERCENTUAL', 5, 3, 'S')],
      empresas: [1],
    },
    {
      descricao: 'Inglês para viagem', sigla: 'INGV', categoria: categorias['Idiomas'], idade_minima: 12,
      formato: 'MODULAR', tipo_avaliacao: 'POR PACOTE', ativo: 'S',
      pacotes: [{ pacote: pIV, sub_pacote: sub('Inglês para viagem', 'Nível 1') }, { pacote: pIV, sub_pacote: sub('Inglês para viagem', 'Nível 2') }],
      disciplinas: [disc('ING1', 6, 75, pIV, sub('Inglês para viagem', 'Nível 1')), disc('ING2', 6, 75, pIV, sub('Inglês para viagem', 'Nível 2'))],
      condicoes: [cond('Mensal em 6 parcelas', 'VALOR', 20, 5, 'S'), cond('À vista', 'PERCENTUAL', 8, 0)],
      empresas: [1, 2],
    },
    {
      descricao: 'Espanhol básico', sigla: 'ESPB', categoria: categorias['Idiomas'], idade_minima: 12, formato: 'REGULAR', ativo: 'S',
      disciplinas: [disc('ESP1', 6, 70)], condicoes: [cond('Mensal em 6 parcelas', 'VALOR', 15, 5, 'S')], empresas: [2],
    },
    {
      descricao: 'Informática para a melhor idade', sigla: 'INFMI', categoria: categorias['Informática'], idade_minima: 55, formato: 'REGULAR', ativo: 'S',
      obs: 'Turmas pequenas, de até 8 alunos, com aulas mais longas.',
      disciplinas: [disc('WIN', 5, 70), disc('NET', 5, 70), disc('TXT', 5, 70)], condicoes: [cond('Mensal em 12 parcelas', 'VALOR', 20, 5, 'S')], empresas: [1],
    },
    {
      descricao: 'Atendimento e vendas', sigla: 'ATV', categoria: categorias['Profissionalizante'], idade_minima: 16, formato: 'REGULAR', ativo: 'S', req_ensinomedio: 'S',
      disciplinas: [disc('ATD', 7, 75), disc('ADM', 6, 75)], condicoes: [], empresas: [1, 3],
    },
    {
      descricao: 'Digitação (descontinuado)', sigla: 'DIG', categoria: categorias['Informática'], idade_minima: 10, formato: 'REGULAR', ativo: 'N',
      disciplinas: [disc('TXT', 6, 75)], condicoes: [], empresas: [1],
    },
  ];
  const cursos = {};
  for (const c of CURSOS) cursos[c.sigla] = Number((await u.api('POST', '/curso', c)).codigo);

  // Alteração para o histórico: o curso Espanhol básico ganhou a condição à vista e a observação
  const esp = CURSOS.find((c) => c.sigla === 'ESPB');
  await u.api('PUT', `/curso/${cursos.ESPB}`, { ...esp, aulas_matricula: 1, obs: 'Aulas às terças e quintas à noite.', condicoes: [...esp.condicoes, cond('À vista', 'PERCENTUAL', 10, 0)] });

  // Turmas (sem tela no SAX Web): deixam o curso Informática completa e o pacote Informática essencial em uso
  const [status] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_status')} WHERE SITUACAO = 'True' ORDER BY CODIGO LIMIT 1`);
  for (const [descricao, inicio, termino] of [['Informática completa - manhã', -60, 120], ['Informática completa - sábado', -20, 160]]) {
    await u.sql(`INSERT INTO ${T('pedagogico', 'turma')} SET LIG_ID_STATUS = ?, LIG_ID_CURSO = ?, LIG_ID_PACOTE = ?, DESCRICAO = ?, CAPACIDADE_ALUNO = 15, DATA_INICIO = ?, DATA_TERMINO = ?, DATA_CADASTRO = ?`,
      [status ? status.CODIGO : 0, cursos.INFC, pIE, descricao, u.dia(inicio), u.dia(termino), u.dia(inicio - 10)]);
  }

  if (ctx && ctx.contagem) ctx.contagem['Pedagogia: cursos, pacotes e sub-pacotes'] = `${CURSOS.length}/${PACOTES.length}/${Object.keys(subs).length}`;
  return CURSOS.length;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    const qtd = await gerar();
    console.log(`Pedagogia: ${qtd} cursos`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
