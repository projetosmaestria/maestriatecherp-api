// SIS eCommerce (simulador): integração da empresa 1 ligada ao simulador (demo/sisecommerce_simulado.js, porta 3085 —
// nada sai da máquina), gravada pela API em duas vezes (o histórico mostra uma alteração), de-para das formas de
// pagamento da loja (cartão e PIX; o boleto fica de propósito sem de-para, para cair no tipo padrão com a pendência),
// cupom → vendedor, canais de venda → intermediador, forma de envio → transportadora, produtos do demo ligados aos SKUs
// da loja e pedidos fictícios importados pela API em duas leituras: na 2ª, o orçamento do boleto aparece no status dos
// pedidos e vira pedido aprovado. Ficam pedidos, orçamentos e um pedido com erro (produto sem vínculo) para a tela e os
// prints. Por fim o estoque e o preço dos ligados vão à loja pela fila (o código 990001, que a loja não tem, fica com
// o erro na fila).
// Sozinho: node demo/dados/sisecommerce.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_SISECOMMERCE || 3085;
const URL_LOJA = `http://127.0.0.1:${PORTA}`;
const CUPOM = 'VENDEDORA10';
// SKU na loja → posição do produto do demo (o SKU "SEM-VINCULO" do pedido 9004 fica sem ligação: pedido com erro)
const SKUS = ['880001', '880002', '880003'];
const STATUS_PEDIDO = 2;
const STATUS_ORCAMENTO = 1;

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.log(texto);
}

async function limpar() {
  const T = u.T;
  const orcas = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE SISECOMMERCE = 'S'`).catch(() => []);
  if (orcas.length) {
    const ids = orcas.map((o) => Number(o.c));
    for (const t of ['pro_orca', 'par_orca', 'ser_orca', 'obs_orc']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${ids.join(',')})`);
  }
  await u.sql(`DELETE FROM ${T('publico', 'produto_sisecommerce_filial')} WHERE EMPRESA_ID = 1`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'produto_sisecommerce_ids')} WHERE EMPRESA_ID = 1`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'fornecedor_marketplaces_ids')} WHERE MARKETPLACE = 'SISECOMMERCE'`).catch(() => {});
  await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET SISECOMMERCE_ID = NULL WHERE IFNULL(SISECOMMERCE_ID, '') <> ''`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'SISECOMMERCE'`).catch(() => {});
  for (const [b, t] of [['principal', 'integracao_sisecommerce_pagamento'], ['principal', 'pedido_sisecommerce'], ['xlog', 'log_sisecommerce']]) {
    if (await u.existeTabela(b, t)) await u.sql(`DELETE FROM ${T(b, t)}`);
  }
  await u.sql(`DELETE FROM ${T('principal', 'vendedores_sax_sisecommerce')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'integracao_sisecommerce_setor_est')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'integracao_sisecommerce')}`);
}

