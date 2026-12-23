// Cliente na nota de entrada (docs/nota_entrada/05_cliente_e_lote.md, 23/12/2026): transações FICTÍCIAS da empresa 1,
// copiadas da 8 (Devolução de venda):
//   73  devolução com crédito para o cliente, exige a nota de origem e não deixa mudar o preço
//   74  retorno de demonstração (outras entradas), exige a nota de origem, sem crédito nem financeiro
//   75  entrada de cliente com financeiro (contas a receber), sem nota de origem
//   76  venda com ICMS, PIS e COFINS destacados (copiada da 1)
// e três notas de saída (marca demo:nota-cliente em OBSERVACOES) para devolver: duas da Construtora Ipê Amarelo (cliente 2),
// a segunda com um produto de lote, e uma da Edificações Vale Norte (cliente 7). As notas são gravadas pela API demo. Reexecutável.
//
// Uso: node demo/dados/nota_entrada_cliente.js [--limpar]
const u = require('./util');

const MARCA = 'demo:nota-cliente';
const EMPRESA = 1;
const MODELO = 8;
const SETOR = 2;
const TRANSACOES = [
  { CODIGO: 73, NOME: 'Devolução de venda com crédito', TIPO: 'D', GERA_CREDITO: 'CREDITO', REFERENCIAR: 'S', DIGITAR_CHAVE_NF: 'N', GERA_FINANCEIRO: 'N', ALTERAR_VALOR_PRODUTO_DEVOLUCAO: 'N', TRIBUT: 'S' },
  { CODIGO: 74, NOME: 'Retorno de demonstração', TIPO: 'O', GERA_CREDITO: 'NAO_GERAR', REFERENCIAR: 'S', DIGITAR_CHAVE_NF: 'N', GERA_FINANCEIRO: 'N' },
  { CODIGO: 75, NOME: 'Entrada de cliente com financeiro', TIPO: 'O', GERA_CREDITO: 'NAO_GERAR', REFERENCIAR: 'N', DIGITAR_CHAVE_NF: 'S', GERA_FINANCEIRO: 'S' },
];
// Venda copiada da transação 1 que destaca impostos: a devolução copia os da nota de origem
const VENDA = { CODIGO: 76, NOME: 'Venda de mercadoria com impostos', TRIBUT: 'S' };
const CODIGOS = [...TRANSACOES.map((t) => t.CODIGO), VENDA.CODIGO];
const IMPOSTOS = { cst: '000', aliquota_icms: 19.5, incidencia_icms: 100, cst_ipi: '53', tipo_ipi: 'A', cst_pis: '01', aliquota_pis: 0.65, cst_cofins: '01', aliquota_cofins: 3 };
// itens: [descrição do produto, quantidade, unitário, desconto, lote ou série]
const NOTAS = [
  { chave: 'cimento', cliente: 2, itens: [['Cimento CP II-E 32 50 kg', 20, 42.9, 18], ['Trena de aço 5 m', 12, 24.5, 0], ['Massa corrida PVA 25 kg', 6, 59.9, 0]] },
  { chave: 'lote', cliente: 2, itens: [['Selante PU branco 400 g (lote)', 4, 32.9, 0, { lote: 'DV-2612', validade: 300 }], ['Rolo de lã 23 cm com cabo', 5, 27.9, 0]] },
  { chave: 'outro', cliente: 7, itens: [['Cimento CP II-E 32 50 kg', 10, 43.5, 0]] },
];

