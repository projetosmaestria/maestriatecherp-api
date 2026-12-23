// Compras / Estoque > Lotes e séries (rotina única de estoque com lotes, services/estoque/lotes.js):
// - Parâmetros do sistema: controle por lote e série (CONTR_LOTE_SERIE = 'A');
// - quatro produtos novos com "Controla lote/série": tinta com lote vencido, lote a vencer em 15 dias e lote longo;
//   argamassa com lote sem validade; rejunte com lote a vencer e uma divergência (saldo do produto × soma dos lotes);
//   furadeira controlada por série (uma unidade por série);
// - notas de entrada e de saída lançadas PELA API (POST /faturamentos), que cria os lotes e grava os saldos por lote;
// - uma tentativa de saída acima do saldo do lote (a API recusa com 422; nada é gravado);
// - etapa 3: solicitação de transferência com lotes pela API (POST /movinterno/transferencia, fica em aberto), uma
//   transferência efetuada e um acerto com lote como o SAX desktop (pela rotina única de estoque) e uma venda com o
//   rastro da NF-e preenchido pelo lote (INFORMAR_RASTREABILIDADE_VENDAS ligado só durante a gravação);
// - etapa 5: produto acabado com lote (kit de pintura) com estrutura de tinta e rejunte (com lote); uma ordem de
//   produção encerrada PELA API (primeiro sem os lotes do acabado: 422 com os lotes pedidos; depois com eles, e os
//   componentes pela escolha automática FIFO), outra em aberto para a tela; um lote de montagem com o componente
//   separado como o desktop e finalizado PELA API com o lote do kit, e outro em aberto.
// Reexecutável (os produtos e as notas só são criados quando ainda não existem):
//   node demo/dados/lotes_series.js
const u = require('./util');

const PRODUTOS = [
  { chave: 'tinta', descricao: 'Tinta acrílica fosca branco neve 18 L (lote)', sigla: 'GL', unidade: 'Galão', fracionavel: 'N', custo: 289.9 },
  { chave: 'argamassa', descricao: 'Argamassa AC-III cinza 20 kg (lote)', sigla: 'SC', unidade: 'Saco', fracionavel: 'N', custo: 32.5 },
  { chave: 'rejunte', descricao: 'Rejunte flexível cinza platina 1 kg (lote)', sigla: 'UN', unidade: 'Unidade', fracionavel: 'N', custo: 14.9 },
  { chave: 'furadeira', descricao: 'Furadeira de impacto 650 W 127 V (série)', sigla: 'UN', unidade: 'Unidade', fracionavel: 'N', custo: 219 },
];

