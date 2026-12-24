// Compras e Estoque > Montagem > Necessidades de montagem (tela nova; API /necessidade_montagem): 5 produtos acabados
// FICTÍCIOS (referência NMO-01 a NMO-05, tipo 7; o NMO-04 e o NMO-05 sem estrutura) e pedidos de venda no Depósito (setor 2) com os casos
// da proposta (docs/necessidade_montagem/):
//   NMO-01 Painel de comando: estoque 2 consumido pelo pedido de previsão mais antiga; o segundo pedido já tem 2 em um
//          lote aberto (pedido + item), feito pela API; um orçamento em aberto e um pedido na Loja (setor 1);
//   NMO-02 Bancada hidráulica: item com composição personalizada no pedido (comp_orca);
//   NMO-03 Luminária de jardim: estoque 5 com mínimo 2, pedido faturado em parte (6 − 2) e sem previsão;
//   NMO-04 Suporte de parede: sem composição, em pedido de pronta entrega com a previsão vencida e ID interna;
//   NMO-05 Sistema de iluminação: o produto montado do "Criar Montagem". O pedido G tem os componentes livres para marcar
//          na tela (com "Todos os tipos" de produto) e o pedido H já tem um lote de "Criar Montagem" em aberto, com um
//          item a mais que fica no pedido. Finalizar esse lote troca os itens do pedido H pelo NMO-05.
// Números esperados no Depósito (com estoque e montagens): pedido A/1 necessidade 1, pedido B/1 2 (2 já em lote),
// A/2 2, C/1 1. A Carla (2) só consulta (335.01). Pedidos e saldos vão direto no banco (o demo fica fora da regra da
// rotina única de estoque); o lote é gravado pela API. Reexecutável: apaga os pedidos (marca demo:necessidade_montagem)
// e os lotes abertos com os produtos NMO e mantém os produtos.
//   node demo/dados/necessidade_montagem.js
const u = require('./util');

const MARCA = 'demo:necessidade_montagem';

// [ref, descrição, grupo, preço, mínimo, estoque no Depósito, estrutura [[subproduto, quantidade por unidade]]]
const PRODUTOS = [
  ['NMO-01', 'Painel de comando elétrico montado', 6, 890, 0, 2, [[15, 2], [16, 1], [79, 4], [80, 3]]],
  ['NMO-02', 'Bancada hidráulica de teste montada', 3, 1450, 0, 0, [[11, 4], [12, 1], [106, 0.5]]],
  ['NMO-03', 'Luminária de jardim montada com 2 refletores', 20, 320, 2, 5, [[40, 2], [14, 1], [17, 1]]],
  ['NMO-04', 'Suporte de parede para painel montado', 6, 95, 0, 0, []],
  ['NMO-05', 'Sistema de iluminação completo', 20, 0.01, 0, 0, []],
];

async function limpar() {
  const T = u.T;
  const produtos = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL LIKE 'NMO-%'`)).map((l) => l.c);
  const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.c);
  if (produtos.length) {
    // Lotes com os produtos NMO (os do gerador e os gravados pela tela nos testes): só os abertos e sem produção
    const lotes = (await u.sql(`SELECT DISTINCT pl.LOTE c FROM ${T('principal', 'pro_lote')} pl JOIN ${T('principal', 'cad_lote')} l ON l.CODIGO = pl.LOTE
      WHERE pl.PRODUTO IN (?) AND l.SITUACAO = 'A'`, [produtos])).map((l) => l.c);
    for (const lote of lotes) {
      for (const t of ['lotes_series_comp_lote', 'lotes_series_lote', 'comp_lote', 'pro_lote', 'resp_lote']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE LOTE = ?`, [lote]);
      await u.sql(`DELETE FROM ${T('principal', 'cad_lote')} WHERE CODIGO = ?`, [lote]);
      await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'cad_lote' AND REGISTRO_ID = ?`, [String(lote)]).catch(() => {});
    }
    await u.sql(`DELETE FROM ${T('principal', 'prod_setor')} WHERE PRODUTO IN (?)`, [produtos]);
  }
  if (pedidos.length) {
    for (const t of ['comp_orca', 'pro_orca']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?)`, [pedidos]);
  }
  return produtos;
}

async function unidade(sigla) {
  const [l] = await u.sql(`SELECT CODIGO c FROM ${u.T('publico', 'cad_unid')} WHERE SIGLA = ? LIMIT 1`, [sigla]);
  return l ? l.c : 1;
}

