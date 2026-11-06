// PPCP: roteiro de produção por grupo de produtos (scripts_banco/script_roteiro_grupo.sql), para os prints da wiki
// (SAX Web: roteiros de produção e ordens de produção). Tudo fictício, gravado pela API (com histórico):
//   - grupo "Esquadrias metálicas" com 4 produtos fabricados (estrutura com os tubos e chapas do PPCP):
//       Janela de correr ............ roteiro próprio 1 (padrão do produto)  -> a OP sugere "do produto"
//       Porta de enrolar ............ roteiro próprio 2 (sem padrão)         -> a OP sugere o roteiro 2 "do produto"
//       Porta de abrir e Vitrô ...... sem roteiro próprio                    -> a OP sugere o roteiro do grupo
//   - 2 roteiros do grupo: 1 (padrão do grupo, pintura na cabine) e 2 (alternativo com pintura terceirizada);
//   - "Portão deslizante" no grupo "Produção própria", sem roteiro no produto nem no grupo -> "Sem roteiro";
//   - 3 OPs geradas pela API: porta de abrir pelo roteiro 1 do grupo (em aberto: exclusão bloqueada, 409),
//     vitrô com o roteiro trocado para o 2 do grupo (encerrada) e janela pelo roteiro próprio (encerrada).
// Rodar depois de dados/ppcp.js (que esvazia as tabelas de produção). Sozinho: node demo/dados/ppcp_roteiro_grupo.js
const u = require('./util');

const GRUPO = 'Esquadrias metálicas';
const PRODUTOS = [
  ['JANELA', 'Janela de correr de aço 1,20 x 1,00 m', 'PCP-E1', 'UN', '73083000', 790, 420],
  ['PORTA_ENROLAR', 'Porta de enrolar de aço 3,00 x 3,00 m', 'PCP-E2', 'UN', '73083000', 3490, 1980],
  ['PORTA_ABRIR', 'Porta de aço de abrir 0,80 x 2,10 m', 'PCP-E3', 'UN', '73083000', 990, 560],
  ['VITRO', 'Vitrô basculante de aço 0,60 x 0,60 m', 'PCP-E4', 'UN', '73083000', 290, 150],
];
const SEM_ROTEIRO = ['DESLIZANTE', 'Portão deslizante de aço 4,00 x 2,20 m', 'PCP-E5', 'UN', '73083000', 4590, 2700];
// Componentes: produtos do PPCP (pela referência) [referência, quantidade]
const ESTRUTURA = {
  JANELA: [['PCP-01', 2], ['PCP-03', 0.5], ['PCP-04', 0.3], ['PCP-05', 0.5]],
  PORTA_ENROLAR: [['PCP-03', 4], ['PCP-02', 2], ['PCP-04', 0.6], ['PCP-05', 2]],
  PORTA_ABRIR: [['PCP-02', 2], ['PCP-03', 1], ['PCP-04', 0.4], ['PCP-05', 1]],
  VITRO: [['PCP-01', 1], ['PCP-03', 0.2], ['PCP-04', 0.2], ['PCP-05', 0.3]],
  DESLIZANTE: [['PCP-02', 6], ['PCP-03', 3], ['PCP-04', 1], ['PCP-05', 3]],
};
// Etapas: [descrição, célula, recurso, tempo, setup] — células e recursos do dados/ppcp.js (códigos fixos)
const CEL = { CORTE: 1, SOLDA: 2, PINTURA: 3, MECANICA: 4, TERCEIRO: 6 };
const REC = { SERRA: 1, GUILHOTINA: 2, DOBRADEIRA: 3, MIG: 4, PINTURA: 6, FURADEIRA: 7, MONTADOR: 9 };
const etapa = ([descricao, celula, recurso, tempo, setup]) => ({ descricao, cod_celula_ter: CEL[celula], cod_recurso: REC[recurso], ferramenta: 0, tempo_prev: tempo, setup, lote_padrao: 1 });
const ROTEIRO_GRUPO_1 = [['Corte dos perfis', 'CORTE', 'SERRA', '00:20:00', '00:10:00'], ['Solda do quadro', 'SOLDA', 'MIG', '00:40:00', '00:10:00'],
  ['Pintura na cabine', 'PINTURA', 'PINTURA', '00:30:00', '00:15:00'], ['Montagem das ferragens', 'MECANICA', 'FURADEIRA', '00:20:00', '00:05:00']];
