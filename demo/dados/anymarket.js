// AnyMarket (simulador): integração da empresa 1 ligada ao simulador (demo/anymarket_simulado.js, porta 3104 — nada sai
// da máquina), gravada pela API em duas vezes (o histórico mostra uma alteração): token cifrado, setores de estoque,
// vendedores por marketplace (Mercado Livre premium e clássico, Shopee sem frete no pedido), intermediador do Mercado
// Livre e da Shopee (o Magalu fica sem, para a pendência), transportadora pelo código do envio, produtos do demo ligados por SKU (e um pelo próprio código, sem vínculo), o
// kit do demo ligado a um SKU e pedidos fictícios importados pela API em duas leituras do feed: na 2ª, um pedido
// aguardando pagamento é pago e um pedido pago é cancelado na AnyMarket. Ficam pedidos importados, orçamento, cancelado,
// Full, com erro de produto não ligado e cliente PJ para a tela e os prints. Por fim o estoque e o preço dos ligados vão
// à AnyMarket pela fila (um SKU que a AnyMarket recusa, AM-990001, fica com o erro na fila).
// Sozinho: node demo/dados/anymarket.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_ANYMARKET || 3104;
const URL_ANYMARKET = `http://127.0.0.1:${PORTA}`;
const SKU = (codigo) => `AM-${codigo}`;

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.log(texto);
}

