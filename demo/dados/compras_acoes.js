// Dados da prévia e do menu "Mais ações" de Compras > Orçamentos: um orçamento/pedido em cada situação (em aberto,
// aprovado esperando finalizar, aprovado parcial, faturado parcial, cancelado), observações adicionais, status,
// destaques e custos de pedido. Tudo fictício, para os testes e os prints da wiki. Reexecutável.
const u = require('./util');

const OBSERVACOES = [
  'Fornecedor confirmou o prazo por telefone; entrega em duas remessas.',
  'Pedir cotação de frete para retirada no depósito do fornecedor.',
  'Preço negociado com 3% de desconto para pagamento em 28 dias.',
  'Mercadoria conferida no recebimento; uma caixa com avaria devolvida.',
];
const CUSTOS = ['Frete internacional', 'Imposto de importação', 'Despachante aduaneiro'];

async function gerar() {
  const T = u.T;
  const orc = async (situacao) => (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_comp')} WHERE SITUACAO = ? ORDER BY CODIGO`, [situacao])).map((l) => l.c);
  const abertos = await orc('EA');
  const aprovados = await orc('AI');
  if (abertos.length < 3 || aprovados.length < 2) return;

  // Em aberto já aprovado (aprovação do desktop ou parâmetro de aprovação automática): pronto para Finalizar
  for (const [i, c] of abertos.slice(-2).entries()) {
    await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET DATA_APROVACAO = ?, USUARIO_APROVACAO_ID = 2 WHERE CODIGO = ?`, [`${u.dia(-(i + 1))} 10:30:00`, c]);
  }
  // Aprovado parcial: um item reprovado
  const parcial = aprovados[aprovados.length - 1];
  await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET SITUACAO = 'AP' WHERE CODIGO = ?`, [parcial]);
  await u.sql(`UPDATE ${T('principal', 'pro_comp')} SET APROVADO = 'R' WHERE ORDEM = ? ORDER BY SEQUENCIA DESC LIMIT 1`, [parcial]);
  // Faturado parcial: um pedido com nota de entrada vinculada (cancelamento bloqueado)
  const [comNota] = await u.sql(`SELECT MIN(pn.PEDIDO) c FROM ${T('principal', 'pedidos_nf')} pn WHERE pn.COMP_VEND = 'C'`);
  if (comNota && comNota.c) await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET SITUACAO = 'FP' WHERE CODIGO = ?`, [comNota.c]);
  // Cancelado: um baixado antigo
  const [baixado] = await u.sql(`SELECT MIN(CODIGO) c FROM ${T('principal', 'cad_comp')} WHERE SITUACAO IN ('BM', 'CA')`);
  if (baixado && baixado.c) await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET SITUACAO = 'CA', DATA_CANCELAMENTO = ? WHERE CODIGO = ?`, [`${u.dia(-12)} 16:20:00`, baixado.c]);

  // Status e destaque
  const status = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_status')} ORDER BY CODIGO LIMIT 3`)).map((s) => s.c);
  for (const [i, c] of [abertos[0], abertos[1], aprovados[0]].entries()) {
    if (status[i]) await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET status = ? WHERE CODIGO = ?`, [status[i], c]);
  }
  await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET DESTACAR = 'N' WHERE DESTACAR = 'S'`);
  await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET DESTACAR = 'S' WHERE CODIGO IN (?)`, [[abertos[2], aprovados[0]]]);

  // Observações adicionais
  await u.sql(`DELETE FROM ${T('principal', 'observacao_compras')} WHERE OBSERVACAO IN (?)`, [OBSERVACOES]);
  const obs = [];
  for (const [i, c] of [abertos[0], abertos[abertos.length - 1], aprovados[0], comNota && comNota.c].filter(Boolean).entries()) {
    OBSERVACOES.slice(0, 2 + (i % 3)).forEach((t, k) => obs.push({
      ORCAMENTO_ID: c, USUARIO_ID: [2, 3, 4][k % 3], DATA_CADASTRO: u.dia(-(k * 2 + i + 1)), HORA_CADASTRO: `${String(9 + k).padStart(2, '0')}:40:00`, OBSERVACAO: t,
    }));
  }
  await u.inserir('principal', 'observacao_compras', obs);

  // Custos do pedido (tipos de custo de importação)
  await u.sql(`DELETE FROM ${T('principal', 'custos_pedido_compra')} WHERE PEDIDO_ID = ?`, [aprovados[0]]);
  await u.sql(`DELETE FROM ${T('principal', 'custos_importacao')} WHERE NOME IN (?)`, [CUSTOS]);
  const tipo = await u.inserir('principal', 'custos_importacao', CUSTOS.map((n, i) => ({ NOME: n, CUSTO: i === 1 ? 'V' : 'F', VALOR: 'E', ATIVO: 'S' })));
  await u.inserir('principal', 'custos_pedido_compra', [
    { PEDIDO_ID: aprovados[0], TIPO_CUSTO_ID: tipo, VALOR: 850, VALOR_INDICE: 0, DEB_CRE: 'D', MOEDA_ID: 0, DATA_CADASTRO: u.dia(-3) },
    { PEDIDO_ID: aprovados[0], TIPO_CUSTO_ID: tipo + 1, VALOR: 1240.5, VALOR_INDICE: 0, DEB_CRE: 'D', MOEDA_ID: 0, DATA_CADASTRO: u.dia(-3) },
    { PEDIDO_ID: aprovados[0], TIPO_CUSTO_ID: tipo + 2, VALOR: 120, VALOR_INDICE: 0, DEB_CRE: 'C', MOEDA_ID: 0, DATA_CADASTRO: u.dia(-2) },
  ]);
}

module.exports = { gerar };
