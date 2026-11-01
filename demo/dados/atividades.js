// Cadastros > Clientes > Atividades e profissões: atividades e profissões fictícias gravadas pela API (para o
// histórico ter inclusões e alterações reais), algumas usadas por clientes e por um fornecedor (exclusão
// bloqueada, 409), uma com o CNAE da empresa demo (CNAE não pode ser alterado), uma inativa e uma sem uso.
// Reexecutável: o que já existe (mesma denominação) não é criado de novo. Roda depois de clientes_relatorio.js,
// que limpa cli_ativ.
const u = require('./util');

const ATIVIDADES = [
  { nome: 'Comércio varejista de materiais de construção em geral', cnae: '4744-0/99' }, // CNAE da empresa demo
  { nome: 'Instalações hidráulicas, sanitárias e de gás', cnae: '4322-3/01' },
  { nome: 'Arquiteto(a)', cnae: '' },
  { nome: 'Engenheiro(a) civil', cnae: '' },
  { nome: 'Mestre de obras', cnae: '', depois: { nome: 'Mestre de obras / encarregado' } },
  { nome: 'Eletricista', cnae: '' },
  { nome: 'Designer de interiores', cnae: '' },
  { nome: 'Pintor(a) de obras', cnae: '', depois: { ativo: 'N' } }, // inativa
  { nome: 'Serralheiro(a)', cnae: '' }, // sem uso: pode ser excluída
];
// Clientes do demo por atividade (índice em ATIVIDADES -> quantos clientes)
const CLIENTES_POR_ATIVIDADE = { 2: 4, 3: 3, 4: 2, 5: 2, 6: 1, 7: 1 };

async function gerar(ctx) {
  const T = u.T;
  const codigos = [];
  for (const a of ATIVIDADES) {
    const nomeFinal = (a.depois && a.depois.nome) || a.nome;
    const [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_ativ')} WHERE LOWER(TRIM(NOME)) IN (LOWER(?), LOWER(?))`, [a.nome, nomeFinal]);
    if (existe) { codigos.push(existe.CODIGO); continue; }
    const criada = await u.api('POST', '/atividade/', { nome: a.nome, cnae: a.cnae, ativo: 'S' });
    const codigo = u.idDe(criada);
    codigos.push(codigo);
    if (a.depois) await u.api('PUT', `/atividade/${codigo}`, { nome: a.nome, cnae: a.cnae, ativo: 'S', ...a.depois });
  }

  // Clientes com as profissões (cli_ativ tem chave única cliente + atividade)
  const clientes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO DESC`)).map((c) => c.CODIGO);
  const linhas = [];
  let k = 0;
  for (const [indice, qtd] of Object.entries(CLIENTES_POR_ATIVIDADE)) {
    for (let i = 0; i < qtd && clientes.length; i++) {
      linhas.push([clientes[k % clientes.length], codigos[indice], 2]);
      k++;
    }
  }
  if (linhas.length) await u.sql(`INSERT IGNORE INTO ${T('publico', 'cli_ativ')} (CLIENTE, ATIVIDADE, SEQUENCIA) VALUES ?`, [linhas]);

  // Um fornecedor com a atividade de instalações hidráulicas
  await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET ATIVIDADE = ? WHERE CODIGO = (SELECT m FROM (SELECT MIN(CODIGO) m FROM ${T('publico', 'cad_forn')}) x)`, [codigos[1]]);

  ctx.contagem['Atividades e profissões'] = codigos.length;
}

module.exports = { gerar };