async function limpar() {
  const T = u.T;
  const notas = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE FILIAL = ? AND (TRANSACAO IN (?) OR OBSERVACOES = ?) ORDER BY CODIGO DESC`, [EMPRESA, CODIGOS, MARCA]);
  for (const n of notas) await u.api('DELETE', `/faturamentos/${n.c}`);
  await u.sql(`DELETE FROM ${T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO IN (?)`, [EMPRESA, CODIGOS]);
}

async function produto(descricao) {
  const [p] = await u.sql(`SELECT p.CODIGO c, x.SIGLA s FROM ${u.T('publico', 'cad_prod')} p JOIN ${u.T('publico', 'unid_prod')} x ON x.PRODUTO = p.CODIGO AND x.ITEM = 1
    WHERE p.DESCRICAO = ? ORDER BY p.CODIGO LIMIT 1`, [descricao]);
  if (!p) throw new Error(`Produto não encontrado no demo: ${descricao}.`);
  return p;
}

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  await u.prepararApi();
  await limpar();
  for (const dados of [...TRANSACOES, VENDA]) {
    const copiada = dados === VENDA ? 1 : MODELO;
    const [modelo] = await u.sql(`SELECT * FROM ${T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [EMPRESA, copiada]);
    if (!modelo) throw new Error(`Transação ${copiada} não encontrada no demo.`);
    const t = { ...modelo, ...dados, SETOR };
    delete t.ID;
    await u.sql(`INSERT INTO ${T('principal', 'transacoes')} SET ?`, [t]);
  }
  const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} ORDER BY CODIGO LIMIT 1`);
  const codigos = {};
  for (const n of NOTAS) {
    const itens = [];
    for (const [descricao, quantidade, unitario, desconto, lote] of n.itens) itens.push({ ...(await produto(descricao)), quantidade, unitario, desconto, lote });
    const comLote = itens.filter((i) => i.lote);
    if (comLote.length) {
      // O lote entra por uma nota de compra (transação 2), como em qualquer empresa
      const e = await u.api('POST', '/faturamentos', {
        filial: EMPRESA, serie: 33, transacao: 2, cli_for: 'F', codigo_cli_for: 6, setor_id: SETOR, centro_custo: plano.c, vendedor_id: 1, numero_nf: 700000 + Math.floor(Math.random() * 90000),
        observacoes: MARCA, contas_pagar: [{ parcela: 1, valor: 1, vencimento: u.dia(30) }],
        itens: comLote.map((i) => ({ produto_id: i.c, quantidade: i.quantidade, valor_unitario: 10, unidade: i.s, lotes: [{ ...i.lote, ...(i.lote.validade ? { validade: u.dia(i.lote.validade) } : {}), quantidade: i.quantidade }] })),
      });
      codigos.compra = e.codigo;
      for (const i of comLote) {
        const [l] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'lotes_series')} WHERE PRODUTO = ? AND TRIM(IFNULL(LOTE, '')) = ? AND TRIM(IFNULL(SERIE, '')) = ? ORDER BY CODIGO DESC LIMIT 1`, [i.c, i.lote.lote || '', i.lote.serie || '']);
        i.lotes = [{ lote_serie_id: l.c, quantidade: i.quantidade }];
      }
    }
    const r = await u.api('POST', '/faturamentos/saida', {
      filial: EMPRESA, transacao: VENDA.CODIGO, serie: 1, destinatario: { tipo: 'C', codigo: n.cliente }, setor: SETOR, plano: plano.c, forma_pagamento: 1, vendedores: [3], observacoes: MARCA, liberar_credito: true,
      produtos: itens.map((i) => ({ produto: i.c, quantidade: i.quantidade, valor_unitario: i.unitario, desconto: i.desconto, setor: SETOR, cfop: '5.102', tributos: IMPOSTOS, ...(i.lotes ? { lotes: i.lotes } : {}) })),
    });
    codigos[n.chave] = r.nota;
  }
  if (ctx.contagem) ctx.contagem['notas de saída para devolver na nota de entrada'] = NOTAS.length;
  return codigos;
}

module.exports = { gerar, limpar, MARCA };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) { await u.prepararApi(); await limpar(); }
    else console.log(JSON.stringify(await gerar(), null, 1));
    await u.fechar();
  })().catch(async (e) => {
    console.error('FALHOU: ' + (e.stack || e.message));
    await u.fechar();
    process.exit(1);
  });
}