async function criarProduto(p) {
  const T = u.T;
  const [ja] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO = ?`, [p.descricao]);
  if (ja) return ja.CODIGO;
  // Copia o cadastro do produto 14 (tipo mercadoria) e liga o controle de lote/série
  const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME <> 'CODIGO' ORDER BY ORDINAL_POSITION`, [`${u.PREFIXO}_publico`])).map((l) => l.c);
  const fixos = { DESCRICAO: p.descricao, DESCR_REDUZ: p.descricao.slice(0, 50), CONTR_LOTE_SERIE: 'S', NUM_ORIGINAL: '', NUM_FABRICANTE: '', CUSTO_MEDIO: p.custo, ULT_CUSTO: p.custo, ATIVO: 'S', BLOQ_RECALC: 'N' };
  const r = await u.sql(`INSERT INTO ${T('publico', 'cad_prod')} (${cols.map((c) => `\`${c}\``).join(', ')})
    SELECT ${cols.map((c) => (fixos[c] !== undefined ? '?' : `\`${c}\``)).join(', ')} FROM ${T('publico', 'cad_prod')} WHERE CODIGO = 14`,
  cols.filter((c) => fixos[c] !== undefined).map((c) => fixos[c]));
  const codigo = r.insertId;
  await u.inserir('publico', 'unid_prod', [{ PRODUTO: codigo, ITEM: 1, DESCRICAO: p.unidade, SIGLA: p.sigla, FATOR_VAL: 1, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: p.fracionavel }]);
  await u.sql(`INSERT IGNORE INTO ${T('publico', 'prod_tabprecos')} (PRODUTO, TABELA, PRECO, LBV, LBC)
    SELECT ?, TABELA, ROUND(? * 1.6, 2), LBV, LBC FROM ${T('publico', 'prod_tabprecos')} WHERE PRODUTO = 14`, [codigo, p.custo]).catch(() => null);
  return codigo;
}

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET CONTR_LOTE_SERIE = 'A'`);
  const cod = {};
  for (const p of PRODUTOS) cod[p.chave] = await criarProduto(p);

  const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`);
  const unidade = async (p) => (await u.sql(`SELECT CODIGO FROM ${T('publico', 'unid_prod')} WHERE PRODUTO = ? ORDER BY ITEM LIMIT 1`, [p]))[0].CODIGO;
  const item = async (p, quantidade, valor, lotes) => ({ produto_id: cod[p], quantidade, valor_unitario: valor, valor_desconto: 0, cfop: '1.102', unidade_id: await unidade(cod[p]), lotes });
  const [jaNotas] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'mvto_lotes_series')} WHERE ENT_SAI = 'E'`);
  if (!Number(jaNotas.qtd)) {
    const entrada = { filial: 1, serie: serie.CODIGO, transacao: 2, cli_for: 'F', setor_id: 1, vendedor_id: 1, contas_pagar: [] };

    // Tintas Aurora (fornecedor 3): tinta em três lotes e rejunte
    await u.api('POST', '/faturamentos', {
      ...entrada, codigo_cli_for: 3, dt_saida_entrada: u.dia(-60), observacoes: 'Demonstração: compra com lotes (tinta e rejunte)',
      contas_pagar: [{ valor: 4300, vencimento: u.dia(-30) }],
      itens: [
        await item('tinta', 14, 289.9, [
          { lote: 'TA-2409', fabricacao: u.dia(-400), validade: u.dia(-20), quantidade: 4 },
          { lote: 'TA-2505', fabricacao: u.dia(-170), validade: u.dia(15), quantidade: 6 },
          { lote: 'TA-2610', fabricacao: u.dia(-30), validade: u.dia(700), quantidade: 4 },
        ]),
        await item('rejunte', 20, 14.9, [{ lote: 'RJ-118', fabricacao: u.dia(-90), validade: u.dia(10), quantidade: 20 }]),
      ],
    });
    // Cimentex (fornecedor 1): argamassa com lote sem validade
    await u.api('POST', '/faturamentos', {
      ...entrada, codigo_cli_for: 1, dt_saida_entrada: u.dia(-45), observacoes: 'Demonstração: compra de argamassa (lote sem validade)',
      contas_pagar: [{ valor: 1300, vencimento: u.dia(-15) }],
      itens: [await item('argamassa', 40, 32.5, [{ lote: 'AC3-7781', quantidade: 25 }, { lote: 'AC3-7790', quantidade: 15 }])],
    });
    // Furadeiras: três séries
    await u.api('POST', '/faturamentos', {
      ...entrada, codigo_cli_for: 2, dt_saida_entrada: u.dia(-30), observacoes: 'Demonstração: compra de furadeiras (série)',
      contas_pagar: [{ valor: 657, vencimento: u.dia(0) }],
      itens: [await item('furadeira', 3, 219, ['FX650-0001', 'FX650-0002', 'FX650-0003'].map((s) => ({ serie: s, quantidade: 1 })))],
    });
  }

  const [jaSaidas] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'mvto_lotes_series')} WHERE ENT_SAI = 'S'`);
  if (!Number(jaSaidas.qtd)) {

    // Venda para a cliente 1: sai do lote vencido (aviso, sem bloqueio), da argamassa e uma furadeira
    // A nota pela API só copia o endereço do fornecedor: o da cliente vai no corpo
    const [cli] = await u.sql(`SELECT ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CIDADE, ESTADO, CEP FROM ${T('publico', 'cad_clie')} WHERE CODIGO = 1`);
    const saida = {
      filial: 1, serie: serie.CODIGO, transacao: 1, cli_for: 'C', codigo_cli_for: 1, setor_id: 1, vendedor_id: 1, contas_pagar: [],
      endereco_cli_for: cli.ENDERECO, numero_cli_for: cli.NUMERO, complemento_cli_for: cli.COMPLEMENTO, bairro_cli_for: cli.BAIRRO,
      cidade_cli_for: cli.CIDADE, estado_cli_for: cli.ESTADO, cep_cli_for: cli.CEP || '00000-000',
    };
    const lote = async (p, nome) => (await u.sql(`SELECT CODIGO FROM ${T('publico', 'lotes_series')} WHERE PRODUTO = ? AND (LOTE = ? OR SERIE = ?)`, [cod[p], nome, nome]))[0].CODIGO;
    await u.api('POST', '/faturamentos', {
      ...saida, dt_saida_entrada: u.dia(-5), observacoes: 'Demonstração: venda com lotes e série',
      itens: [
        { ...(await item('tinta', 3, 459.9, [{ lote_serie_id: await lote('tinta', 'TA-2409'), quantidade: 2 }, { lote_serie_id: await lote('tinta', 'TA-2505'), quantidade: 1 }])), cfop: '5.102' },
        { ...(await item('argamassa', 10, 52, [{ lote_serie_id: await lote('argamassa', 'AC3-7781'), quantidade: 10 }])), cfop: '5.102' },
        { ...(await item('furadeira', 1, 349, [{ lote_serie_id: await lote('furadeira', 'FX650-0002'), quantidade: 1 }])), cfop: '5.102' },
      ],
    });

    // Saída acima do saldo do lote: a API recusa (422) e não grava nada
    const antes = u.falhas.length;
    await u.api('POST', '/faturamentos', {
      ...saida, dt_saida_entrada: u.dia(-1), observacoes: 'Demonstração: saída acima do saldo do lote (recusada)',
      itens: [{ ...(await item('rejunte', 25, 22, [{ lote_serie_id: await lote('rejunte', 'RJ-118'), quantidade: 25 }])), cfop: '5.102' }],
    }, { tolerar: true });
    if (u.falhas.length > antes && /422/.test(u.falhas[u.falhas.length - 1])) u.falhas.pop();
    else ctx.avisos && ctx.avisos.push('Lotes e séries: a saída acima do saldo do lote deveria ter sido recusada (422).');

    // Divergência como as do desktop (transferência sem lotes): 2 unidades do rejunte no setor 2 sem nenhum lote
    // (o gerador do demo grava direto no banco, fora da rotina, só para mostrar o caso na tela)
    await u.sql(`INSERT INTO ${T('principal', 'prod_setor')} (SETOR, PRODUTO, LIG_COD_REFERENCIA, ESTOQUE, LOCAL_PRODUTO, ID_UNID_PROD, FATOR_QTDE)
      VALUES (2, ?, 0, 2, '', ?, 1) ON DUPLICATE KEY UPDATE ESTOQUE = ESTOQUE + 2`, [cod.rejunte, await unidade(cod.rejunte)]);
  }

  await etapa3(cod, serie, unidade);
  await etapa5(cod, ctx);

  const [qtd] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'lotes_series')}`);
  if (ctx.contagem) ctx.contagem['Lotes e séries'] = qtd.qtd;
  return qtd.qtd;
}

