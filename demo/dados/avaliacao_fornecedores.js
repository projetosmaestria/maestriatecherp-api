// Compras > Avaliação de fornecedores (IQF; docs/avaliacao_fornecedores.md): liga a avaliação no demo, liga grupos às
// categorias de compra e grava, para 8 fornecedores fictícios já existentes, os pedidos de compra dos últimos 12 meses
// com nota de entrada ligada ao pedido (itens_ped_fatur), conferência do recebimento, devolução, cotações (referência
// de preço), notas de outro fornecedor (referência "último preço pago"), notas manuais e ocorrências. No fim roda o
// recálculo pela API demo (POST /avaliacao_fornecedor/recalcular) e espera terminar. Casos (classe esperada):
//   Brilho Elétrica (4)      A   sempre no prazo, completo, preço ~94% da cotação, um pedido sem previsão, elogio
//   Fixapro (11)             B   um atraso antigo, preço 2% acima da cotação
//   Mãos à Obra (27)         B   serviços; atraso justificado como da empresa, preço 6% acima, uma reclamação
//   Tintas Aurora (3)        C   4 atrasos em 10, entregas parciais, uma devolução, avaria, divergência de preço;
//                                a tinta 3,6 L usa o último preço pago à Norte Paraná (sem cotação)
//   Hidrotec (2)             C   3 atrasos, parciais, item fora do pedido na conferência, não conformidade média
//   Protege EPI (12)         D   muitos atrasos, preço 15% acima, duas avarias
//   Luminar (13)             em observação (só 2 recebimentos)
//   Construmax Atacado (7)   D   indicadores de classe A, mas com ocorrência de FRAUDE (eliminatório)
// Por SQL (movimento de compra não tem endpoint para gravar o histórico). Reexecutável: apaga o que gravou (marca
// demo:avaliacao) e grava de novo; as datas são relativas a hoje.
//   node demo/dados/avaliacao_fornecedores.js [--limpar] [--sem-calculo]
const u = require('./util');

const MARCA = 'demo:avaliacao';
const COMPRADOR = 3; // Rafael Tavares
const RECEBEDOR = 5; // Marcos Antunes
const TRANSACAO_COMPRA = 2; // Compra para revenda
const TRANSACAO_DEVOLUCAO = 11; // Devolução de compra
const FORN_REFERENCIA = 6; // Norte Paraná Distribuidora: notas avulsas (sem pedido) = "último preço pago"
const COTANTES = [6, 14]; // Norte Paraná e Ferragens Âncora respondem as cotações (média = referência)
const COTANTES_SERVICO = [6, 29];

// Grupos ligados às categorias (os demais caem na categoria padrão, Material de consumo)
const GRUPOS = [
  ['Insumo crítico', 'P', [1, 3, 5, 6]], // cimento e argamassa, tubos, fios, disjuntores
  ['Material de consumo', 'P', [10, 12, 18]], // tintas, parafusos, EPI
  ['Serviço', 'S', [1]], // instalação e montagem
];

// Referência de preço pela cotação: [tipo, código, unidade, valor de referência]
const REFERENCIAS = [
  ['P', 68, 'RL', 200], ['P', 72, 'RL', 320], ['P', 81, 'UN', 18], ['P', 106, 'BR', 22], ['P', 107, 'BR', 35],
  ['P', 120, 'CX', 40], ['P', 121, 'CX', 55], ['P', 94, 'PAR', 9], ['P', 100, 'PAR', 85], ['P', 101, 'PAR', 85],
  ['P', 44, 'GL', 280], ['P', 46, 'GL', 280], ['P', 138, 'SC', 38], ['P', 115, 'UN', 7.5], ['P', 116, 'UN', 9.9],
  ['S', 1, 'H', 95], ['S', 2, 'H', 110],
];
const UNIDADE = Object.fromEntries(REFERENCIAS.map(([t, c, un]) => [`${t}:${c}`, un]));
UNIDADE['P:43'] = 'GL';
// Tinta 3,6 L (43): sem cotação; a referência é o último preço pago à Norte Paraná (notas sem pedido)
const NOTAS_REFERENCIA = [[-330, 43, 30, 75], [-160, 43, 24, 76]];

/*
 * Pedidos de cada fornecedor: [dia do pedido, prazo previsto em dias (0 = sem previsão válida: previsão igual ao dia do
 * pedido), dias até a entrega (nota/conferência), itens, extras]. Item: [P|S, código, qtd pedida, preço do pedido,
 * qtd recebida (padrão: a pedida), preço na nota (padrão: o do pedido)]. Extras: conf (conferência do recebimento),
 * avaria (ocorrências AVARIA), fora (FORA_DO_PEDIDO), devolucao (qtd devolvida do 1º item), empresa (justificativa
 * do atraso causado pela empresa), A / C (notas manuais 1–5), ocorrencia.
 */
