// Pedido de compra na nota de entrada (docs/nota_entrada/02_pedido_de_compra.md, 22/12/2026): pedidos FICTÍCIOS da
// Norte Paraná (fornecedor 6), empresa 1, marca demo:nota-pedido em IDENTIFICACAO_INTERNA:
//   NP-5102  conferido em parte: cimento (30 de 40), prego inteiro e selante com lote; furadeira sem conferir
//   NP-5117  conferido inteiro: bucha e cimento, com outro preço
// e a transação 72 (cópia da 71, de nota_entrada_custos.js) sem "Verificar separação": traz o que falta receber, conferido
// ou não. A conferência é gravada pela API demo. Reexecutável.
//
// Uso: node demo/dados/nota_entrada_pedido.js [--limpar]     (rode depois de nota_entrada_custos.js)
const u = require('./util');

const MARCA = 'demo:nota-pedido';
const EMPRESA = 1;
const FORNECEDOR = 6;
const MODELO = 71;
const TRANSACAO = 72;
const SETOR = 2;
const LOTE = 'PU4-9155';

// itens: [descrição do produto (o código muda conforme a ordem em que o demo é gerado), quantidade, unitário, desconto, conferido, lotes]
const PEDIDOS = [
  { chave: 'parcial', numero: 'NP-5102', dias: -9, itens: [
    ['Cimento CP II-E 32 50 kg', 40, 36.9, 0, 30], ['Prego 17 x 27 com cabeça', 48, 18.4, 19.2, 48],
    ['Selante PU branco 400 g (lote)', 10, 21.9, 0, 10, [{ lote: LOTE, validade: 180, quantidade: 10 }]], ['Furadeira de impacto 650 W 127 V (série)', 2, 289, 0, 0]] },
  { chave: 'inteiro', numero: 'NP-5117', dias: -4, itens: [['Bucha de nylon nº 8 (pacote 100)', 12, 14.9, 0, 12], ['Cimento CP II-E 32 50 kg', 20, 37.4, 0, 20]] },
];

async function limpar() {
  const T = u.T;
  const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_comp')} WHERE IDENTIFICACAO_INTERNA = ?`, [MARCA])).map((l) => l.c);
  if (pedidos.length) {
    const [nota] = await u.sql(`SELECT NF FROM ${T('principal', 'pedidos_nf')} WHERE COMP_VEND = 'C' AND PEDIDO IN (?) LIMIT 1`, [pedidos]);
    if (nota) throw new Error(`A nota ${nota.NF} usa um destes pedidos: exclua a nota antes.`);
    await u.sql(`DELETE FROM ${T('principal', 'lotes_series_comp')} WHERE ORDEM IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'pro_comp')} WHERE ORDEM IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('xlog', 'separacao_ocorrencia')} WHERE TIPO_PEDIDO = 'C' AND ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('xlog', 'separacao_sessao')} WHERE TIPO_PEDIDO = 'C' AND ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [pedidos]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [EMPRESA, TRANSACAO]);
}

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  await limpar();
  const [modelo] = await u.sql(`SELECT * FROM ${T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [EMPRESA, MODELO]);
  if (!modelo) throw new Error('Transação 71 não encontrada: rode antes demo/dados/nota_entrada_custos.js.');
  const t = { ...modelo, CODIGO: TRANSACAO, NOME: 'Compra para revenda (sem conferência)', VERIF_SEPAR_PROD: 'N' };
  delete t.ID;
  await u.sql(`INSERT INTO ${T('principal', 'transacoes')} SET ?`, [t]);

  const produtos = {};
  for (const [descricao] of PEDIDOS.flatMap((p) => p.itens)) {
    [produtos[descricao]] = await u.sql(`SELECT p.CODIGO, x.SIGLA FROM ${T('publico', 'cad_prod')} p JOIN ${T('publico', 'unid_prod')} x ON x.PRODUTO = p.CODIGO AND x.ITEM = 1
      WHERE p.DESCRICAO = ? ORDER BY p.CODIGO LIMIT 1`, [descricao]);
    if (!produtos[descricao]) throw new Error(`Produto não encontrado no demo: ${descricao}.`);
  }
  const codigos = {};
  for (const p of PEDIDOS) {
    const bruto = p.itens.reduce((s, [, q, v]) => s + q * v, 0);
    const desconto = p.itens.reduce((s, i) => s + i[3], 0);
    const total = Math.round((bruto - desconto) * 100) / 100;
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_comp')} SET FILIAL = ?, FORNECEDOR = ?, FORMA_PAGAMENTO = 3, QTDE_PGTO = 1, PRIMEIRO_PGTO = 28, INTERVALO_PGTO = 0,
        TOTAL_PRODUTOS = ?, DESC_PROD = ?, TOTAL_GERAL = ?, DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_RECEB = ?, COMPRADOR = 3, SITUACAO = 'AI', SETOR = ?, SIT_SEPAR = 'N',
        FRETE = 'C', NUMERO_PEDIDO_FORNECEDOR = ?, OBSERVACOES = ?, OBSERVACOES2 = '', IDENTIFICACAO_INTERNA = ?`,
    [EMPRESA, FORNECEDOR, bruto, desconto, total, u.dia(p.dias), u.dia(p.dias), u.dia(p.dias + 9), SETOR, p.numero, Buffer.from(`Entrega pela manhã, pedido ${p.numero}.`, 'latin1'), MARCA]);
    codigos[p.chave] = r.insertId;
    await u.inserir('principal', 'pro_comp', p.itens.map(([descricao, quantidade, unitario, desc], i) => ({
      ORDEM: r.insertId, SEQUENCIA: i + 1, PRODUTO: produtos[descricao].CODIGO, UNIDADE: produtos[descricao].SIGLA, ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1, QUANTIDADE: quantidade,
      QTDE_MOV: 0, QTDE_SEPARADA: 0, UNITARIO: unitario, DESCONTO: desc, APROVADO: 'A',
    })));
    const s = await u.api('POST', `/conferencia_recebimento/${r.insertId}/iniciar`, { origem: 'SAX_WEB' });
    await u.api('PUT', `/conferencia_recebimento/${r.insertId}`, {
      sessao_id: s.sessao_id, encerrar: false, leituras: p.itens.length,
      itens: p.itens.map((i, n) => ({ sequencia: n + 1, quantidade: i[4], lotes: (i[5] || []).map((l) => ({ ...l, validade: u.dia(l.validade) })) })),
    });
  }
  if (ctx.contagem) ctx.contagem['pedidos de compra para a nota de entrada'] = PEDIDOS.length;
  return codigos;
}

module.exports = { gerar, limpar, MARCA, TRANSACAO, FORNECEDOR };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    else {
      await u.prepararApi();
      console.log(JSON.stringify(await gerar(), null, 1));
    }
    await u.fechar();
  })().catch(async (e) => {
    console.error('FALHOU: ' + (e.stack || e.message));
    await u.fechar();
    process.exit(1);
  });
}