/**
 * Roda a rotina única de estoque (services/estoque/movimento.js) neste processo, numa transação do banco demo:
 * usada para o que o SAX desktop grava e o SAX Web ainda não tem tela (efetuar a transferência, acerto de estoque).
 */
async function comRotina(fn) {
  process.env.MULTI_EMPRESA = 'N';
  process.env.DB_PREFIX = u.PREFIXO;
  const Sequelize = require('sequelize');
  const seq = new Sequelize(`${u.PREFIXO}_principal`, process.env.DB_USER, process.env.DB_PASSWORD, {
    host: process.env.DEMO_DB_HOST || '127.0.0.1', port: process.env.DEMO_DB_PORT || '3307', dialect: 'mysql', logging: false,
  });
  try {
    const estoque = require('../../services/estoque/movimento');
    return await seq.transaction((transaction) => fn(estoque, { transaction, origem: 'API', observacao: 'Demonstração (gerador do demo)' }));
  } finally {
    await new Promise((r) => setTimeout(r, 300)); // aviso às integrações depois do commit
    await seq.close();
  }
}

async function etapa3(cod, serie, unidade) {
  const T = u.T;
  const lote = async (p, nome) => (await u.sql(`SELECT CODIGO FROM ${T('publico', 'lotes_series')} WHERE PRODUTO = ? AND (LOTE = ? OR SERIE = ?)`, [cod[p], nome, nome]))[0].CODIGO;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'movinterno')} WHERE HISTORICO LIKE 'Demonstração: transferência com lotes%'`);
  if (!Number(ja.qtd)) {
    // 1. Solicitação em aberto: rejunte do lote RJ-118, Loja → Depósito central (o SAX desktop efetua pelos lotes escolhidos)
    await u.api('POST', '/movinterno/transferencia', {
      origemSetorId: 1, destinoSetorId: 2, historico: 'Demonstração: transferência com lotes (em aberto, efetuar no SAX desktop)',
      itens: [{ produto_id: cod.rejunte, quantidade: 5, unidade: 'UN', lotes: [{ lote_serie_id: await lote('rejunte', 'RJ-118'), quantidade: 5 }] }],
    });

    // 2. Transferência efetuada: tinta do lote TA-2610 da Loja para o Mostruário. Criada pela API com o lote e efetuada
    //    como o desktop (TransferenciaEntreSetores.pas): saída na origem e entrada no destino, TIPO T com a mesma chave/item
    const r = await u.api('POST', '/movinterno/transferencia', {
      origemSetorId: 1, destinoSetorId: 3, historico: 'Demonstração: transferência com lotes (efetuada)',
      itens: [{ produto_id: cod.tinta, quantidade: 2, unidade: 'GL', lotes: [{ lote_serie_id: await lote('tinta', 'TA-2610'), quantidade: 2 }] }],
    });
    const codigo = Number(r.codigo);
    const escolhidos = await u.sql(`SELECT LOTE_SERIE, QUANTIDADE FROM ${T('principal', 'lotes_series_movint')} WHERE CODIGO = ?`, [codigo]);
    const lotes = escolhidos.map((l) => ({ loteSerie: l.LOTE_SERIE, quantidade: Number(l.QUANTIDADE) }));
    await comRotina(async (estoque, opcoes) => {
      const base = { chave: codigo, item: 1, tipo: 'T', produto: cod.tinta, quantidade: 2, unidade: 'GL', dia: u.dia(-3), lotes, documento: { tipo: 'TRANSFERENCIA', chave: codigo, item: 1 } };
      await estoque.movimentar({ ...base, entSai: 'S', setor: 1 }, opcoes);
      await estoque.movimentar({ ...base, entSai: 'E', setor: 3 }, opcoes);
    });
    await u.sql(`UPDATE ${T('principal', 'movinterno')} SET SITUACAO = 'E', DATA_EFETUACAO = ?, RESPONSAVEL = 1 WHERE CODIGO = ?`, [u.dia(-3), codigo]);

    // 3. Acerto de estoque com lote (CADACERTOS.pas: TIPO A, CHAVE 0, ITEM sequencial): entrada de 3 sacos no lote AC3-7790
    const [{ item }] = await u.sql(`SELECT COALESCE(MAX(ITEM), 0) + 1 item FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO = 0 AND TIPO = 'A'`);
    await comRotina((estoque, opcoes) => estoque.movimentar({
      chave: 0, item: Number(item), tipo: 'A', entSai: 'E', produto: cod.argamassa, setor: 1, quantidade: 3, unidade: 'SC', dia: u.dia(-2),
      lotes: [{ loteSerie: 0, lote: 'AC3-7790', quantidade: 3 }], documento: { tipo: 'ACERTO', chave: 0, item: Number(item) },
    }, opcoes));
    // Histórico do acerto (ace_hist), como o desktop grava junto do movimento (CADACERTOS.pas: texto + " ENTRADA")
    await u.sql(`INSERT IGNORE INTO ${T('principal', 'ace_hist')} (ITEM, TIPO, HISTORICO, USUARIO, SETOR) VALUES (?, 'A', ?, 1, 1)`,
      [Number(item), 'Demonstração: entrada do lote AC3-7790 encontrado no inventário ENTRADA']);
  }

  // 4. Venda com o rastro da NF-e: rejunte do lote RJ-118 (um lote, com fabricação e validade); o parâmetro
  //    "Informar rastreabilidade nas vendas" fica ligado só durante a gravação
  const [jaRastro] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'mvto_produtos_rastreabilidade')}`);
  if (!Number(jaRastro.qtd)) {
    const [cli] = await u.sql(`SELECT ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CIDADE, ESTADO, CEP FROM ${T('publico', 'cad_clie')} WHERE CODIGO = 2`);
    const [par] = await u.sql(`SELECT INFORMAR_RASTREABILIDADE_VENDAS v FROM ${T('principal', 'parametros')} LIMIT 1`);
    await u.sql(`UPDATE ${T('principal', 'parametros')} SET INFORMAR_RASTREABILIDADE_VENDAS = 'S'`);
    try {
      await u.api('POST', '/faturamentos', {
        filial: 1, serie: serie.CODIGO, transacao: 1, cli_for: 'C', codigo_cli_for: 2, setor_id: 1, vendedor_id: 1, contas_pagar: [],
        endereco_cli_for: cli.ENDERECO, numero_cli_for: cli.NUMERO, complemento_cli_for: cli.COMPLEMENTO, bairro_cli_for: cli.BAIRRO,
        cidade_cli_for: cli.CIDADE, estado_cli_for: cli.ESTADO, cep_cli_for: cli.CEP || '00000-000',
        dt_saida_entrada: u.dia(-1), observacoes: 'Demonstração: venda com lote e rastro da NF-e',
        itens: [{ produto_id: cod.rejunte, quantidade: 4, valor_unitario: 22, valor_desconto: 0, cfop: '5.102', unidade_id: await unidade(cod.rejunte),
          lotes: [{ lote_serie_id: await lote('rejunte', 'RJ-118'), quantidade: 4 }] }],
      });
    } finally {
      await u.sql(`UPDATE ${T('principal', 'parametros')} SET INFORMAR_RASTREABILIDADE_VENDAS = ?`, [(par && par.v) || 'N']);
    }
  }
}