const FORNECEDORES = [
  { codigo: 4, nome: 'Brilho Elétrica', esperado: 'A', pedidos: [
    [-352, 7, 6, [['P', 68, 10, 188], ['P', 81, 40, 16.9]], { conf: true, A: 5, C: 5 }],
    [-318, 7, 7, [['P', 72, 6, 300], ['P', 81, 30, 16.9]], { conf: true }],
    [-283, 10, 8, [['P', 68, 12, 188]], {}],
    [-248, 7, 5, [['P', 68, 8, 188], ['P', 72, 4, 300]], { conf: true, A: 4 }],
    [-214, 7, 7, [['P', 81, 60, 16.9]], {}],
    [-200, 5, 4, [['P', 94, 50, 8.4]], { conf: true }],
    [-180, 7, 6, [['P', 68, 10, 188], ['P', 81, 25, 16.9]], { conf: true }],
    [-145, 0, 6, [['P', 72, 5, 300]], {}], // sem previsão válida: não conta no prazo
    [-110, 7, 6, [['P', 68, 14, 188]], { conf: true, A: 5 }],
    [-75, 7, 5, [['P', 68, 9, 188], ['P', 81, 40, 16.9]], { conf: true }],
    [-60, 5, 5, [['P', 94, 40, 8.4]], {}],
    [-40, 7, 7, [['P', 72, 6, 300]], { conf: true, C: 5 }],
    [-12, 7, 6, [['P', 68, 12, 188], ['P', 81, 30, 16.9]], { conf: true, A: 5,
      ocorrencia: ['ELOGIO', '', -10, 'Entrega antecipada a pedido do comprador, com os rolos etiquetados por bitola.'] }],
  ] },
  { codigo: 11, nome: 'Fixapro', esperado: 'B', pedidos: [
    [-340, 10, 9, [['P', 120, 20, 40.8], ['P', 121, 10, 56.1]], { conf: true }],
    [-300, 10, 10, [['P', 120, 25, 40.8]], {}],
    [-262, 10, 14, [['P', 121, 15, 56.1]], { conf: true, A: 4 }], // 4 dias de atraso
    [-222, 10, 8, [['P', 120, 20, 40.8], ['P', 121, 12, 56.1]], {}],
    [-182, 10, 9, [['P', 120, 30, 40.8]], { conf: true }],
    [-142, 10, 10, [['P', 121, 10, 56.1]], {}],
    [-102, 10, 9, [['P', 120, 20, 40.8], ['P', 121, 8, 56.1]], { conf: true, C: 4 }],
    [-62, 10, 8, [['P', 120, 24, 40.8]], {}],
    [-22, 10, 9, [['P', 121, 12, 56.1]], { conf: true, A: 4 }],
  ] },
  { codigo: 27, nome: 'Mãos à Obra', esperado: 'B', pedidos: [
    [-330, 15, 12, [['S', 2, 16, 116.6]], { A: 3 }],
    [-280, 15, 14, [['S', 1, 12, 100.7]], {}],
    [-230, 15, 20, [['S', 2, 24, 116.6], ['S', 1, 8, 100.7]], { empresa: 'A obra só foi liberada pela empresa 5 dias depois do prazo combinado.' }],
    [-170, 15, 13, [['S', 1, 10, 100.7]], {}],
    [-120, 15, 15, [['S', 2, 20, 116.6]], { A: 3,
      ocorrencia: ['RECLAMACAO', '', -112, 'Equipe deixou entulho na área de carga e descarga depois da instalação elétrica.'] }],
    [-70, 15, 11, [['S', 2, 12, 116.6]], {}],
    [-25, 15, 12, [['S', 1, 14, 100.7]], {}],
  ] },
  { codigo: 3, nome: 'Tintas Aurora', esperado: 'C', pedidos: [
    [-345, 10, 9, [['P', 44, 12, 273], ['P', 43, 20, 74]], { conf: true }],
    [-310, 10, 15, [['P', 46, 10, 273]], { A: 3 }],
    [-275, 10, 10, [['P', 44, 15, 273]], { conf: true }],
    [-240, 10, 13, [['P', 44, 12, 273, 8], ['P', 46, 8, 273]], {}], // atraso e parcial
    [-205, 10, 9, [['P', 44, 20, 273], ['P', 43, 24, 74]], { conf: true, devolucao: 3 }],
    [-170, 10, 16, [['P', 46, 12, 273]], { conf: true, avaria: 1, C: 3 }],
    [-135, 10, 10, [['P', 46, 10, 273, 6, 285]], {}], // parcial e preço da nota acima do pedido (divergência)
    [-95, 10, 9, [['P', 44, 14, 273], ['P', 43, 18, 74]], { conf: true }],
    [-55, 10, 14, [['P', 44, 16, 273, 10]], { A: 3 }], // atraso e parcial
    [-18, 10, 10, [['P', 46, 12, 273]], { conf: true }],
  ] },
  { codigo: 2, nome: 'Hidrotec', esperado: 'C', pedidos: [
    [-335, 12, 11, [['P', 106, 60, 22.66], ['P', 107, 40, 36.05]], { conf: true }],
    [-290, 12, 17, [['P', 106, 80, 22.66]], {}],
    [-245, 12, 12, [['P', 107, 50, 36.05]], { conf: true, fora: 1, A: 4 }],
    [-200, 12, 15, [['P', 106, 60, 22.66, 45], ['P', 107, 30, 36.05]], {}],
    [-150, 12, 11, [['P', 106, 70, 22.66]], { conf: true,
      ocorrencia: ['NAO_CONFORMIDADE', 'MEDIA', -148, 'Lote de tubos de 25 mm com espessura de parede abaixo da norma; 12 barras separadas para troca.'] }],
    [-100, 12, 12, [['P', 107, 40, 36.05, 30]], {}],
    [-58, 12, 18, [['P', 106, 60, 22.66], ['P', 107, 30, 36.05]], { conf: true }],
    [-15, 12, 10, [['P', 106, 50, 22.66]], { A: 4 }],
  ] },
  { codigo: 12, nome: 'Protege EPI', esperado: 'D', pedidos: [
    [-330, 7, 12, [['P', 100, 10, 98], ['P', 94, 60, 10.35]], { A: 2 }],
    [-290, 7, 7, [['P', 101, 12, 98]], {}],
    [-250, 7, 13, [['P', 100, 8, 98], ['P', 101, 8, 98]], { conf: true }],
    [-205, 7, 15, [['P', 94, 80, 10.35, 50]], {}],
    [-160, 7, 11, [['P', 100, 10, 98]], { conf: true, avaria: 1, C: 2 }],
    [-115, 7, 6, [['P', 101, 10, 98]], {}],
    [-70, 7, 14, [['P', 94, 60, 10.35], ['P', 100, 6, 98]], { conf: true, avaria: 1, A: 2 }],
    [-28, 7, 12, [['P', 101, 12, 98]], {}],
  ] },
  { codigo: 13, nome: 'Luminar', esperado: 'observação', pedidos: [
    [-80, 10, 9, [['P', 115, 100, 7.3], ['P', 116, 60, 9.6]], { conf: true }],
    [-30, 10, 10, [['P', 115, 80, 7.3]], { A: 4 }],
  ] },
  { codigo: 7, nome: 'Construmax Atacado', esperado: 'D (eliminatório)', pedidos: [
    [-320, 5, 5, [['P', 138, 200, 37.2]], { conf: true }],
    [-260, 5, 4, [['P', 138, 150, 37.2]], { A: 4 }],
    [-200, 5, 5, [['P', 138, 180, 37.2]], { conf: true }],
    [-140, 5, 5, [['P', 138, 220, 37.2]], {}],
    [-85, 5, 5, [['P', 138, 160, 37.2]], { conf: true }],
    [-35, 5, 4, [['P', 138, 200, 37.2]], { conf: true, A: 4,
      ocorrencia: ['FRAUDE', '', -33, 'Sacos de cimento de segunda linha faturados e etiquetados como CP II-E 32 da marca do pedido; confirmado pelo laudo do fabricante.'] }],
  ] },
];