const ROTEIRO_GRUPO_2 = [['Corte dos perfis', 'CORTE', 'SERRA', '00:20:00', '00:10:00'], ['Solda do quadro', 'SOLDA', 'MIG', '00:40:00', '00:10:00'],
  ['Pintura eletrostática', 'TERCEIRO', 'MONTADOR', '00:30:00', '00:00:00'], ['Montagem das ferragens', 'MECANICA', 'FURADEIRA', '00:20:00', '00:05:00']];
const ROTEIRO_JANELA = [['Corte dos perfis da janela', 'CORTE', 'SERRA', '00:15:00', '00:10:00'], ['Solda do caixilho', 'SOLDA', 'MIG', '00:30:00', '00:05:00'],
  ['Pintura na cabine', 'PINTURA', 'PINTURA', '00:20:00', '00:10:00'], ['Montagem das roldanas e trinco', 'MECANICA', 'MONTADOR', '00:15:00', '00:00:00']];
const ROTEIRO_ENROLAR = [['Corte e dobra das lâminas', 'CORTE', 'DOBRADEIRA', '01:00:00', '00:20:00'], ['Solda das guias', 'SOLDA', 'MIG', '00:45:00', '00:10:00'],
  ['Pintura eletrostática', 'TERCEIRO', 'MONTADOR', '00:40:00', '00:00:00'], ['Montagem do eixo e molas', 'MECANICA', 'MONTADOR', '01:00:00', '00:10:00']];

async function idDoBanco(sql, valores) { const [l] = await u.sql(sql, valores); return l ? Number(l.id) : null; }

