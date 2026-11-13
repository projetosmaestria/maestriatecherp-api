// Solicitações de compra "Em compra" (situação calculada, decisões de 13/11/2026): casos fictícios para os prints e os
// testes — aguardando; em compra por cotação → orçamento; em compra por vínculo direto (Vincular a orçamento/pedido);
// pedido com previsão de entrega; faturamento parcial ("recebido X de Y"); atendida pela nota; pedido cancelado pelo SAX
// desktop (aviso "pedido X cancelado") e pedido cancelado pelo SAX Web (voltou para aguardando, com histórico e aviso).
// Gravado pela API (solicitações, cotação, vínculos, orçamentos pela Necessidade de compra, aprovar, finalizar, cancelar);
// as notas de entrada vão direto por SQL, como o faturamento do desktop faria (pedidos_nf + QTDE_FATURADA + situação do
// pedido). Reexecutável: apaga as solicitações, orçamentos, cotação e notas marcados pela observação.
const u = require('./util');

const MARCA = 'Demo em compra';
const OBS = {
  aguardando: `${MARCA}: fechaduras para as portas do depósito`,
  cotacao: `${MARCA}: dobradiças para a reforma da loja`,
  vinculo: `${MARCA}: vasos sanitários para a obra do Residencial Ipê`,
  previsao: `${MARCA}: torneiras para o mostruário`,
  parcial: `${MARCA}: chuveiros para a reposição da loja`,
  atendida: `${MARCA}: piso para o escritório`,
  desktop: `${MARCA}: telhas para a cobertura do galpão`,
  web: `${MARCA}: mangueiras para a jardinagem`,
};
const MARCA_COTACAO = 'Cotação das solicitações em compra (demo)';
const NOTA_OBS = 'Demo em compra: nota de entrada do pedido';

async function apagarAnteriores() {
  const T = u.T;
  const sols = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'solic_compra')} WHERE CAST(CONVERT(OBSERVACAO USING latin1) AS CHAR) LIKE ?`, [`${MARCA}:%`])).map((l) => l.c);
  const orcs = new Set();
  if (sols.length) {
    (await u.sql(`SELECT ORCAMENTO o FROM ${T('principal', 'solic_compra_vinculo')} WHERE TIPO = 'P' AND SOLICITACAO IN (?)`, [sols])).forEach((l) => orcs.add(l.o));
  }
  (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_comp')} WHERE OBSERVACOES LIKE ?`, [`%${MARCA}%`])).forEach((l) => orcs.add(l.c));
  const cot = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_cota')} WHERE OBSERVACOES = ?`, [MARCA_COTACAO])).map((l) => l.c);
  if (cot.length) (await u.sql(`SELECT ORCAMENTO o FROM ${T('principal', 'for_cota')} WHERE COTACAO IN (?) AND ORCAMENTO > 0`, [cot])).forEach((l) => orcs.add(l.o));
  const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [NOTA_OBS])).map((l) => l.c);
  if (notas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'pedidos_nf')} WHERE NF IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'F' AND CHAVE_MVTO IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [notas]);
  }
  const lista = [...orcs].filter(Boolean);
  if (lista.length) {
    for (const t of ['pro_comp', 'par_comp', 'ser_comp']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORDEM IN (?)`, [lista]);
    await u.sql(`DELETE FROM ${T('principal', 'observacao_compras')} WHERE ORCAMENTO_ID IN (?)`, [lista]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [lista]);
  }
  if (cot.length) {
    for (const t of ['cotacao_fornecedor_resposta', 'cotacao_resposta_item', 'cotacao_complemento', 'valor_cota', 'for_cota', 'pro_cota', 'ser_cota']) {
      await u.sql(`DELETE FROM ${T('principal', t)} WHERE COTACAO IN (?)`, [cot]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'cad_cota')} WHERE CODIGO IN (?)`, [cot]);
  }
  if (sols.length) {
    await u.sql(`DELETE FROM ${T('principal', 'solic_compra_vinculo')} WHERE TIPO = 'P' AND SOLICITACAO IN (?)`, [sols]);
    await u.sql(`DELETE FROM ${T('principal', 'solic_compra_aviso')} WHERE TIPO = 'P' AND SOLICITACAO IN (?)`, [sols]);
    await u.sql(`DELETE FROM ${T('principal', 'solic_compra')} WHERE CODIGO IN (?)`, [sols]);
  }
}

const criar = async (solicitante, produto, quantidade, observacao, dias = 15) => {
  const r = await u.api('POST', '/solicitacoes_compra/', { filial: 1, solicitante, itens: [{ produto, quantidade, data_expec_receb: u.dia(dias), observacao }] });
  return r.codigos[0];
};