const r2 = (v) => Math.round(v * 100) / 100;

async function limpar() {
  const T = u.T;
  const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_comp')} WHERE IDENTIFICACAO_INTERNA = ?`, [MARCA])).map((l) => l.c);
  const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.c);
  if (notas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'mvto_servicos')} WHERE CHAVE_MVTO IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'itens_ped_fatur')} WHERE COMP_VEND = 'C' AND FATUR IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [notas]);
  }
  if (pedidos.length) {
    for (const t of ['pro_comp', 'ser_comp', 'par_comp']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORDEM IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'itens_ped_fatur')} WHERE COMP_VEND = 'C' AND PEDIDO IN (?)`, [pedidos]);
    for (const t of ['fornecedor_avaliacao_item', 'fornecedor_avaliacao_nota', 'fornecedor_ocorrencia']) {
      await u.sql(`DELETE FROM ${T('principal', t)} WHERE PEDIDO IN (?)`, [pedidos]);
    }
    // Ocorrências sem pedido dos fornecedores do demo (as auditorias abaixo)
    await u.sql(`DELETE FROM ${T('principal', 'fornecedor_ocorrencia')} WHERE PEDIDO = 0 AND FORNECEDOR IN (?)`, [FORNECEDORES.map((f) => f.codigo)]);
    await u.sql(`DELETE FROM ${T('xlog', 'separacao_ocorrencia')} WHERE TIPO_PEDIDO = 'C' AND ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('xlog', 'separacao_sessao')} WHERE TIPO_PEDIDO = 'C' AND ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [pedidos]);
  }
  const cotacoes = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_cota')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.c);
  if (cotacoes.length) {
    await u.sql(`DELETE FROM ${T('principal', 'valor_cota')} WHERE COTACAO IN (?)`, [cotacoes]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_cota')} WHERE CODIGO IN (?)`, [cotacoes]);
  }
  // O período calculado desses fornecedores é refeito pelo recálculo
  await u.sql(`DELETE FROM ${T('principal', 'fornecedor_avaliacao_periodo')} WHERE FORNECEDOR IN (?)`, [FORNECEDORES.map((f) => f.codigo)]);
}