async function garantirProduto(grupo, [chave, descricao, ref, sigla, ncm, preco, custo]) {
  const T = u.T;
  const existente = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = ? LIMIT 1`, [ref]);
  if (existente) return existente;
  const unid = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'cad_unid')} WHERE SIGLA = ? LIMIT 1`, [sigla]);
  const categoria = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'cad_categ')} WHERE DESCRICAO = 'Ferragens' LIMIT 1`);
  const classe = await idDoBanco(`SELECT MIN(CODIGO) id FROM ${T('publico', 'class_fiscal')} WHERE REPLACE(NCM, '.', '') LIKE ?`, [ncm.slice(0, 4) + '%']);
  const id = u.idDe(await u.api('POST', '/produto', {
    descricao, descr_reduz: descricao.slice(0, 60), tipo: 1, ativo: 'S', grupo, subgrupo: 0, marca: 0, categoria,
    class_fiscal: classe, num_fabricante: '', num_original: ref, origem: '0', estoque_min: 0, estoque_max: 0, mov_saldo: 'S', peso: 0,
    unidades: [{ codunid: unid, fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel: 'N' }],
    precos: [{ tabela: 1, preco }, { tabela: 2, preco: Number((preco * 0.9).toFixed(2)) }],
  }));
  await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET CUSTO_MEDIO = ?, ULT_CUSTO = ? WHERE CODIGO = ?`, [custo, custo, id]);
  return id;
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.sql(`SHOW COLUMNS FROM ${T('producao', 'operacoes')} LIKE 'GRUPO_ID'`)).length) {
    if (ctx) ctx.avisos.push('Roteiro por grupo: aplique scripts_banco/script_roteiro_grupo.sql no demo (etapa ignorada).');
    return { ignorado: true };
  }
  await u.prepararApi();
  let grupo = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'cad_pgru')} WHERE NOME = ? LIMIT 1`, [GRUPO]);
  if (!grupo) grupo = u.idDe(await u.api('POST', '/grupo', { nome: GRUPO, nome_reduzido: 'Esquadrias', ativo: 'S' }));
  // dados/ppcp.js esvazia os roteiros: o padrão do grupo volta a vazio antes de recriar
  await u.sql(`UPDATE ${T('publico', 'cad_pgru')} SET ROTEIRO_PADRAO = NULL WHERE CODIGO = ?`, [grupo]);
  const producaoPropria = await idDoBanco(`SELECT CODIGO id FROM ${T('publico', 'cad_pgru')} WHERE NOME = 'Produção própria' LIMIT 1`);

  const produto = {};
  for (const p of PRODUTOS) produto[p[0]] = await garantirProduto(grupo, p);
  produto[SEM_ROTEIRO[0]] = await garantirProduto(producaoPropria || grupo, SEM_ROTEIRO);
  const refs = Object.fromEntries((await u.sql(`SELECT NUM_ORIGINAL ref, CODIGO id FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL IN (?)`,
    [[...new Set(Object.values(ESTRUTURA).flat().map(([r]) => r))]])).map((l) => [l.ref, Number(l.id)]));
  const ids = Object.values(produto);
  await u.sql(`DELETE FROM ${T('publico', 'com_prod')} WHERE PRODUTO IN (?)`, [ids]);
  await u.inserir('publico', 'com_prod', Object.entries(ESTRUTURA).flatMap(([chave, itens]) => itens.filter(([r]) => refs[r])
    .map(([r, qtd], i) => ({ PRODUTO: produto[chave], SEQ: i + 1, SUBPRODUTO: refs[r], QUANTIDADE: qtd, PERDA: 0, ORIGEM: 'ESTRUTURA' }))));

  // Roteiros pela API (histórico real): do grupo (1 padrão e 2 alternativo) e próprios da janela e da porta de enrolar
  const criar = (corpo) => u.api('POST', '/operacoes/', corpo);
  const g1 = await criar({ tipo: 'G', grupo_id: grupo, roteiro: 1, setor_id: 1, etapas: ROTEIRO_GRUPO_1.map(etapa) });
  const g2 = await criar({ tipo: 'G', grupo_id: grupo, roteiro: 2, setor_id: 2, etapas: ROTEIRO_GRUPO_2.map(etapa) });
  await u.api('POST', `/operacoes/${g1.codigo}/padrao`, {});
  // Alteração para o histórico ter um "antes e depois": o setup do corte do roteiro 2 passou de 10 para 15 minutos
  const g2lido = await u.api('GET', `/operacoes/${g2.codigo}`);
  await u.api('PUT', `/operacoes/${g2.codigo}`, { roteiro: 2, setor_id: 2, etapas: g2lido.etapas.map((e, i) => ({ ...e, setup: i === 0 ? '00:15:00' : e.setup })) });
  const janela = await criar({ tipo: 'P', produto_id: produto.JANELA, roteiro: 1, setor_id: 2, etapas: ROTEIRO_JANELA.map(etapa) });
  await u.api('POST', `/operacoes/${janela.codigo}/padrao`, {});
  await criar({ tipo: 'P', produto_id: produto.PORTA_ENROLAR, roteiro: 2, setor_id: 2, etapas: ROTEIRO_ENROLAR.map(etapa) });
  await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET ROTEIRO_PADRAO = NULL WHERE CODIGO = ?`, [produto.PORTA_ENROLAR]);

  // OPs pela API (empresa do login): porta de abrir pelo padrão do grupo (fica em aberto), vitrô com o roteiro 2 do
  // grupo escolhido na tela e janela pelo roteiro próprio (as duas encerradas, como se a produção já tivesse terminado)
  const gerarOp = async (chave, quantidade, extra = {}) => {
    const r = await u.api('POST', '/prod_engenharia/gerar_op', { pedidoId: null, produtos: [{ produtoId: produto[chave], quantidade, ...extra }] });
    return r.data[0];
  };
  const opPorta = await gerarOp('PORTA_ABRIR', 4);
  const opVitro = await gerarOp('VITRO', 10, { roteiro_id: g2.codigo });
  const opJanela = await gerarOp('JANELA', 6);
  for (const op of [opVitro, opJanela]) {
    await u.sql(`UPDATE ${T('producao', 'producoes')} SET SITUACAO = 'E', TERMINO = DATE_ADD(INICIO, INTERVAL 1 DAY) WHERE CODIGO = ?`, [op.producaoId]);
    await u.sql(`UPDATE ${T('producao', 'operacao_producao')} SET SITUACAO = 'FINALIZADA' WHERE PRODUCAO = ?`, [op.producaoId]);
    await u.sql(`UPDATE ${T('producao', 'apontamento')} SET SITUACAO = 'FINALIZADO' WHERE PRODUCAO = ?`, [op.producaoId]);
  }

  const resumo = { grupo, produtos: produto, roteiros: { grupo_1: g1.codigo, grupo_2: g2.codigo, janela: janela.codigo }, ops: { porta: opPorta.producaoId, vitro: opVitro.producaoId, janela: opJanela.producaoId } };
  if (ctx && ctx.contagem) ctx.contagem['Roteiros por grupo'] = `grupo ${GRUPO}: 2 roteiros do grupo, 2 de produto, 3 OPs`;
  return resumo;
}

module.exports = { gerar };

if (require.main === module) {
  gerar().then((r) => console.log('Roteiro por grupo:', JSON.stringify(r))).then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