/** Produto da referência (cria pela API se ainda não existe), acabado (tipo 7), com a estrutura. */
async function produto([ref, descricao, grupo, preco, minimo, , estrutura]) {
  const T = u.T;
  let [existe] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = ?`, [ref]);
  let cod = existe ? existe.c : 0;
  if (!cod) {
    const [m] = await u.sql(`SELECT CATEGORIA, CLASS_FISCAL FROM ${T('publico', 'cad_prod')} WHERE CLASS_FISCAL > 0 ORDER BY CODIGO LIMIT 1`);
    cod = u.idDe(await u.api('POST', '/produto', {
      descricao, descr_reduz: descricao.slice(0, 60), tipo: 7, ativo: 'S', grupo, subgrupo: 0, marca: 0, categoria: (m && m.CATEGORIA) || 0, class_fiscal: (m && m.CLASS_FISCAL) || 0,
      num_fabricante: `7895560${ref.replace(/\D/g, '').padStart(6, '0')}`, num_original: ref, origem: '0', estoque_min: 0, estoque_max: 0, mov_saldo: 'S', peso: 1,
      unidades: [{ codunid: await unidade('UN'), fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel: 'N' }],
      precos: [{ tabela: 1, preco }, { tabela: 2, preco: Number((preco * 0.9).toFixed(2)) }],
    }));
  }
  if (!cod) return 0;
  await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET TIPO = 7, ESTOQUE_MIN = ?, CONTR_LOTE_SERIE = 'N' WHERE CODIGO = ?`, [minimo, cod]);
  await u.sql(`DELETE FROM ${T('publico', 'com_prod')} WHERE PRODUTO = ?`, [cod]);
  if (estrutura.length) await u.inserir('publico', 'com_prod', estrutura.map(([sub, qtd], i) => ({ PRODUTO: cod, SEQ: i + 1, SUBPRODUTO: sub, QUANTIDADE: qtd })));
  return cod;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await limpar();
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, '335.01')`);

  const cod = {};
  for (const p of PRODUTOS) {
    const c = await produto(p);
    if (!c) { ctx.avisos && ctx.avisos.push(`Necessidades de montagem: não foi possível criar o produto ${p[0]}.`); continue; }
    cod[p[0]] = c;
    await u.sql(`INSERT INTO ${T('principal', 'prod_setor')} (SETOR, PRODUTO, LIG_COD_REFERENCIA, ESTOQUE, FATOR_QTDE, LOCAL_PRODUTO) VALUES (2, ?, 0, ?, 1, '')
        ON DUPLICATE KEY UPDATE ESTOQUE = VALUES(ESTOQUE), FATOR_QTDE = 1`, [c, p[5]]);
  }
  if (Object.keys(cod).length < PRODUTOS.length) return 'produtos incompletos';
  const preco = Object.fromEntries(PRODUTOS.map((p) => [p[0], p[3]]));

  // [chave, cliente, setor, situação, previsão (dias; null = sem), destacado, itens [[ref, quantidade, faturado]], composição personalizada {seq: [[sub, total]]}, outros campos do pedido]
  const PEDIDOS = [
    ['A', 2, 2, 'AI', 3, 'S', [['NMO-01', 3, 0], ['NMO-02', 2, 0]], { 2: [[11, 10], [12, 2], [127, 2]] }],
    ['B', 4, 2, 'AI', 7, 'N', [['NMO-01', 4, 0]], {}],
    ['C', 1, 2, 'FP', null, 'N', [['NMO-03', 6, 2]], {}],
    ['D', 3, 2, 'EA', 10, 'N', [['NMO-01', 1, 0]], {}],
    ['E', 5, 1, 'AI', 5, 'N', [['NMO-01', 1, 0]], {}],
    ['F', 6, 2, 'AI', -2, 'N', [['NMO-04', 5, 0]], {}, { PRONTA_ENTREGA: 'S', ID_INTERNA: 'OBRA-27' }],
  ];
  const pedidos = {};
  for (const [chave, cliente, setor, situacao, previsao, destacar, itens, comp, extras = {}] of PEDIDOS) {
    const total = itens.reduce((t, [ref, q]) => t + q * preco[ref], 0);
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '1', FILIAL = 1, CLIENTE = ?, VENDEDOR = 2, SITUACAO = ?, STATUS = 0,
        DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_APROV = ?, PREVISAO_ENTREGA = ?, DESTACAR = ?, TOTAL_PRODUTOS = ?, TOTAL_GERAL = ?, VAL_PROD_MANIP = ?,
        SIT_SEPAR = 'N', OBSERVACOES = ?, OBSERVACOES2 = '', SETOR = ?, LIG_ID_USUARIO = 2`,
      [cliente, situacao, u.dia(-4), u.dia(-4), situacao === 'EA' ? '0000-00-00' : u.dia(-4), previsao === null ? '0000-00-00' : u.dia(previsao), destacar, total, total, total, MARCA, setor]);
    pedidos[chave] = r.insertId;
    if (Object.keys(extras).length) await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET ? WHERE CODIGO = ?`, [extras, r.insertId]);
    await u.inserir('principal', 'pro_orca', itens.map(([ref, q, fat], i) => ({
      ORCAMENTO: r.insertId, SEQUENCIA: i + 1, PRODUTO: cod[ref], UNIDADE: 'UN', ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1, QUANTIDADE: q, UNITARIO: preco[ref],
      UNIT_ORIG: preco[ref], PRECO_TABELA: preco[ref], DESCONTO: 0, TOTAL_LIQ: q * preco[ref], APROVADO: 'A', QTDE_MOV: fat, QTDE_SEPARADA: 0,
    })));
    for (const [seq, lista] of Object.entries(comp)) {
      await u.inserir('principal', 'comp_orca', lista.map(([sub, qtd], i) => ({ ORCAMENTO: r.insertId, SEQUENCIA: Number(seq), SEQ: i + 1, SUBPRODUTO: sub, QUANTIDADE: qtd })));
    }
  }

  // Lote aberto no Depósito com 2 do painel para o item 1 do pedido B (pela API: composição e histórico reais)
  const lote = await u.api('POST', '/lote_montagem', {
    setor: 2, responsaveis: [3],
    produtos: [{ produto: cod['NMO-01'], quantidade: 2, pedido: pedidos.B, sequencia: 1, observacao: 'Painéis da obra do pedido' }],
  }, { tolerar: true });

  // "Criar Montagem": [produto do catálogo demo, quantidade, unitário, unidade]
  const itensMontagem = [[14, 2, 89.9, 'RL'], [15, 4, 24.5, 'UN'], [16, 1, 132, 'UN'], [17, 6, 12.75, 'UN']];
  for (const [chave, cliente] of [['G', 2], ['H', 4]]) {
    const total = Math.round(itensMontagem.reduce((t, [, q, v]) => t + q * v, 0) * 100) / 100;
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '1', FILIAL = 1, CLIENTE = ?, VENDEDOR = 2, SITUACAO = 'AI', STATUS = 0,
        DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_APROV = ?, PREVISAO_ENTREGA = ?, TOTAL_PRODUTOS = ?, TOTAL_GERAL = ?, SIT_SEPAR = 'N', OBSERVACOES = ?, OBSERVACOES2 = '', SETOR = 2, LIG_ID_USUARIO = 2`,
      [cliente, u.dia(-2), u.dia(-2), u.dia(-2), u.dia(8), total, total, MARCA]);
    pedidos[chave] = r.insertId;
    await u.inserir('principal', 'pro_orca', itensMontagem.map(([p, q, v, un], i) => ({
      ORCAMENTO: r.insertId, SEQUENCIA: i + 1, PRODUTO: p, UNIDADE: un, ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1, QUANTIDADE: q, UNITARIO: v, UNIT_ORIG: v, PRECO_TABELA: v,
      DESCONTO: 0, TOTAL_LIQ: Math.round(q * v * 100) / 100, APROVADO: 'A', QTDE_MOV: 0, QTDE_SEPARADA: 0,
    })));
  }
  await u.api('POST', '/necessidade_montagem/criar_montagem', {
    itens: [1, 2, 3].map((s) => `${pedidos.H}:${s}`), produto: cod['NMO-05'], quantidade: 1, setor: 2, observacao: 'Sistema montado do pedido',
  }, { tolerar: true });

  if (ctx.contagem) ctx.contagem['pedidos (necessidades de montagem)'] = Object.keys(pedidos).length;
  return `produtos ${Object.values(cod).join(', ')}; pedidos ${Object.entries(pedidos).map(([k, v]) => `${k} ${v}`).join(', ')}; lote ${lote && lote.codigo ? lote.codigo : '-'}`;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    const resumo = await gerar(ctx);
    console.log(`Necessidades de montagem: ${resumo}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
