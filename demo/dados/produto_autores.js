// Cadastros > Produtos > seção "Autores" (módulo Editora, prints da wiki e testes de tela): liga o módulo Editora na
// liberação do demo, cria três autores fictícios (fornecedores pessoa física) e três livros com autores e % de comissão de
// direitos autorais, gravados pela API (o histórico do produto ganha a inclusão e uma alteração real dos autores).
// Tudo fictício. Reexecutável: autores e livros já existentes (mesmo nome / referência) não são criados de novo.
// Roda depois de dados/receber_alteracao.js (que recria a liberação dos módulos).
// Rodar sozinho: node demo/dados/produto_autores.js
const u = require('./util');

const T = u.T;
const AUTORES = [
  ['Helena Vasconcelos Prado', 'Helena Prado'],
  ['Otávio Lins Barreto', 'Otávio Barreto'],
  ['Marina Couto Albuquerque', 'Marina Albuquerque'],
];
// [referência, descrição, preço, autores [índice, comissão] na inclusão, autores depois da alteração (ou null)]
const LIVROS = [
  ['LIV-0101', 'Livro Guia prático de reformas residenciais', 89.9, [[0, 8], [1, 4]], [[0, 7], [1, 3], [2, 2]]],
  ['LIV-0102', 'Livro Acabamentos e revestimentos: do projeto à obra', 124.5, [[2, 10]], null],
  ['LIV-0103', 'Livro Instalações hidráulicas para iniciantes', 64, [[1, 6.5], [2, 3.5]], null],
];

async function limpar() {
  // Nada a desfazer: autores e livros são reaproveitados pela referência
}

async function autor([razao, fantasia]) {
  const [existe] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL = ?`, [razao]);
  if (existe) return existe.c;
  return u.idDe(await u.api('POST', '/fornecedor', {
    razao_social: razao, nome_fantasia: fantasia, fis_jur: 'F', regime_tribut: 'N', ativ_empr: 'S', cnpj: u.cpf(), contrib: 'N', para_consumo: 'N',
    inscricao: '', suframa: '', cod_cidade_ibge: '4106902', ativo: 'S', telefone: '', celular: u.celular(), email: u.emailDe(fantasia),
    cep: '80010-' + u.digitos(3), endereco: 'Rua XV de Novembro', numero: String(u.inteiro(100, 2000)), bairro: 'Centro', complemento: '',
    cidade: 'Curitiba', estado: 'PR', pais: '1058', taf: '', regestadual: '', cnae: '', cliente_copia_id: '', transportadora_id: '', rede_grupo_id: '',
    depart_id: '', centro_custo_id: '', projeto_id: '', atividade_id: '', observacoes: 'Autor (direitos autorais).', observacoes2: '', prazo_entrega_estado: [],
    banco: '', agencia: '', conta: '', titular: '', chave_pix: '', email_compra_automatica: '', prev_entrega_compra_automatica: '',
    forma_pgto_compra_automatica_id: '', tipo_pgto_compra_automatica_id: '', marketplaces: [], transportadora_mercos: [], percentual_split: '',
    tipo_pagamento_split_id: '', plano_financeiro_split_id: '', centro_custo_split_id: '', projetoatividade_ct_receb_split: 'N', projeto_split_id: '', atividade_split_id: '',
  }));
}

async function unidadeUN() {
  const [l] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_unid')} WHERE TRIM(SIGLA) = 'UN' ORDER BY CODIGO LIMIT 1`);
  return l ? l.c : 1;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  // 1. Módulo Editora na liberação mais recente (os demais módulos ficam como estão)
  if (await u.existeTabela('principal', 'empresas_liberacao')) {
    await u.sql(`UPDATE ${T('principal', 'empresas_liberacao')} SET EDITORA = 'True'`);
  }
  // 2. Autores (fornecedores pessoa física)
  const autores = [];
  for (const a of AUTORES) autores.push(await autor(a));
  // 3. Livros com autores; o primeiro tem uma alteração (entra um autor e as comissões mudam)
  const [modelo] = await u.sql(`SELECT GRUPO, CATEGORIA, CLASS_FISCAL FROM ${T('publico', 'cad_prod')} WHERE CLASS_FISCAL > 0 ORDER BY CODIGO LIMIT 1`);
  const un = await unidadeUN();
  const lista = (l) => l.map(([i, comissao]) => ({ autor: autores[i], comissao }));
  let criados = 0;
  for (const [ref, descricao, preco, inicial, depois] of LIVROS) {
    const [existe] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = ?`, [ref]);
    if (existe) continue;
    const codigo = u.idDe(await u.api('POST', '/produto', {
      descricao, descr_reduz: descricao.slice(0, 60), tipo: 1, ativo: 'S', grupo: modelo.GRUPO, subgrupo: 0, marca: 0, categoria: modelo.CATEGORIA || 0,
      class_fiscal: modelo.CLASS_FISCAL, num_fabricante: `978855${ref.replace(/\D/g, '').padStart(7, '0')}`, num_original: ref, origem: '0',
      estoque_min: 0, estoque_max: 0, mov_saldo: 'S', peso: 0.5,
      unidades: [{ codunid: un, fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel: 'N' }],
      precos: [{ tabela: 1, preco }, { tabela: 2, preco: Number((preco * 0.9).toFixed(2)) }],
      autores: lista(inicial),
    }));
    criados++;
    if (codigo && depois) await u.api('PUT', `/produto/${codigo}`, { autores: lista(depois) }, { tolerar: true });
  }
  ctx.contagem.produto_autores = `${autores.length} autores, ${criados} livros novos com autores`;
  return ctx.contagem.produto_autores;
}

if (require.main === module) {
  (async () => {
    const ctx = { contagem: {}, avisos: [] };
    await u.prepararApi();
    console.log(`Autores dos produtos: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
