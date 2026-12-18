// Loja Integrada (simulador): integração da empresa 1 ligada ao simulador (demo/lojaintegrada_simulado.js, porta 3095 —
// nada sai da máquina), gravada pela API em duas vezes (o histórico mostra uma alteração), de-para das formas de
// pagamento da loja (PagSeguro e Mercado Pago no cartão, PIX; o boleto fica de propósito sem de-para, para cair no tipo
// padrão com a pendência), cupom → vendedor, produtos do demo ligados aos ids da loja e pedidos fictícios importados
// pela API em duas leituras: na 2ª, um boleto pago vira pedido aprovado e um pedido cancelado na loja é cancelado no SAX.
// Ficam pedidos importados, orçamentos, cancelados e com erro/pendência para a tela e os prints. Por fim o estoque e o
// preço dos ligados vão à loja pela fila (um código que a loja não tem, 990001, fica com o erro na fila).
// Sozinho: node demo/dados/lojaintegrada.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_LOJAINTEGRADA || 3095;
const URL_LOJA = `http://127.0.0.1:${PORTA}`;
const CUPOM = 'VENDEDOR10';
// id do produto na loja → posição do produto do demo (o 509 fica sem ligação: pendência de produto não encontrado)
const IDS_LOJA = [501, 502, 503, 504];

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.log(texto);
}