async function limpar() {
  const T = u.T;
  if (await u.existeTabela('principal', 'pedido_anymarket')) {
    const orcas = await u.sql(`SELECT DISTINCT PEDIDO_ID c FROM ${T('principal', 'pedido_anymarket')} WHERE IFNULL(PEDIDO_ID, 0) > 0`);
    if (orcas.length) {
      const ids = orcas.map((o) => Number(o.c));
      for (const t of ['pro_orca', 'par_orca', 'ser_orca', 'obs_orc']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
      // Notas e rastreios fictícios do teste de ponta a ponta (demo/testar_anymarket.js)
      await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE COD_ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
      await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE PEDIDO IN (${ids.join(',')}) AND NUMERO_CLI_FOR = 'ANYMARKET-DEMO'`).catch(() => {});
      await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${ids.join(',')})`);
    }
  }
  for (const t of ['produto_anymarket_filial', 'produto_anymarket_ids', 'grade_anymarket_filial', 'grade_anymarket_ids', 'padronizado_anymarket_ids']) {
    if (await u.existeTabela('publico', t)) await u.sql(`DELETE FROM ${T('publico', t)} WHERE EMPRESA_ID = 1`);
  }
  await u.sql(`DELETE FROM ${T('publico', 'fornecedor_marketplaces_ids')} WHERE MARKETPLACE = 'ANYMARKET'`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'transportadora_anymarket')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'fornecedor_anymarket_estados')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'ANYMARKET'`).catch(() => {});
  for (const [b, t] of [['principal', 'pedido_anymarket'], ['xlog', 'log_anymarket']]) {
    if (await u.existeTabela(b, t)) await u.sql(`DELETE FROM ${T(b, t)}`);
  }
  await u.sql(`DELETE FROM ${T('principal', 'vendedores_sax_anymarket')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'integracao_anymarket_setor_est')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'integracao_anymarket')}`).catch(() => {});
}

async function simulador(rota, corpo) {
  const r = await fetch(`${URL_ANYMARKET}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.json();
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'pedido_anymarket'))) { aviso(ctx, 'AnyMarket: rode antes o scripts_banco/script_integracao_anymarket.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_anymarket')}`);
  if (existe.qtd > 0) { aviso(ctx, 'AnyMarket: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try {
    await fetch(`${URL_ANYMARKET}/_simulador/reiniciar`, { method: 'POST' });
  } catch (e) { aviso(ctx, `AnyMarket: simulador fora do ar em ${URL_ANYMARKET} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../anymarket_simulado');

  const [tipo] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY (IFNULL(CARTAO, 'N') = 'S') DESC, CODIGO LIMIT 1`);
  if (!tipo) { aviso(ctx, 'AnyMarket: o demo precisa de um tipo de recebimento ativo da empresa 1'); return 0; }
  const setores = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
  const vendedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 3`);
  const [tabela] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [tr] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  if (tr) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET transacao_venda = ? WHERE empresa_id = 1 AND IFNULL(transacao_venda, 0) = 0`, [tr.c]);
  if (!setores.length || vendedores.length < 2) { aviso(ctx, 'AnyMarket: o demo precisa de um setor da empresa 1 e de dois vendedores ativos'); return 0; }

  // Empresa 1: 1ª gravação desligada (endereço e token), 2ª liga e escolhe as regras — o histórico mostra a alteração
  await u.api('PUT', '/integracao/anymarket/empresa/1', { ativo: 'N', url: URL_ANYMARKET, token: sim.TOKEN });
  await u.api('PUT', '/integracao/anymarket/empresa/1', {
    ativo: 'S', processado_por: 'WEB', tipo_recebimento_padrao_id: tipo.c, importar_pagos: 'S', pagos_como: 'PEDIDO',
    importar_pendentes: 'S', importar_fulfillment: 'S', remover_full_sem_endereco: 'N', cancelar_no_sax: 'S', cancelar_aprovados: 'S',
    data_pedido: 'DATA_ANYMARKET', produto_pedido_por: 'SKU', setor_pedido_id: setores[0].c, vendedor_padrao_id: vendedores[0].c,
    confirmar_feed: 'S', integrar_estoque: 'S', calculo_estoque: 'ESTOQUE_ATUAL', produto_estoque_por: 'SKU', setores: setores.map((s) => s.c),
    integrar_preco: 'S', tabela_preco_produto_id: tabela ? tabela.c : null,
    vendedores: [
      { marketplace: 'MERCADO_LIVRE', vendedor: vendedores[1].c, gerar_parcela: 'UNICA', tipo_anuncio: 'MERCADOLIVRE_PREMIUM', preencher_frete: 'S' },
      { marketplace: 'MERCADO_LIVRE', vendedor: vendedores[1].c, gerar_parcela: 'TODAS', tipo_anuncio: 'MERCADOLIVRE_CLASSICO', preencher_frete: 'S' },
      { marketplace: 'SHOPEE', vendedor: (vendedores[2] || vendedores[1]).c, gerar_parcela: 'UNICA', tipo_anuncio: 'TODOS', preencher_frete: 'N' },
    ],
  });
  const teste = await u.api('POST', '/integracao/anymarket/testar', { empresa_id: 1 }, { tolerar: true });
  if (!teste || !teste.ok) aviso(ctx, `AnyMarket: o teste de conexão com o simulador falhou (${teste && teste.motivo})`);

  // Intermediador do Mercado Livre (fornecedor fictício do demo) e transportadora pelo código do envio
  const [ml] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL LIKE 'Mercado Livre%' ORDER BY CODIGO LIMIT 1`);
  if (ml) await u.sql(`INSERT IGNORE INTO ${T('publico', 'fornecedor_marketplaces_ids')} (FORNECEDOR_ID, MARKETPLACE_ID, MARKETPLACE) VALUES (?, 'MERCADO_LIVRE', 'ANYMARKET')`, [ml.c]);
  const [shopee] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL LIKE '%Comércio Digital%' ORDER BY CODIGO LIMIT 1`);
  if (shopee) await u.sql(`INSERT IGNORE INTO ${T('publico', 'fornecedor_marketplaces_ids')} (FORNECEDOR_ID, MARKETPLACE_ID, MARKETPLACE) VALUES (?, 'SHOPEE', 'ANYMARKET')`, [shopee.c]);
  // O Magazine Luiza fica de propósito sem intermediador: o pedido dele fica com a pendência para a tela
  const [transp] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL LIKE 'Transportes%' ORDER BY CODIGO LIMIT 1`);
  if (transp) await u.api('PUT', `/integracao/anymarket/transportadora/${transp.c}`, { codigos: ['MERCADO_ENVIOS', 'SHOPEE_XPRESS'], estados: [] }, { tolerar: true });

  // Produtos do demo ligados por SKU e pelo id do produto na AnyMarket (pela API, com o histórico); o 5º fica marcado sem
  // códigos (no pedido vale o próprio código; o preço dele fica com o erro na fila)
  const produtos = await u.sql(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(BLOQ_RECALC, 'N') <> 'S' ORDER BY CODIGO LIMIT 5`);
  if (produtos.length < 5) { aviso(ctx, 'AnyMarket: o demo precisa de 5 produtos ativos'); return 0; }
  for (let i = 0; i < 5; i += 1) {
    await u.api('PUT', `/integracao/anymarket/vinculos/produto/${produtos[i].c}`, {
      empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: i === 2 ? 3 : 0, controle_preco: i === 1 ? 'SKU_MARKETPLACE' : 'SKU', codigos: i < 4 ? [SKU(produtos[i].c), { codigo: String(81000 + i), tipo: 'ID' }] : [] }],
    });
  }
  // Anúncios do produto com o preço por anúncio (SKU_MARKETPLACE) no Mercado Livre e na Shopee
  await simulador('/_simulador/anuncio', { partnerId: SKU(produtos[1].c), marketPlace: 'MERCADO_LIVRE', price: 149 });
  await simulador('/_simulador/anuncio', { partnerId: SKU(produtos[1].c), marketPlace: 'SHOPEE', price: 149 });
  const [kit] = await u.sql(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${T('publico', 'cad_padr')} ORDER BY CODIGO LIMIT 1`);
  if (kit) await u.api('PUT', `/integracao/anymarket/vinculos/padronizado/${kit.c}`, { empresas: [{ empresa_id: 1, codigos: [`KIT-${kit.c}`] }] }, { tolerar: true });
  const item = (i, quantidade, preco, extra = {}) => ({ partnerId: SKU(produtos[i].c), titulo: produtos[i].d, quantidade, preco, ...extra });

  // Pedidos na AnyMarket simulada
  await simulador('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', parcelas: 3, itens: [item(0, 2, 89.9), item(1, 1, 149)] });
  await simulador('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', itens: [item(2, 1, 259, { listingType: 'gold_pro' })], frete: 0 });
  const pendente = await simulador('/_simulador/pedido', { marketPlace: 'SHOPEE', status: 'PENDING', metodo: 'Boleto', itens: [item(3, 3, 39.5)] });
  const cancelar = await simulador('/_simulador/pedido', { marketPlace: 'MAGAZINE_LUIZA', itens: [item(1, 2, 149)], desconto: 10 });
  await simulador('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', fulfillment: true, itens: [item(0, 1, 89.9)] });
  await simulador('/_simulador/pedido', { marketPlace: 'SHOPEE', itens: [{ partnerId: 'AM-SEM-VINCULO', titulo: 'Caneca personalizada', quantidade: 2, preco: 39.9 }, item(0, 1, 89.9)] });
  await simulador('/_simulador/pedido', { marketPlace: 'SHOPEE', cnpj: '11222333000181', frete: 49.9, itens: [item(2, 10, 35), { partnerId: String(produtos[4].c), titulo: produtos[4].d, quantidade: 1, preco: 19.9 }] });
  await simulador('/_simulador/pedido', { marketPlace: 'MAGAZINE_LUIZA', itens: [item(3, 1, 39.5)] });
  if (kit) await simulador('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', itens: [{ partnerId: `KIT-${kit.c}`, titulo: kit.d, quantidade: 1, preco: 499 }] });

  const r1 = await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {}, { tolerar: true });
  // Na AnyMarket: o pedido aguardando pagamento é pago e um pedido pago é cancelado; a 2ª leitura aprova e cancela no SAX
  await simulador(`/_simulador/pedido/${pendente.id}`, { status: 'PAID_WAITING_SHIP' });
  await simulador(`/_simulador/pedido/${cancelar.id}`, { status: 'CANCELED' });
  const r2 = await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {}, { tolerar: true });
  if (!ctx || !ctx.avisos) console.log('AnyMarket:', r1 && r1.message, '|', r2 && r2.message);

  // Estoque e preço de todos os ligados pela fila (um SKU que a AnyMarket recusa fica com o erro na fila, para a tela)
  await u.sql(`INSERT INTO ${T('publico', 'produto_anymarket_ids')} (PRODUTO_ID, ANYMARKET_ID, EMPRESA_ID, TIPO_CODIGO) VALUES (?, 'AM-990001', 1, 'SKU')`, [produtos[3].c]);
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/conferir', {}, { tolerar: true });
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {}, { tolerar: true });

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('principal', 'integracao_anymarket')}) empresas,
    (SELECT COUNT(*) FROM ${T('xlog', 'log_anymarket')}) chamadas, (SELECT COUNT(*) FROM ${T('principal', 'pedido_anymarket')}) pedidos,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_anymarket')} WHERE SITUACAO = 'IMPORTADO') importados,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_anymarket')} WHERE SITUACAO = 'COM_ERRO') erros,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_anymarket')} WHERE SITUACAO = 'CANCELADO') cancelados,
    (SELECT COUNT(*) FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'ANYMARKET') fila`);
  if (ctx && ctx.contagem) ctx.contagem['AnyMarket (empresas/chamadas/pedidos/importados/erros/cancelados/fila)'] = `${r.empresas}/${r.chamadas}/${r.pedidos}/${r.importados}/${r.erros}/${r.cancelados}/${r.fila}`;
  else console.log('AnyMarket:', r, teste && teste.ok ? 'conexão ok' : 'conexão com falha');
  return Number(r.empresas) || 0;
}

module.exports = { gerar, limpar, URL_ANYMARKET, SKU };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('AnyMarket: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