async function simulador(rota, corpo) {
  const r = await fetch(`${URL_LOJA}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.json();
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'pedido_sisecommerce'))) { aviso(ctx, 'SIS eCommerce: rode antes o scripts_banco/script_integracao_sisecommerce.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_sisecommerce')}`);
  if (existe.qtd > 0) { aviso(ctx, 'SIS eCommerce: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try {
    await fetch(`${URL_LOJA}/_simulador/reiniciar`, { method: 'POST' });
  } catch (e) { aviso(ctx, `SIS eCommerce: simulador fora do ar em ${URL_LOJA} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../sisecommerce_simulado');

  const tipos = await u.sql(`SELECT CODIGO codigo, IFNULL(CARTAO, 'N') cartao FROM ${T('financeiro', 'tip_rece')}
    WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY (IFNULL(CARTAO, 'N') = 'S') DESC, CODIGO`);
  if (tipos.length < 2) { aviso(ctx, 'SIS eCommerce: o demo precisa de pelo menos dois tipos de recebimento ativos da empresa 1'); return 0; }
  const cartao = tipos[0];
  const outros = tipos.slice(1);
  const [setor] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const vendedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
  const [tabela] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const fornecedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 3`);
  if (fornecedores.length < 3) { aviso(ctx, 'SIS eCommerce: o demo precisa de 3 fornecedores ativos (intermediadores e transportadora)'); return 0; }
  const [centro] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`).catch(() => []);
  const [tr] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  if (tr) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET transacao_venda = ? WHERE empresa_id = 1 AND IFNULL(transacao_venda, 0) = 0`, [tr.c]);

  // Empresa 1: 1ª gravação desligada (endereço, apelido e token), 2ª liga e escolhe as regras — o histórico mostra a alteração
  await u.api('PUT', '/integracao/sisecommerce/empresa/1', { ativo: 'N', url: URL_LOJA, apelido_loja: sim.APELIDO, token: sim.TOKEN });
  await u.api('PUT', '/integracao/sisecommerce/empresa/1', {
    ativo: 'S', processado_por: 'WEB', status_pedido_id: STATUS_PEDIDO, status_orcamento_id: STATUS_ORCAMENTO,
    tipo_recebimento_padrao_id: outros[0].codigo, setor_pedido_id: setor ? setor.c : null, vendedor_padrao_id: vendedores[0] ? vendedores[0].c : null,
    transportadora_padrao_id: fornecedores[2].c, frete_pedido: 'C', separar_produtos: 'N', calcular_ipi: 'N', estoque_ao_importar: 'S',
    setores_estoque: setor ? [setor.c] : [], vendedores_cupom: vendedores[1] ? [{ cupom: CUPOM, vendedor: vendedores[1].c }] : [],
    integrar_estoque: 'S', calculo_estoque: 'ESTOQUE_ATUAL', integrar_preco: 'S', tabela_preco_produto_id: tabela ? tabela.c : null, conferencia_noturna: 'S',
  });
  const teste = await u.api('POST', '/integracao/sisecommerce/testar', { empresa_id: 1 });
  if (!teste || !teste.ok) aviso(ctx, `SIS eCommerce: o teste de conexão com o simulador falhou (${teste && (teste.motivo || teste.message)})`);
  await u.api('PUT', '/integracao/sisecommerce/empresa/1/pagamentos', {
    formas: [
      { forma: '11', descricao: 'Cartão de crédito', tipo_recebimento_id: cartao.codigo },
      { forma: '12', descricao: 'PIX', tipo_recebimento_id: outros[0].codigo },
    ],
  });
  // Canais de venda → intermediador (com filial e centro de custo) e forma de envio → transportadora
  await u.api('PUT', '/integracao/sisecommerce/canais', {
    canais: [
      { canal: sim.CANAIS.loja.nome, fornecedor: fornecedores[0].c, filial: 1, centro_custo: centro ? centro.c : null },
      { canal: sim.CANAIS.marketplace.nome, fornecedor: fornecedores[1].c, filial: 1 },
    ],
    envios: [{ forma_envio: String(sim.ENVIOS.pac.id), fornecedor: fornecedores[2].c }],
  });

  // Produtos do demo ligados aos SKUs da loja
  const produtos = await u.sql(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(BLOQ_RECALC, 'N') <> 'S' ORDER BY CODIGO LIMIT ${SKUS.length}`);
  if (produtos.length < SKUS.length) { aviso(ctx, `SIS eCommerce: o demo precisa de ${SKUS.length} produtos ativos`); return 0; }
  for (let i = 0; i < SKUS.length; i += 1) {
    await u.sql(`INSERT INTO ${T('publico', 'produto_sisecommerce_ids')} (PRODUTO_ID, SISECOMMERCE_ID, EMPRESA_ID) VALUES (?, ?, 1)`, [produtos[i].c, SKUS[i]]);
    await u.sql(`INSERT INTO ${T('publico', 'produto_sisecommerce_filial')} (PRODUTO_ID, EMPRESA_ID, INTEGRAR_SISECOMMERCE, PRAZO_ADICIONAL) VALUES (?, 1, 'S', 0)`, [produtos[i].c]);
  }
  // Mais um orçamento (fica em aberto) e um pedido de empresa (CNPJ) entregue por SEDEX (transportadora padrão)
  await simulador('/_simulador/pedido', { status_codigo: STATUS_ORCAMENTO, pagamento: 11, parcelas: 2, itens: [{ sku: SKUS[2], nome: produtos[2].d, qtd: 1, valor_unitario: 259 }] });
  await simulador('/_simulador/pedido', { status_codigo: STATUS_PEDIDO, pagamento: 12, cnpj: '11222333000181', envio: 'sedex', frete: 49.9, itens: [{ sku: SKUS[0], nome: produtos[0].d, qtd: 10, valor_unitario: 35 }] });

  const r1 = await u.api('POST', '/integracao/sisecommerce/empresa/1/sincronizar', {}, { tolerar: true });
  // Na loja o boleto é pago: o orçamento 9002 passa para o status dos pedidos e a 2ª leitura o aprova no SAX
  await simulador('/_simulador/pedido/9002', { status_codigo: STATUS_PEDIDO });
  const r2 = await u.api('POST', '/integracao/sisecommerce/empresa/1/sincronizar', {}, { tolerar: true });
  if (!ctx || !ctx.avisos) console.log('SIS eCommerce:', r1 && r1.message, '|', r2 && r2.message);

  // Estoque e preço de todos os ligados pela fila (um código que a loja não tem fica com o erro na fila, para a tela)
  await u.sql(`INSERT INTO ${T('publico', 'produto_sisecommerce_ids')} (PRODUTO_ID, SISECOMMERCE_ID, EMPRESA_ID) VALUES (?, '990001', 1)`, [produtos[1].c]);
  await u.api('POST', '/integracao/sisecommerce/empresa/1/fila/conferir', {}, { tolerar: true });
  await u.api('POST', '/integracao/sisecommerce/empresa/1/fila/enviar', {}, { tolerar: true });

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('principal', 'integracao_sisecommerce')}) empresas,
    (SELECT COUNT(*) FROM ${T('principal', 'integracao_sisecommerce_pagamento')}) formas, (SELECT COUNT(*) FROM ${T('xlog', 'log_sisecommerce')}) chamadas,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_sisecommerce')}) pedidos, (SELECT COUNT(*) FROM ${T('principal', 'pedido_sisecommerce')} WHERE SITUACAO = 'E') erros`);
  if (ctx && ctx.contagem) ctx.contagem['SIS eCommerce (empresas/formas/chamadas/pedidos/erros)'] = `${r.empresas}/${r.formas}/${r.chamadas}/${r.pedidos}/${r.erros}`;
  else console.log('SIS eCommerce:', r, teste && teste.ok ? 'conexão ok' : 'conexão com falha');
  return Number(r.empresas) || 0;
}

module.exports = { gerar, limpar, URL_LOJA, CUPOM, SKUS, STATUS_PEDIDO, STATUS_ORCAMENTO };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('SIS eCommerce: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
