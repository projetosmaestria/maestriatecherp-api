// Editora > Cadastro > Especialidades (prints da wiki e testes de tela): liga o módulo Editora na liberação do demo, cria
// especialidades fictícias pela API (uma delas com alteração, para o histórico), liga algumas a clientes e aos livros de
// dados/produto_autores.js (pela API do produto) e deixa outras sem uso, para os casos de exclusão permitida e bloqueada.
// Tudo fictício. Reexecutável: especialidades já existentes (mesma descrição e especificação) não são criadas de novo.
// Roda depois de dados/produto_autores.js (os livros LIV-0101 a LIV-0103).
// Rodar sozinho: node demo/dados/especialidades.js
const u = require('./util');

const T = u.T;
// [descrição, especificação]
const ESPECIALIDADES = [
  ['Engenharia', 'Construção civil'],
  ['Engenharia', 'Instalações hidráulicas'],
  ['Arquitetura', 'Interiores'],
  ['Arquitetura', 'Paisagismo'],
  ['Design', 'Mobiliário'],
  ['Educação', 'Ensino técnico'],
];
// Livro (referência) -> especialidades (índices de ESPECIALIDADES)
const LIVROS = { 'LIV-0101': [0, 2], 'LIV-0102': [2, 4], 'LIV-0103': [1] };
// Especialidades ligadas aos primeiros clientes ativos (índices), como a aba Especialidades do cadastro de clientes
const CLIENTES = [[0, 2], [0], [2, 3], [1]];

async function limpar() {
  // Nada a desfazer: as especialidades são reaproveitadas pela descrição e especificação
}

async function especialidade([descricao, especificacao]) {
  const [existe] = await u.sql(`SELECT ID c FROM ${T('publico', 'especialidades')} WHERE DESCRICAO = ? AND ESPECIFICACAO = ?`, [descricao, especificacao]);
  if (existe) return { codigo: existe.c, nova: false };
  return { codigo: u.idDe(await u.api('POST', '/especialidade', { descricao, especificacao })), nova: true };
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  // 1. Módulo Editora na liberação (os demais módulos ficam como estão)
  if (await u.existeTabela('principal', 'empresas_liberacao')) {
    await u.sql(`UPDATE ${T('principal', 'empresas_liberacao')} SET EDITORA = 'True'`);
  }
  // 2. Especialidades pela API; a de Design nasce como "Moveis" e é corrigida (alteração real no histórico)
  const codigos = [];
  let novas = 0;
  for (const [i, e] of ESPECIALIDADES.entries()) {
    let r = await especialidade(e);
    if (i === 4 && r.nova) {
      // Recria como "Moveis" e corrige pela API: o histórico ganha a inclusão e a alteração
      await u.api('DELETE', `/especialidade/${r.codigo}`, null, { tolerar: true });
      r = await especialidade(['Design', 'Moveis']);
      await u.api('PUT', `/especialidade/${r.codigo}`, { descricao: e[0], especificacao: e[1] }, { tolerar: true });
    }
    if (r.nova) novas++;
    codigos.push(r.codigo);
  }
  // 3. Livros da Editora com especialidades (pela API do produto: o histórico do livro mostra a mudança)
  for (const [ref, indices] of Object.entries(LIVROS)) {
    const [livro] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = ?`, [ref]);
    if (livro) await u.api('PUT', `/produto/${livro.c}`, { especialidades: indices.map((i) => codigos[i]) }, { tolerar: true });
  }
  // 4. Clientes com especialidades (a lista do cliente é regravada inteira, como o desktop)
  const clientes = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT ${CLIENTES.length}`);
  for (const [i, cliente] of clientes.entries()) {
    await u.sql(`DELETE FROM ${T('publico', 'cliente_especialidade')} WHERE CLIENTE_ID = ?`, [cliente.c]);
    for (const indice of CLIENTES[i]) {
      await u.sql(`INSERT INTO ${T('publico', 'cliente_especialidade')} (CLIENTE_ID, ESPECIALIDADE_ID) VALUES (?, ?)`, [cliente.c, codigos[indice]]);
    }
  }
  ctx.contagem.especialidades = `${codigos.length} especialidades (${novas} novas), ${Object.keys(LIVROS).length} livros e ${clientes.length} clientes com especialidades; "Educação - Ensino técnico" sem uso`;
  return ctx.contagem.especialidades;
}

if (require.main === module) {
  (async () => {
    const ctx = { contagem: {}, avisos: [] };
    await u.prepararApi();
    console.log(`Especialidades: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
