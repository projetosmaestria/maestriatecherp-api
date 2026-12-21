// Pedagogia > Disciplinas: depois de pedagogia_cursos.js (que grava as disciplinas da escola fictícia por SQL).
// Por SQL: conteúdos programáticos em algumas aulas (a tela mostra quantos cada aula tem).
// Pela API (com auditoria): duas disciplinas novas (uma fora de cursos, para a exclusão liberada), uma inativa, e a
// alteração de Planilhas (aula nova e valor da hora-aula) para o histórico. As disciplinas usadas nos cursos ficam com
// a exclusão bloqueada.
// Sozinho: node demo/dados/pedagogia_disciplinas.js
const u = require('./util');

// [sigla da disciplina, aula, conteúdos]
const CONTEUDOS = [
  ['PLA', 'Fórmulas', ['Operadores e referências', 'SOMA, MÉDIA e SE', 'Referência absoluta']],
  ['PLA', 'Gráficos', ['Colunas e linhas', 'Pizza e rosca']],
  ['TXT', 'Formatação básica', ['Fontes e parágrafos', 'Estilos de título']],
];

// Disciplinas novas (pela API)
const NOVAS = [
  { descricao: 'Excel avançado', sigla: 'XLAV', valor_hora: '58,00', ativo: 'S', aulas: [
    { descricao: 'Funções de procura', duracao: '02:00' }, { descricao: 'Tabela dinâmica e segmentação', duracao: '02:00' },
    { descricao: 'Painéis e gráficos dinâmicos', duracao: '01:30' }, { descricao: 'Introdução às macros', duracao: '02:00' },
  ] },
  { descricao: 'Redação comercial', sigla: 'RED', valor_hora: '40,00', ativo: 'S', aulas: [
    { descricao: 'E-mail profissional', duracao: '01:30' }, { descricao: 'Ofícios e comunicados', duracao: '01:30' },
  ] },
  { descricao: 'Fotografia com celular (oficina 2025)', sigla: 'FOTO', valor_hora: '50,00', ativo: 'N', aulas: [
    { descricao: 'Luz e enquadramento', duracao: '01:00' }, { descricao: 'Edição no aplicativo', duracao: '01:00' },
  ] },
];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('pedagogico', 'disciplina'))) return 0;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('pedagogico', 'disciplina')} WHERE SIGLA IN (?)`, [NOVAS.map((d) => d.sigla)]);
  if (ja.qtd > 0) {
    const aviso = 'Pedagogia (disciplinas): já existem no banco demo; rode pedagogia_cursos.js --limpar e gere de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  if (!ctx) await u.prepararApi();

  for (const [sigla, aula, itens] of CONTEUDOS) {
    const [a] = await u.sql(`SELECT a.ID_AULA id FROM ${T('pedagogico', 'aula')} a JOIN ${T('pedagogico', 'disciplina')} d ON d.ID_DISCIPLINA = a.LIG_ID_DISCIPLINA
      WHERE d.SIGLA = ? AND a.DESCRICAO = ?`, [sigla, aula]);
    if (!a) continue;
    for (const [i, descricao] of itens.entries()) {
      await u.sql(`INSERT INTO ${T('pedagogico', 'aula_conteudo')} SET LIG_ID_AULA = ?, DESCRICAO = ?, PRIORIDADE = ?, DATA_CADASTRO = ?`, [a.id, descricao, i + 1, u.dia(-300)]);
    }
  }

  for (const d of NOVAS) await u.api('POST', '/disciplina', d);

  // Alteração para o histórico: Planilhas ganhou a aula "Funções de data" e a hora-aula passou de 42 para 45
  const [pla] = await u.sql(`SELECT ID_DISCIPLINA id FROM ${T('pedagogico', 'disciplina')} WHERE SIGLA = 'PLA'`);
  if (pla) {
    const atual = await u.api('GET', `/disciplina/${pla.id}`);
    const aulas = atual.aulas.map((a) => ({ codigo: a.codigo, descricao: a.descricao, duracao: a.duracao }));
    aulas.splice(2, 0, { descricao: 'Funções de data', duracao: '01:30' });
    await u.api('PUT', `/disciplina/${pla.id}`, { descricao: atual.descricao, sigla: atual.sigla, valor_hora: '45,00', ativo: 'S', aulas });
  }

  if (ctx && ctx.contagem) ctx.contagem['Pedagogia: disciplinas novas pela API'] = NOVAS.length;
  return NOVAS.length;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    const qtd = await gerar();
    console.log(`Pedagogia: ${qtd} disciplinas novas`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