async function limpar() {
  const T = u.T;
  const orcas = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE LOJA_INTEGRADA = 'S'`).catch(() => []);
  if (orcas.length) {
    const ids = orcas.map((o) => Number(o.c));
    for (const t of ['pro_orca', 'par_orca', 'ser_orca', 'obs_orc']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    // Notas e rastreios fictícios do teste de ponta a ponta (demo/testar_lojaintegrada.js)
    await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE COD_ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE PEDIDO IN (${ids.join(',')}) AND NUMERO_CLI_FOR = 'LOJAINT-DEMO'`).catch(() => {});
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${ids.join(',')})`);
  }
  await u.sql(`DELETE FROM ${T('publico', 'produto_lojaintegrada_filial')} WHERE EMPRESA_ID = 1`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'produto_lojaintegrada_ids')} WHERE EMPRESA_ID = 1`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'LOJA_INTEGRADA'`).catch(() => {});
  for (const [b, t] of [['principal', 'integracao_lojaintegrada_pagamento'], ['principal', 'pedido_lojaintegrada'], ['xlog', 'log_lojaintegrada']]) {
    if (await u.existeTabela(b, t)) await u.sql(`DELETE FROM ${T(b, t)}`);
  }
  await u.sql(`DELETE FROM ${T('principal', 'vendedores_sax_lojaintegrada')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'integracao_lojaintegrada_set_es')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'integracao_lojaintegrada')}`);
}

async function simulador(rota, corpo) {
  const r = await fetch(`${URL_LOJA}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.json();
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'pedido_lojaintegrada'))) { aviso(ctx, 'Loja Integrada: rode antes o scripts_banco/script_integracao_lojaintegrada.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_lojaintegrada')}`);
  if (existe.qtd > 0) { aviso(ctx, 'Loja Integrada: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try {
    await fetch(`${URL_LOJA}/_simulador/reiniciar`, { method: 'POST' });
  } catch (e) { aviso(ctx, `Loja Integrada: simulador fora do ar em ${URL_LOJA} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../lojaintegrada_simulado');

  const tipos = await u.sql(`SELECT CODIGO codigo, IFNULL(CARTAO, 'N') cartao FROM ${T('financeiro', 'tip_rece')}
    WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY (IFNULL(CARTAO, 'N') = 'S') DESC, CODIGO`);
  if (tipos.length < 2) { aviso(ctx, 'Loja Integrada: o demo precisa de pelo menos dois tipos de recebimento ativos da empresa 1'); return 0; }
  const cartao = tipos[0];
  const outros = tipos.slice(1);
  const [setor] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const vendedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
  const [tabela] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [tr] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  if (tr) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET transacao_venda = ? WHERE empresa_id = 1 AND IFNULL(transacao_venda, 0) = 0`, [tr.c]);

  // Empresa 1: 1ª gravação desligada (endereço e chaves), 2ª liga e escolhe as regras — o histórico mostra a alteração
  await u.api('PUT', '/integracao/lojaintegrada/empresa/1', { ativo: 'N', url: URL_LOJA, chave_api: sim.CHAVE_API, chave_aplicacao: sim.CHAVE_APLICACAO });
  const desde = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  await u.api('PUT', '/integracao/lojaintegrada/empresa/1', {
    ativo: 'S', processado_por: 'WEB', tipo_recebimento_padrao_id: outros[0].codigo, importar_pagos: 'S', pagos_como: 'PEDIDO',
    importar_aguardando: 'S', importar_em_analise: 'S', cancelar_no_sax: 'S', setor_pedido_id: setor ? setor.c : null,
    vendedor_padrao_id: vendedores[0] ? vendedores[0].c : null, frete_pedido: 'C', ultima_leitura_pedidos: desde,
    setores_estoque: setor ? [setor.c] : [], vendedores_cupom: vendedores[1] ? [{ cupom: CUPOM, vendedor: vendedores[1].c }] : [],
    // Fila de envio à loja (etapas 3 a 5): estoque, preço com custo, nota, situação ao faturar, rastreio e cancelamento
    integrar_estoque: 'S', calculo_estoque: 'ESTOQUE_ATUAL', integrar_preco: 'S', tabela_preco_produto_id: tabela ? tabela.c : null, enviar_custo: 'S',
    enviar_nota: 'S', situacao_faturado: 'pedido_em_separacao', enviado_ao_faturar: 'N', enviar_rastreio: 'S', enviar_cancelamento: 'S', conferencia_noturna: 'S',
  });
  const teste = await u.api('POST', '/integracao/lojaintegrada/testar', { empresa_id: 1 });
  if (!teste || !teste.ok) aviso(ctx, `Loja Integrada: o teste de conexão com o simulador falhou (${teste && teste.motivo})`);
  await u.api('PUT', '/integracao/lojaintegrada/empresa/1/pagamentos', {
    formas: [
      { forma: 'pagsegurov2', descricao: 'PagSeguro (cartão)', tipo_recebimento_id: cartao.codigo },
      { forma: 'mercadopagov1', descricao: 'Mercado Pago (cartão)', tipo_recebimento_id: cartao.codigo },
      { forma: 'pagali-pix', descricao: 'PIX', tipo_recebimento_id: outros[0].codigo },
    ],
  });

  // Produtos do demo ligados aos ids da loja
  const produtos = await u.sql(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(BLOQ_RECALC, 'N') <> 'S' ORDER BY CODIGO LIMIT ${IDS_LOJA.length}`);
  if (produtos.length < IDS_LOJA.length) { aviso(ctx, 'Loja Integrada: o demo precisa de 4 produtos ativos'); return 0; }
  for (let i = 0; i < IDS_LOJA.length; i += 1) {
    await u.sql(`INSERT INTO ${T('publico', 'produto_lojaintegrada_ids')} (PRODUTO_ID, LOJAINTEGRADA_ID, EMPRESA_ID) VALUES (?, ?, 1)`, [produtos[i].c, String(IDS_LOJA[i])]);
    await u.sql(`INSERT INTO ${T('publico', 'produto_lojaintegrada_filial')} (PRODUTO_ID, EMPRESA_ID, INTEGRAR_LOJAINTEGRADA, PRAZO_ADICIONAL) VALUES (?, 1, 'S', 0)`, [produtos[i].c]);
  }
  const item = (i, quantidade, preco) => ({ produto: IDS_LOJA[i], sku: `LI-${IDS_LOJA[i]}`, nome: produtos[i].d, quantidade, preco });

  // Pedidos na loja simulada
  const pago = await simulador('/_simulador/pedido', { situacao: 'pedido_pago', pagamento: 'pagsegurov2', parcelas: 3, itens: [item(0, 2, 89.9), item(1, 1, 149)] });
  const boleto = await simulador('/_simulador/pedido', { situacao: 'aguardando_pagamento', pagamento: 'boleto', frete: 0, itens: [item(2, 3, 39.5)] });
  await simulador('/_simulador/pedido', { situacao: 'pagamento_em_analise', pagamento: 'mercadopagov1', parcelas: 2, itens: [item(3, 1, 259)] });
  const cancelar = await simulador('/_simulador/pedido', { situacao: 'pedido_pago', pagamento: 'pagali-pix', cupom: CUPOM, desconto: 10, itens: [item(1, 2, 149)] });
  await simulador('/_simulador/pedido', { situacao: 'pedido_pago', pagamento: 'pagali-pix', itens: [{ produto: 509, sku: 'LI-509', nome: 'Caneca personalizada', quantidade: 2, preco: 39.9 }, item(0, 1, 89.9)] });
  await simulador('/_simulador/pedido', { situacao: 'pedido_pago', pagamento: 'pagsegurov2', cnpj: '11222333000181', envio: 'sedex', frete: 49.9, itens: [item(2, 10, 35)] });

  const r1 = await u.api('POST', '/integracao/lojaintegrada/empresa/1/sincronizar', {}, { tolerar: true });
  // Na loja: o boleto é pago e um pedido pago é cancelado; a 2ª leitura aprova e cancela no SAX
  await new Promise((ok) => setTimeout(ok, 1100));
  await simulador(`/_simulador/pedido/${boleto.numero}`, { situacao: 'pedido_pago' });
  await simulador(`/_simulador/pedido/${cancelar.numero}`, { situacao: 'pedido_cancelado' });
  const r2 = await u.api('POST', '/integracao/lojaintegrada/empresa/1/sincronizar', {}, { tolerar: true });
  if (!ctx || !ctx.avisos) console.log('Loja Integrada:', r1 && r1.message, '|', r2 && r2.message, '| pedido pago', pago.numero);

  // Estoque e preço de todos os ligados pela fila (um código que a loja não tem fica com o erro na fila, para a tela)
  await u.sql(`INSERT INTO ${T('publico', 'produto_lojaintegrada_ids')} (PRODUTO_ID, LOJAINTEGRADA_ID, EMPRESA_ID) VALUES (?, '990001', 1)`, [produtos[3].c]);
  await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/conferir', {}, { tolerar: true });
  await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/enviar', {}, { tolerar: true });

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('principal', 'integracao_lojaintegrada')}) empresas,
    (SELECT COUNT(*) FROM ${T('principal', 'integracao_lojaintegrada_pagamento')}) formas, (SELECT COUNT(*) FROM ${T('xlog', 'log_lojaintegrada')}) chamadas,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_lojaintegrada')}) pedidos, (SELECT COUNT(*) FROM ${T('principal', 'pedido_lojaintegrada')} WHERE SITUACAO = 'E') erros`);
  if (ctx && ctx.contagem) ctx.contagem['Loja Integrada (empresas/formas/chamadas/pedidos/erros)'] = `${r.empresas}/${r.formas}/${r.chamadas}/${r.pedidos}/${r.erros}`;
  else console.log('Loja Integrada:', r, teste && teste.ok ? 'conexão ok' : 'conexão com falha');
  return Number(r.empresas) || 0;
}

module.exports = { gerar, limpar, URL_LOJA, CUPOM, IDS_LOJA };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Loja Integrada: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