/** Orçamento em aberto (EA) pela Necessidade de compra, ligando as solicitações aguardando do produto. */
async function orcamentoPelaNecessidade(fornecedor, produto, quantidade) {
  const r = await u.api('POST', '/necessidade_compra/orcamentos', {
    filial: 1, setor: 2, comprador: 3, vincular_solicitacoes: true,
    grupos: [{ fornecedor, itens: [{ produto, quantidade }] }],
  });
  const codigo = r.codigos[0];
  await u.sql(`UPDATE ${u.T('principal', 'cad_comp')} SET OBSERVACOES = CONCAT(COALESCE(OBSERVACOES, ''), ?) WHERE CODIGO = ?`, [` ${MARCA}.`, codigo]);
  return codigo;
}

/** Aprova e finaliza (vira pedido AI) e grava a previsão de entrega. */
async function virarPedido(codigo, previsaoDias) {
  await u.api('POST', `/orcamentos_compra/${codigo}/aprovar`, { origem: 'web' });
  await u.api('POST', `/orcamentos_compra/${codigo}/finalizar`, {});
  await u.sql(`UPDATE ${u.T('principal', 'cad_comp')} SET DATA_RECEB = ? WHERE CODIGO = ?`, [u.dia(previsaoDias), codigo]);
}

/** Nota de entrada do pedido, como o faturamento do desktop: cad_nf + item + pedidos_nf + QTDE_FATURADA + situação. */
async function faturar(pedido, produto, quantidade, { diasAtras = 2, numero, finalizar = false } = {}) {
  const T = u.T;
  const [transacao] = await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'transacoes')} WHERE ENT_SAI = 'E' AND FILIAL = 1 ORDER BY CODIGO LIMIT 1`);
  const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`);
  const [k] = await u.sql(`SELECT FORNECEDOR f FROM ${T('principal', 'cad_comp')} WHERE CODIGO = ?`, [pedido]);
  if (!transacao || !serie || !k) return null;
  const data = u.dia(-diasAtras);
  const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = 1, SERIE = ?, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'F',
      CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N', PEDIDO = ?,
      TOTAL_PRODUTOS = 0, TOTAL_NF = 0, VAL_PROD_MANIP = 0, VEND1 = 3, OBSERVACOES = ?`,
  [serie.CODIGO, numero, transacao.CODIGO, k.f, u.dia(-diasAtras - 1), data, data, pedido, NOTA_OBS]);
  await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} SET CHAVE_MVTO = ?, ITEM = 1, TIPO = 'F', ENT_SAI = 'E', PRODUTO = ?,
      UNIDADE = 'UN', CFOP = '1.102', QUANTIDADE = ?, VALOR_UNITARIO = 0, TOTAL = 0, SETOR = 2, DATA_MVTO = ?, MOV_SALDO = 'N'`, [r.insertId, produto, quantidade, data]);
  await u.sql(`INSERT INTO ${T('principal', 'pedidos_nf')} (NF, PEDIDO, COMP_VEND, SINCRONIZADO) VALUES (?, ?, 'C', 0)`, [r.insertId, pedido]);
  await u.sql(`UPDATE ${T('principal', 'pro_comp')} SET QTDE_FATURADA = QTDE_FATURADA + ?, QTDE_MOV = QTDE_MOV + ? WHERE ORDEM = ? AND PRODUTO = ?`, [quantidade, quantidade, pedido, produto]);
  await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET SITUACAO = ? WHERE CODIGO = ?`, [finalizar ? 'FI' : 'FP', pedido]);
  return r.insertId;
}

async function gerar(ctx) {
  const T = u.T;
  await apagarAnteriores();
  let qtd = 0;

  // 1. Aguardando (Rafael)
  await criar(3, 31, 4, OBS.aguardando);
  qtd++;

  // 2. Em compra por cotação → orçamento (Carla): cotação com a solicitação, respostas, menores marcados e orçamento gerado
  const sCotacao = await criar(2, 32, 30, OBS.cotacao, 12);
  const cot = u.idDe(await u.api('POST', '/cotacoes_compra/', {
    filial: 1, comprador: 3, setor: 2, centro_custo: 0, prazo_resposta: `${u.dia(3)} 17:00`, mensagem_fornecedor: '', observacoes: MARCA_COTACAO,
    itens: [{ produto: 32, quantidade: 30, solicitacao: sCotacao }], fornecedores: [{ fornecedor: 5 }, { fornecedor: 11 }],
  }));
  await u.api('PUT', `/cotacoes_compra/${cot}/respostas/5`, { contato_nome: 'Ana', prazos_dias: '28', tipo_frete: 'C', prazo_entrega_dias: 7, itens: [{ produto: 32, preco: 18.9 }] });
  await u.api('PUT', `/cotacoes_compra/${cot}/respostas/11`, { contato_nome: 'Fixapro vendas', prazos_dias: '30', tipo_frete: 'C', prazo_entrega_dias: 10, itens: [{ produto: 32, preco: 21.4 }] });
  await u.api('POST', `/cotacoes_compra/${cot}/marcar_menores`, {});
  await u.api('POST', `/cotacoes_compra/${cot}/gerar_orcamentos`, { tipo_recebimento: 2 });
  qtd++;

  // 3. Em compra por vínculo direto (Juliana): orçamento em aberto e "Vincular a orçamento/pedido"
  const sVinculo = await criar(4, 33, 6, OBS.vinculo, 20);
  const orcVinculo = await orcamentoPelaNecessidade(7, 33, 6);
  // O orçamento acima já ligou a solicitação (Necessidade de compra); para o caso do vínculo à mão, desfaz e vincula de novo
  await u.api('POST', '/solicitacoes_compra/vinculo/desvincular', { chave: `P-${sVinculo}` });
  await u.api('POST', '/solicitacoes_compra/vinculo', { chave: `P-${sVinculo}`, orcamento: orcVinculo });
  qtd++;

  // 4. Pedido com previsão de entrega (Marcos): orçamento pela Necessidade de compra, aprovado e finalizado
  await criar(5, 34, 10, OBS.previsao, 10);
  const pedPrevisao = await orcamentoPelaNecessidade(6, 34, 10);
  await virarPedido(pedPrevisao, 6);
  qtd++;

  // 5. Faturamento parcial (Carla): pedido de 20, nota com 8 → continua em compra, "recebido 8 de 20"
  await criar(2, 35, 20, OBS.parcial, 8);
  const pedParcial = await orcamentoPelaNecessidade(4, 35, 20);
  await virarPedido(pedParcial, 3);
  await faturar(pedParcial, 35, 8, { diasAtras: 1, numero: 8801 });
  qtd++;

  // 6. Atendida pela nota (Rafael): pedido de 12 faturado todo → atendida, com a data de entrada da nota
  await criar(3, 36, 12, OBS.atendida, 5);
  const pedAtendida = await orcamentoPelaNecessidade(10, 36, 12);
  await virarPedido(pedAtendida, -2);
  await faturar(pedAtendida, 36, 12, { diasAtras: 3, numero: 8802, finalizar: true });
  qtd++;

  // 7. Pedido cancelado pelo SAX desktop (Juliana): a situação gravada continua "atendida"; a tela mostra "Aguardando · pedido X cancelado"
  await criar(4, 37, 15, OBS.desktop, 9);
  const pedDesktop = await orcamentoPelaNecessidade(8, 37, 15);
  await virarPedido(pedDesktop, 4);
  await u.sql(`UPDATE ${T('principal', 'cad_comp')} SET SITUACAO = 'CA', DATA_CANCELAMENTO = ? WHERE CODIGO = ?`, [`${u.dia(-1)} 15:10:00`, pedDesktop]);
  qtd++;

  // 8. Pedido cancelado pelo SAX Web (Marcos): a solicitação volta para aguardando na hora (histórico e aviso no sino)
  await criar(5, 39, 5, OBS.web, 7);
  const pedWeb = await orcamentoPelaNecessidade(12, 39, 5);
  await virarPedido(pedWeb, 5);
  await u.api('POST', `/orcamentos_compra/${pedWeb}/cancelar`, { motivo: 'Fornecedor sem estoque; vamos comprar em outro.' });
  qtd++;

  if (ctx && ctx.contagem) ctx.contagem['Solicitações em compra'] = qtd;
  return { qtd, cotacao: cot, orcamentos: { vinculo: orcVinculo, previsao: pedPrevisao, parcial: pedParcial, atendida: pedAtendida, desktop: pedDesktop, web: pedWeb } };
}

module.exports = { gerar, MARCA };

// node demo/dados/solicitacoes_em_compra.js   (com a API demo no ar; DEMO_API=http://localhost:PORTA para outra porta)
if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const r = await gerar();
    console.log(`solicitacoes_em_compra: ${r.qtd} solicitações; cotação ${r.cotacao}; orçamentos/pedidos ${JSON.stringify(r.orcamentos)}`);
    if (u.falhas.length) u.falhas.forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