async function etapa5(cod, ctx = {}) {
  const T = u.T;
  cod.kit = await criarProduto({ chave: 'kit', descricao: 'Kit pintura de fachada (lote)', sigla: 'KIT', unidade: 'Kit', fracionavel: 'N', custo: 360 });
  const [estr] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'com_prod')} WHERE PRODUTO = ?`, [cod.kit]);
  if (!Number(estr.qtd)) {
    await u.inserir('publico', 'com_prod', [{ PRODUTO: cod.kit, SEQ: 1, SUBPRODUTO: cod.tinta, QUANTIDADE: 1 }, { PRODUTO: cod.kit, SEQ: 2, SUBPRODUTO: cod.rejunte, QUANTIDADE: 2 }]);
  }
  // Roteiro do kit: cópia do roteiro da grade de proteção (PCP-08)
  const [rot] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('producao', 'operacoes')} WHERE COD_PRODUTO = ?`, [cod.kit]);
  if (!Number(rot.qtd)) {
    const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'operacoes' AND COLUMN_NAME NOT IN ('CODIGO', 'COD_PRODUTO') ORDER BY ORDINAL_POSITION`, [`${u.PREFIXO}_producao`])).map((l) => `\`${l.c}\``);
    await u.sql(`INSERT INTO ${T('producao', 'operacoes')} (COD_PRODUTO, ${cols.join(', ')}) SELECT ?, ${cols.join(', ')} FROM ${T('producao', 'operacoes')}
      WHERE COD_PRODUTO = (SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = 'PCP-08' LIMIT 1) AND ROTEIRO = 1`, [cod.kit]);
  }
  const [opKit] = await u.sql(`SELECT o.CODIGO c, (SELECT COUNT(*) FROM ${T('producao', 'itemoperacao')} i WHERE i.OPERACAO = o.CODIGO) etapas
    FROM ${T('producao', 'operacoes')} o WHERE o.COD_PRODUTO = ? AND o.ROTEIRO = 1 LIMIT 1`, [cod.kit]);
  if (opKit && !Number(opKit.etapas)) {
    const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'itemoperacao' AND COLUMN_NAME NOT IN ('CODIGO', 'OPERACAO') ORDER BY ORDINAL_POSITION`, [`${u.PREFIXO}_producao`])).map((l) => `\`${l.c}\``);
    await u.sql(`INSERT INTO ${T('producao', 'itemoperacao')} (OPERACAO, ${cols.join(', ')}) SELECT ?, ${cols.join(', ')} FROM ${T('producao', 'itemoperacao')}
      WHERE OPERACAO = (SELECT o.CODIGO FROM ${T('producao', 'operacoes')} o JOIN ${T('publico', 'cad_prod')} p ON p.CODIGO = o.COD_PRODUTO WHERE p.NUM_ORIGINAL = 'PCP-08' AND o.ROTEIRO = 1 LIMIT 1)`, [opKit.c]);
  }
  const dia = (n, h) => `${u.dia(n)} ${h}`;
  const [jaOp] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('producao', 'producoes')} WHERE PRODUTO = ?`, [cod.kit]);
  if (!Number(jaOp.qtd)) {
    const comps = [{ produto: cod.tinta, quantidade: 1, setor: 1 }, { produto: cod.rejunte, quantidade: 2, setor: 1 }];
    // 1. OP encerrada pela API
    const a = await u.api('POST', '/ordens_producao', { produto: cod.kit, quantidade: 1, inicio: dia(-2, '08:00'), lote: 'L-KIT-01', observacoes: 'Demonstração: ordem com lotes (encerrada pelo SAX Web).', componentes: comps });
    await u.sql(`UPDATE ${T('producao', 'apontamento')} SET SITUACAO = 'FINALIZADO' WHERE PRODUCAO = ?`, [a.codigo]);
    await u.sql(`UPDATE ${T('producao', 'operacao_producao')} SET SITUACAO = 'FINALIZADA' WHERE PRODUCAO = ?`, [a.codigo]);
    const prev = await u.api('GET', `/ordens_producao/${a.codigo}/encerramento`);
    const corpo = { setor_acabado: 1, alterar_custo_medio: false, componentes: prev.componentes.map((c) => ({ item: c.item, produto: c.produto, utilizado: c.previsto, perdido: 0, setor: c.setor || 1 })) };
    const antes = u.falhas.length;
    await u.api('POST', `/ordens_producao/${a.codigo}/encerrar`, corpo, { tolerar: true });
    if (u.falhas.length > antes && /422/.test(u.falhas[u.falhas.length - 1])) u.falhas.pop();
    else if (ctx.avisos) ctx.avisos.push('Lotes e séries: o encerramento sem os lotes do produto acabado deveria ter sido recusado (422).');
    await u.api('POST', `/ordens_producao/${a.codigo}/encerrar`, { ...corpo, lotes_acabado: [{ lote: 'KIT-2611', fabricacao: u.dia(-1), validade: u.dia(365), quantidade: 1 }] });
    // 2. OP em aberto (para a tela de encerramento com os lotes)
    await u.api('POST', '/ordens_producao', { produto: cod.kit, quantidade: 1, inicio: dia(1, '08:00'), lote: 'L-KIT-02', observacoes: 'Demonstração: ordem com lotes (em aberto).', componentes: comps });
  }

  // Lotes de montagem do kit: separação do componente tinta como o desktop (SeparComp) e finalização pela API
  const [jaLote] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'pro_lote')} WHERE PRODUTO = ?`, [cod.kit]);
  if (!Number(jaLote.qtd)) {
    const [tinta] = await u.sql(`SELECT ls.CODIGO c FROM ${T('publico', 'lotes_series')} ls JOIN ${T('principal', 'lote_serie_setor')} s ON s.LOTE_SERIE = ls.CODIGO AND s.SETOR = 1
      WHERE ls.PRODUTO = ? AND s.ESTOQUE >= 1 ORDER BY ls.CODIGO DESC LIMIT 1`, [cod.tinta]);
    const [rej] = await u.sql(`SELECT ls.CODIGO c FROM ${T('publico', 'lotes_series')} ls JOIN ${T('principal', 'lote_serie_setor')} s ON s.LOTE_SERIE = ls.CODIGO AND s.SETOR = 1
      WHERE ls.PRODUTO = ? AND s.ESTOQUE >= 2 ORDER BY ls.CODIGO LIMIT 1`, [cod.rejunte]);
    const novo = async (dias) => {
      const codigo = await u.inserir('principal', 'cad_lote', [{ DATA_ABERTURA: u.dia(dias), HORA_ABERTURA: '09:00:00', USUARIO: 1, SITUACAO: 'A', ORIGEM: 1 }]);
      await u.inserir('principal', 'pro_lote', [{ LOTE: codigo, ITEM: 1, PRODUTO: cod.kit, QTDE: 1, OBSERVACAO: 'Demonstração: kit com lotes' }]);
      await u.inserir('principal', 'comp_lote', [{ LOTE: codigo, ITEM: 1, SEQ: 1, SUBPRODUTO: cod.tinta, QUANTIDADE: 1, QTDE_SEPARADA: 1 }, { LOTE: codigo, ITEM: 1, SEQ: 2, SUBPRODUTO: cod.rejunte, QUANTIDADE: 2, QTDE_SEPARADA: 0 }]);
      if (tinta) await u.inserir('principal', 'lotes_series_comp_lote', [{ LOTE: codigo, ITEM: 1, SEQ: 1, LOTE_SERIE: tinta.c, QTDE_SEPARADA: 1, QTDE_MONTADA: 0 }]);
      return codigo;
    };
    const fin = await novo(-1);
    // tinta: a separada no lote; rejunte: escolhido na finalização; kit: lote novo
    await u.api('POST', `/lote_montagem/${fin}/efetivar`, { lotes: [
      { tipo: 'P', item: 1, lotes: [{ lote: 'KIT-2611-M', validade: u.dia(365), quantidade: 1 }] },
      ...(rej ? [{ tipo: 'PU', item: 1, seq: 2, lotes: [{ lote_serie_id: rej.c, quantidade: 2 }] }] : []),
    ] });
    await novo(0);
  }
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const qtd = await gerar({ contagem: {}, avisos: [] });
    console.log(`Lotes e séries: ${qtd} lote(s)/série(s) no demo.`);
    if (u.falhas.length) u.falhas.forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, PRODUTOS, comRotina };