async function gerar(ctx = { contagem: {}, avisos: [] }, { calcular = true } = {}) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'fornecedor_avaliacao_item'))) {
    ctx.avisos.push('Avaliação de fornecedores: tabelas ausentes (aplique scripts_banco/script_avaliacao_fornecedores.sql na engepad e rode demo/criar_bancos.sh).');
    return 'sem tabelas';
  }
  await limpar();

  // Parâmetros: avaliação ligada desde ~14 meses atrás (mínimo 5 recebimentos, tolerância 0, janela 12 meses)
  for (const [chave, valor] of [['avaliacao_fornecedor_ativa', 'S'], ['avaliacao_fornecedor_inicio', u.dia(-425)]]) {
    await u.sql(`INSERT INTO ${T('principal', 'parametros_web')} (CHAVE, VALOR, ALTERADO_EM, ALTERADO_POR) VALUES (?, ?, NOW(), 1)
        ON DUPLICATE KEY UPDATE VALOR = VALUES(VALOR), ALTERADO_EM = NOW(), ALTERADO_POR = 1`, [chave, valor]);
  }
  // Categorias (valores iniciais do script) e grupos ligados
  const categorias = Object.fromEntries((await u.sql(`SELECT ID, NOME FROM ${T('principal', 'fornecedor_avaliacao_categoria')}`)).map((c) => [c.NOME, c.ID]));
  const catDe = {};
  for (const [nome, tipo, grupos] of GRUPOS) {
    if (!categorias[nome]) { ctx.avisos.push(`Avaliação de fornecedores: categoria "${nome}" não existe.`); continue; }
    for (const g of grupos) {
      await u.sql(`INSERT INTO ${T('principal', 'fornecedor_avaliacao_categoria_grupo')} (CATEGORIA_ID, TIPO, GRUPO) VALUES (?, ?, ?)
          ON DUPLICATE KEY UPDATE CATEGORIA_ID = VALUES(CATEGORIA_ID)`, [categorias[nome], tipo, g]);
      catDe[`${tipo}:${g}`] = categorias[nome];
    }
  }
  const [padrao] = await u.sql(`SELECT ID FROM ${T('principal', 'fornecedor_avaliacao_categoria')} WHERE PADRAO = 'S' AND ATIVO = 'S' LIMIT 1`);
  const grupoDe = {};
  for (const l of await u.sql(`SELECT CODIGO, GRUPO FROM ${T('publico', 'cad_prod')}`)) grupoDe[`P:${l.CODIGO}`] = l.GRUPO;
  for (const l of await u.sql(`SELECT CODIGO, GRUPO FROM ${T('publico', 'cad_serv')}`)) grupoDe[`S:${l.CODIGO}`] = l.GRUPO;
  const categoriaDoItem = (tipo, codigo) => catDe[`${tipo}:${grupoDe[`${tipo}:${codigo}`]}`] || (padrao ? padrao.ID : 0);

  // Cotações aprovadas (referência de preço): uma há ~1 ano e outra há ~6 meses, cada fornecedor cotando ±3%
  let cotacoes = 0;
  for (const dias of [-363, -170]) {
    const k = await u.sql(`INSERT INTO ${T('principal', 'cad_cota')} SET DATA_CADASTRO = ?, OBSERVACOES = ?, SITUACAO = 'AP', COMPRADOR = ?, FILIAL = 1, SETOR = 1`,
      [u.dia(dias), MARCA, COMPRADOR]);
    const linhas = [];
    for (const [tipo, codigo, , ref] of REFERENCIAS) {
      const quem = tipo === 'S' ? COTANTES_SERVICO : COTANTES;
      quem.forEach((f, i) => linhas.push({ COTACAO: k.insertId, PROD_SERV: tipo, COD_PROD_SERV: codigo, FORNECEDOR: f, SEQ_FORN: i + 1,
        VALOR: r2(ref * (i === 0 ? 0.97 : 1.03)), MARCADO: i === 0 ? 'S' : 'N', DESCONTO: 0 }));
    }
    await u.inserir('principal', 'valor_cota', linhas);
    cotacoes++;
  }

  const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`);
  const numeroBase = 77000 + Number((await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'cad_nf')}`))[0].q);
  let numero = numeroBase;
  const nota = async ({ transacao, fornecedor, data, total, pedido = 0, devolvida = 0 }) => {
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = 1, SERIE = ?, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'F', CODIGO_CLI_FOR = ?,
        DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N', TOTAL_PRODUTOS = ?, TOTAL_NF = ?, VAL_PROD_MANIP = ?,
        VEND1 = ?, CANCELADA = 'N', PEDIDO = ?, NF_DEVOLVIDA = ?, OBSERVACOES = ?`,
      [serie ? serie.CODIGO : 1, numero++, transacao, fornecedor, data, data, data, total, total, total, COMPRADOR, pedido, devolvida, MARCA]);
    return r.insertId;
  };
  const itemNota = async (nf, item, tipo, codigo, qtd, unit, data, entSai = 'E', cfop = '1.102', referenciada = 0) => {
    if (tipo === 'S') {
      await u.sql(`INSERT INTO ${T('principal', 'mvto_servicos')} SET CHAVE_MVTO = ?, ITEM = ?, SERVICO = ?, COMPLEMENTO = '', QUANTIDADE = ?, VALOR_UNITARIO = ?,
          VALOR_DESCONTO = 0, TOTAL = ?, CFOP = '1.933', DATA_MVTO = ?, PRECO_TABELA = ?, CUSTO_MEDIO = ?, ULT_CUSTO = ?, CANCELADA = 'N', VEIO_PED = 'S'`,
        [nf, item, codigo, qtd, unit, r2(qtd * unit), data, unit, unit, unit]);
      return;
    }
    await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} SET CHAVE_MVTO = ?, ITEM = ?, TIPO = 'F', ENT_SAI = ?, MOV_SALDO = 'N', PRODUTO = ?, UNIDADE = ?,
        ITEM_UNID = 1, FATOR_VAL = 1, FATOR_QTDE = 1, QUANTIDADE = ?, VALOR_UNITARIO = ?, VALOR_DESCONTO = 0, TOTAL = ?, CFOP = ?, DATA_MVTO = ?,
        CUSTO_MEDIO = ?, ULT_CUSTO = ?, CANCELADA = 'N', SETOR = 1, CODIGO_NF_REFERENCIADA = ?`,
      [nf, item, entSai, codigo, UNIDADE[`P:${codigo}`] || 'UN', qtd, unit, r2(qtd * unit), cfop, data, unit, unit, referenciada]);
  };

  // Notas avulsas (sem pedido) de outro fornecedor: referência "último preço pago" da tinta 3,6 L
  for (const [dias, prod, qtd, unit] of NOTAS_REFERENCIA) {
    const nf = await nota({ transacao: TRANSACAO_COMPRA, fornecedor: FORN_REFERENCIA, data: u.dia(dias), total: r2(qtd * unit) });
    await itemNota(nf, 1, 'P', prod, qtd, unit, u.dia(dias));
  }

  const [ultimaSessao] = await u.sql(`SELECT COALESCE(MAX(ID), 0) id FROM ${T('xlog', 'separacao_sessao')}`);
  let sessaoId = Number(ultimaSessao.id);
  let pedidos = 0; let conferencias = 0; let ocorrConf = 0; let notasManuais = 0; let ocorrencias = 0; let justificados = 0;
  for (const f of FORNECEDORES) {
    for (const [diaPedido, prazo, demora, itens, extra] of f.pedidos) {
      const dataPedido = u.dia(diaPedido);
      const prevista = u.dia(diaPedido + prazo);
      const entrega = u.dia(diaPedido + demora);
      const linhas = itens.map(([tipo, codigo, qtd, unit, recebida, unitNota]) => ({
        tipo, codigo, qtd, unit, recebida: recebida === undefined ? qtd : recebida, unitNota: unitNota === undefined ? unit : unitNota,
      }));
      const totalPedido = r2(linhas.reduce((s, l) => s + l.qtd * l.unit, 0));
      const parcial = linhas.some((l) => l.recebida < l.qtd);
      const pc = await u.sql(`INSERT INTO ${T('principal', 'cad_comp')} SET FILIAL = 1, FORNECEDOR = ?, FORMA_PAGAMENTO = 3, QTDE_PGTO = 1, PRIMEIRO_PGTO = 28,
          INTERVALO_PGTO = 0, TOTAL_PRODUTOS = ?, TOTAL_GERAL = ?, DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_RECEB = ?, COMPRADOR = ?, SITUACAO = ?, SETOR = 1,
          OBSERVACOES = '', OBSERVACOES2 = '', IDENTIFICACAO_INTERNA = ?`,
        [f.codigo, totalPedido, totalPedido, dataPedido, dataPedido, prevista, COMPRADOR, parcial ? 'FP' : 'FI', MARCA]);
      const pedido = pc.insertId;
      pedidos++;
      for (const [i, l] of linhas.entries()) {
        if (l.tipo === 'S') {
          await u.inserir('principal', 'ser_comp', [{ ORDEM: pedido, SEQUENCIA: i + 1, SERVICO: l.codigo, QUANTIDADE: l.qtd, QTDE_MOV: l.recebida, QTDE_FATURADA: l.recebida,
            UNITARIO: l.unit, DESCONTO: 0, APROVADO: 'A' }]);
        } else {
          await u.inserir('principal', 'pro_comp', [{ ORDEM: pedido, SEQUENCIA: i + 1, PRODUTO: l.codigo, UNIDADE: UNIDADE[`P:${l.codigo}`] || 'UN', QUANTIDADE: l.qtd,
            QTDE_MOV: l.recebida, FATOR_QTDE: 1, UNITARIO: l.unit, DESCONTO: 0, APROVADO: 'A' }]);
        }
      }
      // Nota de entrada ligada ao pedido
      const totalNota = r2(linhas.reduce((s, l) => s + l.recebida * l.unitNota, 0));
      const nf = await nota({ transacao: TRANSACAO_COMPRA, fornecedor: f.codigo, data: entrega, total: totalNota, pedido });
      for (const [i, l] of linhas.entries()) {
        await itemNota(nf, i + 1, l.tipo, l.codigo, l.recebida, l.unitNota, entrega);
        await u.inserir('principal', 'itens_ped_fatur', [{ PEDIDO: pedido, COMP_VEND: 'C', FATUR: nf, SEQUENCIA: i + 1, PROD_SERV: l.tipo, QTDE_MOV: l.recebida, QTDE_FATURADA: l.recebida }]);
      }
      // Conferência do recebimento (SAX Separação, pedido de compra): termina no dia da entrega
      if (extra.conf) {
        const s = await u.sql(`INSERT INTO ${T('xlog', 'separacao_sessao')} SET ORCAMENTO = ?, TIPO_PEDIDO = 'C', EMPRESA_ID = 1, USUARIO_ID = ?, APELIDO = 'Marcos Antunes',
            ESTACAO = 'RECEBIMENTO-01', ORIGEM = ?, VERSAO_APP = '2.4.0', INICIO = ?, FIM = ?, RESULTADO = ?, LEITURAS = ?, OCORRENCIAS = ?`,
          [pedido, RECEBEDOR, MARCA, `${entrega} 08:10:00`, `${entrega} 08:42:00`, parcial ? 'P' : 'I', linhas.reduce((s2, l) => s2 + l.recebida, 0),
            (extra.avaria || 0) + (extra.fora || 0)]);
        sessaoId = s.insertId;
        conferencias++;
        const ocorr = [];
        const primeiro = linhas[0];
        for (let i = 0; i < (extra.avaria || 0); i++) {
          ocorr.push({ SESSAO_ID: sessaoId, DATA_HORA: `${entrega} 08:2${i}:00`, ORCAMENTO: pedido, TIPO_PEDIDO: 'C', EMPRESA_ID: 1, USUARIO_ID: RECEBEDOR,
            APELIDO: 'Marcos Antunes', ESTACAO: 'RECEBIMENTO-01', TIPO: 'AVARIA', CODIGO_LIDO: String(primeiro.codigo), PRODUTO: primeiro.codigo, SEQUENCIA: 1,
            QTDE_PEDIDO: primeiro.qtd, QTDE_SEPARADA: 0, FATOR_QTDE: 1, MENSAGEM: 'Embalagem amassada e produto danificado no recebimento.' });
        }
        for (let i = 0; i < (extra.fora || 0); i++) {
          ocorr.push({ SESSAO_ID: sessaoId, DATA_HORA: `${entrega} 08:3${i}:00`, ORCAMENTO: pedido, TIPO_PEDIDO: 'C', EMPRESA_ID: 1, USUARIO_ID: RECEBEDOR,
            APELIDO: 'Marcos Antunes', ESTACAO: 'RECEBIMENTO-01', TIPO: 'FORA_DO_PEDIDO', CODIGO_LIDO: '108', PRODUTO: 108, SEQUENCIA: 0,
            QTDE_PEDIDO: 0, QTDE_SEPARADA: 0, FATOR_QTDE: 1, MENSAGEM: 'Produto não está no pedido de compra (tubo de 40 mm enviado no lugar do de 32 mm).' });
        }
        if (ocorr.length) { await u.inserir('xlog', 'separacao_ocorrencia', ocorr); ocorrConf += ocorr.length; }
      }
      // Devolução de compra referenciando a nota (rejeitado)
      if (extra.devolucao) {
        const l = linhas[0];
        const dataDev = u.dia(diaPedido + demora + 3);
        const dev = await nota({ transacao: TRANSACAO_DEVOLUCAO, fornecedor: f.codigo, data: dataDev, total: r2(extra.devolucao * l.unitNota), devolvida: nf });
        await itemNota(dev, 1, 'P', l.codigo, extra.devolucao, l.unitNota, dataDev, 'S', '5.202', nf);
        await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET DEVOLVIDA = 'S' WHERE CODIGO = ?`, [nf]).catch(() => {});
      }
      // Atraso causado pela empresa: a marca fica no registro do recebimento, que a coleta preserva (grava antes dela)
      if (extra.empresa) {
        const tipo = linhas[0].tipo;
        await u.sql(`INSERT INTO ${T('principal', 'fornecedor_avaliacao_item')} SET FORNECEDOR = ?, FILIAL = 1, PEDIDO = ?, NOTA = ?, CATEGORIA_ID = ?,
            ATRASO_EMPRESA = 'S', JUSTIFICATIVA = ?, JUSTIFICADO_POR = ?, JUSTIFICADO_EM = ?`,
          [f.codigo, pedido, nf, categoriaDoItem(tipo, linhas[0].codigo), extra.empresa, COMPRADOR, `${entrega} 10:00:00`]);
        justificados++;
      }
      // Notas manuais: atendimento (quem compra) e conformidade (quem recebe)
      for (const [tipo, usuario, obs] of [['A', COMPRADOR, 'Atendimento do vendedor no pedido'], ['C', RECEBEDOR, 'Conformidade no recebimento']]) {
        if (!extra[tipo]) continue;
        await u.inserir('principal', 'fornecedor_avaliacao_nota', [{ FORNECEDOR: f.codigo, PEDIDO: pedido, TIPO: tipo, NOTA: extra[tipo], OBSERVACAO: obs,
          USUARIO: usuario, DATA: `${entrega} 11:00:00` }]);
        notasManuais++;
      }
      if (extra.ocorrencia) {
        const [tipo, gravidade, dias, descricao] = extra.ocorrencia;
        const comPlano = tipo === 'NAO_CONFORMIDADE' || tipo === 'RECLAMACAO';
        await u.inserir('principal', 'fornecedor_ocorrencia', [{ FORNECEDOR: f.codigo, PEDIDO: pedido, NOTA: nf, TIPO: tipo, GRAVIDADE: gravidade, DATA: u.dia(dias),
          DESCRICAO: descricao, PLANO_ACAO: comPlano ? 'Fornecedor notificado; conferir os próximos 3 recebimentos com amostragem.' : '',
          PRAZO_PLANO: comPlano ? u.dia(dias + 30) : null, SITUACAO: tipo === 'NAO_CONFORMIDADE' ? 'E' : 'A',
          ENCERRADO_EM: tipo === 'NAO_CONFORMIDADE' ? `${u.dia(dias + 25)} 16:00:00` : null, ENCERRADO_POR: tipo === 'NAO_CONFORMIDADE' ? COMPRADOR : 0,
          USUARIO: COMPRADOR, DATA_CADASTRO: `${u.dia(dias)} 09:30:00` }]);
        ocorrencias++;
      }
    }
  }

  // Ocorrências sem pedido que não mudam a nota (auditoria): uma encerrada com o resultado e uma aberta com o plano no prazo
  const br = (iso) => iso.split('-').reverse().join('/');
  await u.inserir('principal', 'fornecedor_ocorrencia', [
    { FORNECEDOR: 4, PEDIDO: 0, NOTA: 0, TIPO: 'AUDITORIA', GRAVIDADE: '', DATA: u.dia(-60),
      DESCRICAO: 'Auditoria de processo no depósito do fornecedor: armazenagem, rastreabilidade dos lotes e controle de validade das certidões.',
      PLANO_ACAO: `Enviar o relatório da auditoria e acompanhar os dois pontos de melhoria (identificação das prateleiras e registro de temperatura).\n\nResultado (${br(u.dia(-40))}): pontos corrigidos e conferidos por fotos; sem pendências.`,
      PRAZO_PLANO: u.dia(-30), SITUACAO: 'E', ENCERRADO_EM: `${u.dia(-40)} 11:00:00`, ENCERRADO_POR: COMPRADOR, USUARIO: COMPRADOR, DATA_CADASTRO: `${u.dia(-60)} 14:10:00` },
    { FORNECEDOR: 3, PEDIDO: 0, NOTA: 0, TIPO: 'AUDITORIA', GRAVIDADE: '', DATA: u.dia(-5),
      DESCRICAO: 'Visita técnica à fábrica para acompanhar a mudança de fórmula da tinta acrílica fosca.',
      PLANO_ACAO: 'Receber o laudo de cobertura e a ficha técnica da fórmula nova antes do próximo pedido.',
      PRAZO_PLANO: u.dia(20), SITUACAO: 'A', ENCERRADO_EM: null, ENCERRADO_POR: 0, USUARIO: COMPRADOR, DATA_CADASTRO: `${u.dia(-5)} 16:45:00` },
  ]);
  ocorrencias += 2;

  let resultado = `${FORNECEDORES.length} fornecedores, ${pedidos} pedidos com nota, ${conferencias} conferências (${ocorrConf} ocorrências), `
    + `${cotacoes} cotações, ${notasManuais} notas manuais, ${ocorrencias} ocorrências, ${justificados} atraso justificado`;
  if (calcular) resultado += `; ${await recalcular(ctx)}`;
  if (ctx.contagem) ctx.contagem['avaliação de fornecedores'] = pedidos;
  return resultado;
}

/** Recálculo pela API demo (coleta + todos os meses desde o início), esperando terminar. */
async function recalcular(ctx) {
  const T = u.T;
  // limpar() apagou os períodos desses fornecedores: o recálculo vai mês a mês até o corrente, o último a ser gravado
  await u.sql(`DELETE FROM ${T('principal', 'fornecedor_avaliacao_periodo')} WHERE FORNECEDOR IN (?)`, [FORNECEDORES.map((f) => f.codigo)]);
  const periodo = u.dia(0).slice(0, 7);
  const r = await u.api('POST', '/avaliacao_fornecedor/recalcular', {}, { tolerar: true });
  if (!r) { ctx.avisos.push('Avaliação de fornecedores: o recálculo pela API falhou (veja os avisos).'); return 'recálculo falhou'; }
  const codigos = FORNECEDORES.map((f) => f.codigo);
  for (let i = 0; i < 120; i++) {
    await new Promise((ok) => setTimeout(ok, 1000));
    const [l] = await u.sql(`SELECT COUNT(DISTINCT FORNECEDOR) q FROM ${T('principal', 'fornecedor_avaliacao_periodo')}
        WHERE PERIODO = ? AND CATEGORIA_ID = 0 AND FORNECEDOR IN (?)`, [periodo, codigos]);
    if (Number(l.q) === codigos.length) {
      await new Promise((ok) => setTimeout(ok, 1500));
      const linhas = await u.sql(`SELECT FORNECEDOR f, IQF iqf, CLASSE classe, SITUACAO situacao, RECEBIMENTOS rec, ELIMINATORIO elim
          FROM ${T('principal', 'fornecedor_avaliacao_periodo')} WHERE PERIODO = ? AND CATEGORIA_ID = 0 AND FORNECEDOR IN (?)`, [periodo, codigos]);
      const conferir = [];
      for (const f of FORNECEDORES) {
        const x = linhas.find((y) => Number(y.f) === f.codigo) || {};
        const obtido = x.situacao === 'O' ? 'observação' : `${x.classe}${x.elim ? ' (eliminatório)' : ''}`;
        if (obtido !== f.esperado) ctx.avisos.push(`Avaliação de fornecedores: ${f.nome} ficou ${obtido} (IQF ${x.iqf}), esperado ${f.esperado}.`);
        conferir.push(`${f.nome} ${obtido} ${x.iqf ?? '-'}`);
      }
      return `recalculado: ${conferir.join(', ')}`;
    }
  }
  ctx.avisos.push('Avaliação de fornecedores: o recálculo não terminou em 2 minutos.');
  return 'recálculo sem resposta';
}

if (require.main === module) {
  (async () => {
    const ctx = { contagem: {}, avisos: [] };
    if (process.argv.includes('--limpar')) { await limpar(); console.log('Avaliação de fornecedores: dados apagados.'); return; }
    await u.prepararApi();
    console.log(`Avaliação de fornecedores: ${await gerar(ctx, { calcular: !process.argv.includes('--sem-calculo') })}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
