// Magento 2 (simulador): integração da empresa 1 ligada ao simulador (demo/magento2_simulado.js, porta 3094 — nada sai
// da máquina) com token Bearer, gravada pela API em duas vezes (o histórico mostra uma alteração), de-para dos métodos de
// pagamento da loja (cartão da Pagar.me e do Mercado Pago, PIX e boleto; o "loja_credito_cliente" fica de propósito sem
// de-para, para cair no tipo padrão com a pendência) e a empresa 2 configurada com OAuth 1.0a, desligada.
// Etapa 2 (pedidos): SKUs do simulador ligados a produtos do demo (um SKU de propósito em dois produtos), integração da
// empresa 1 processada pela web, pedidos especiais no simulador (grade/configurável, bundle, SKU ambíguo, SKU desconhecido,
// sem CPF, CNPJ, vat_id) e duas importações pela API: na 2ª, um boleto pago vira pedido e um pedido cancelado na loja é
// cancelado no SAX. Ficam pedidos importados, orçamentos, cancelados e com erro/pendência para a tela e os prints.
// Etapas 3 a 5 (fila, estoque, preço e retorno): produtos ligados à loja na empresa 1, setores e tabelas da integração
// (preço base + grupo Wholesale), estoque e preço enviados pela fila, um pedido faturado no SAX (nota e rastreio
// fictícios, gravados direto no banco só para a tela) com comentário, fatura e envio na loja, um pedido cancelado pela tela
// de Vendas e cancelado na loja, e pendências com erro de propósito (SKU que não existe na loja; cancelamento de pedido já
// faturado na loja) para a listagem da fila e os prints.
// Etapa 6 (catálogo): opções do catálogo (conjunto "Roupas", medidas pelas características, "Tamanho de roupa/luva" →
// size), dois produtos simples com fotos fictícias (PNG gerado aqui), duas grades enviadas como configuráveis ("Cor" achado
// pelo nome, tamanhos pelo de-para) e duas com erro de propósito (característica sem atributo na loja; sem preço base).
// Lojas (sites) e vendedores: "Loja Demonstração" em uso por três produtos (não pode ser excluída), "Loja Atacado" sem uso,
// "Outlet" inativa, e um vendedor ligado à loja dos pedidos do simulador.
// Sozinho: node demo/dados/magento2.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_MAGENTO2 || 3094;
const URL_LOJA = `http://127.0.0.1:${PORTA}`;

async function limpar() {
  const T = u.T;
  // Pedidos gravados pelas importações anteriores (só os desta integração)
  const orcas = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE MAGENTO2 = 'S' AND IFNULL(MAGENTO2_ID, 0) > 0`).catch(() => []);
  if (orcas.length) {
    const ids = orcas.map((o) => Number(o.c));
    for (const t of ['pro_orca', 'par_orca', 'ser_orca', 'obs_orc']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${ids.join(',')})`);
  }
  await u.sql(`DELETE FROM ${T('publico', 'produto_magento2_filial')} WHERE EMPRESA_ID = 1 AND PRODUTO_ID IN (SELECT PRODUTO_ID FROM ${T('publico', 'produto_magento2_ids')} WHERE MAGENTO2_ID LIKE 'MAG-%')`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'produto_magento2_ids')} WHERE MAGENTO2_ID LIKE 'MAG-%'`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'MAGENTO2'`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE COD_RASTREIO LIKE 'DM%BR'`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE NUMERO_CLI_FOR = ?`, [MARCA_NOTA]).catch(() => {});
  if (await u.existeTabela('principal', 'integracao_magento2_pagamento')) await u.sql(`DELETE FROM ${T('principal', 'integracao_magento2_pagamento')}`);
  if (await u.existeTabela('principal', 'pedido_magento2')) await u.sql(`DELETE FROM ${T('principal', 'pedido_magento2')}`);
  if (await u.existeTabela('xlog', 'log_magento2')) await u.sql(`DELETE FROM ${T('xlog', 'log_magento2')}`);
  await u.sql(`DELETE FROM ${T('principal', 'vendedores_sax_magento2')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'loja_magento2')}`).catch(() => {}); // a marcação dos produtos e das grades sai junto (cascata)
  await u.sql(`DELETE FROM ${T('principal', 'integracao_magento2')}`);
  // Catálogo (etapa 6)
  for (const t of ['magento2_vinculo', 'magento2_foto', 'integracao_magento2_atributo']) if (await u.existeTabela('principal', t)) await u.sql(`DELETE FROM ${T('principal', t)}`);
  await u.sql(`DELETE FROM ${T('publico', 'produto_magento2_ids')} WHERE EMPRESA_ID = 1`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'produto_magento2_filial')} WHERE EMPRESA_ID = 1`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'grade_magento2_ids')} WHERE EMPRESA_ID = 1`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'grade_magento2_filial')} WHERE EMPRESA_ID = 1`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'fotos_prod')} WHERE DESCRICAO LIKE ?`, [`${MARCA_FOTO}%`]).catch(() => {});
}

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.warn(texto);
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'integracao_magento2_pagamento'))) { aviso(ctx, 'Magento 2: rode antes o scripts_banco/script_integracao_magento2.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_magento2')}`);
  if (existe.qtd > 0) { aviso(ctx, 'Magento 2: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try {
    await fetch(`${URL_LOJA}/_simulador/reiniciar`, { method: 'POST' });
  } catch (e) { aviso(ctx, `Magento 2: simulador fora do ar em ${URL_LOJA} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../magento2_simulado');

  // Tipos de recebimento da empresa 1: um de cartão (prazo do cartão), os demais à vista
  const tipos = await u.sql(`SELECT CODIGO codigo, IFNULL(CARTAO, 'N') cartao, TRIM(NOME) nome FROM ${T('financeiro', 'tip_rece')}
    WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY (IFNULL(CARTAO, 'N') = 'S') DESC, CODIGO`);
  if (tipos.length < 2) { aviso(ctx, 'Magento 2: o demo precisa de pelo menos dois tipos de recebimento ativos da empresa 1'); return 0; }
  const cartao = tipos[0];
  const outros = tipos.slice(1);
  const [forma] = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'cad_fpgt')} WHERE IFNULL(ATIVO, 'S') = 'S' AND IFNULL(NUM_PARCELAS, 1) > 1 ORDER BY CODIGO LIMIT 1`);

  // Empresa 1: Bearer, ligada ao simulador; a 2ª gravação (site e tipo padrão) fica no histórico
  await u.api('PUT', '/integracao/magento2/empresa/1', { ativo: 'N', url: URL_LOJA, autenticacao: 'BEARER', token: sim.TOKEN, modo_estoque: 'LEGADO' });
  await u.api('PUT', '/integracao/magento2/empresa/1', { ativo: 'S', website_id: 1, tipo_recebimento_padrao_id: outros[0].codigo });
  const teste = await u.api('POST', '/integracao/magento2/testar', { empresa_id: 1 });
  if (!teste || !teste.ok) aviso(ctx, `Magento 2: o teste de conexão com o simulador falhou (${teste && teste.motivo})`);

  await u.api('PUT', '/integracao/magento2/empresa/1/pagamentos', {
    metodos: [
      { metodo: 'pagarme_creditcard', descricao: 'Cartão de crédito (Pagar.me)', tipo_recebimento_id: cartao.codigo },
      { metodo: 'mercadopago_custom', descricao: 'Cartão (Mercado Pago)', tipo_recebimento_id: cartao.codigo, forma_pagamento_id: forma ? forma.codigo : null },
      { metodo: 'pagarme_pix', descricao: 'PIX (Pagar.me)', tipo_recebimento_id: outros[0].codigo },
      { metodo: 'pagarme_billet', descricao: 'Boleto (Pagar.me)', tipo_recebimento_id: (outros[1] || outros[0]).codigo },
    ],
  });

  // Empresa 2: OAuth 1.0a com as chaves do simulador, desligada (a empresa 2 existe no demo)
  const [emp2] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'empresas')} WHERE FILIAL = 2`).catch(() => [{ qtd: 0 }]);
  if (Number(emp2 && emp2.qtd) > 0) {
    await u.api('PUT', '/integracao/magento2/empresa/2', {
      ativo: 'N', url: `${URL_LOJA}/rest/default/V1`, autenticacao: 'OAUTH', consumer_key: sim.CHAVES_OAUTH.consumerKey, consumer_secret: sim.CHAVES_OAUTH.consumerSecret,
      access_token: sim.CHAVES_OAUTH.accessToken, token_secret: sim.CHAVES_OAUTH.tokenSecret, modo_estoque: 'MSI', fonte_estoque: 'cd_curitiba',
    }, { tolerar: true });
    await u.api('POST', '/integracao/magento2/testar', { empresa_id: 2 }, { tolerar: true });
  }

  await gerarPedidos(ctx, sim);

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('principal', 'integracao_magento2')}) empresas,
    (SELECT COUNT(*) FROM ${T('principal', 'integracao_magento2_pagamento')}) metodos, (SELECT COUNT(*) FROM ${T('xlog', 'log_magento2')}) chamadas,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_magento2')}) pedidos, (SELECT COUNT(*) FROM ${T('principal', 'pedido_magento2')} WHERE SITUACAO = 'E') erros`);
  if (ctx && ctx.contagem) ctx.contagem['Magento 2 (empresas/métodos/chamadas/pedidos/erros)'] = `${r.empresas}/${r.metodos}/${r.chamadas}/${r.pedidos}/${r.erros}`;
  else console.log('Magento 2:', r, teste && teste.ok ? 'conexão ok' : 'conexão com falha');
  return Number(r.empresas) || 0;
}

// ------------------------------------------------------------------------------------------- pedidos (etapa 2)

const SKUS = ['MAG-CAM-001', 'MAG-CAL-002', 'MAG-TEN-003', 'MAG-BON-004', 'MAG-MOC-005', 'MAG-GAR-006'];
const MARCA_NOTA = 'MAGENTO2-DEMO';
const MARCA_FOTO = 'Loja demo'; // fotos_prod.DESCRICAO das fotos fictícias do catálogo (o --limpar apaga só elas) // cad_nf.NUMERO_CLI_FOR das notas fictícias do demo (o --limpar apaga só elas)
const DIA = 86400000;

async function simulador(rota, corpo) {
  const r = await fetch(`${URL_LOJA}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.json();
}
async function loja(metodo, rota, corpo) {
  const sim = require('../magento2_simulado');
  const r = await fetch(`${URL_LOJA}/rest/V1/${rota}`, { method: metodo, headers: { Authorization: `Bearer ${sim.TOKEN}`, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
  return r.json();
}

/** Cadastro das lojas (sites) e o vendedor da loja dos pedidos do simulador, pela API; a marcação dos produtos vai direto no banco. */
async function gerarLojas(produtos, padrao) {
  const T = u.T;
  for (const l of [{ codigo_loja: 1, descricao: 'Loja Demonstração' }, { codigo_loja: 2, descricao: 'Loja Atacado' }, { codigo_loja: 3, descricao: 'Outlet', ativo: 'N' }]) {
    await u.api('POST', '/integracao/magento2/lojas', l, { tolerar: true });
  }
  const [loja1] = await u.sql(`SELECT ID id FROM ${T('principal', 'loja_magento2')} WHERE LOJA_MAGENTO2_ID = 1 ORDER BY ID LIMIT 1`);
  if (loja1) for (const p of produtos.slice(0, 3)) await u.sql(`INSERT INTO ${T('principal', 'produto_magento2_lojas')} (LOJA_MAGENTO2_ID, PRODUTO_ID, EMPRESA_ID) VALUES (?, ?, 1)`, [loja1.id, p.c]);
  const [vendedor] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND CODIGO <> ? AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`, [padrao ? padrao.c : 0]);
  if (vendedor) await u.api('PUT', '/integracao/magento2/empresa/1/vendedores', { vendedores: [{ loja: 'Loja Demonstração Loja Principal Português', vendedor_id: vendedor.c }] }, { tolerar: true });
}

async function gerarPedidos(ctx, sim) {
  const T = u.T;
  const produtos = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(BLOQ_RECALC, 'N') <> 'S' ORDER BY CODIGO LIMIT 9`);
  if (produtos.length < 9) { aviso(ctx, 'Magento 2: o demo precisa de 9 produtos ativos para os pedidos'); return; }
  // SKUs da loja → produtos (o MAG-AMB-007 de propósito em dois produtos: pendência de SKU ambíguo)
  const ligacoes = [...SKUS.map((sku, i) => [produtos[i].c, sku]), [produtos[6].c, 'MAG-AMB-007'], [produtos[7].c, 'MAG-AMB-007'], [produtos[8].c, 'MAG-CAM-001-AZ-M']];
  for (const [produto, sku] of ligacoes) {
    await u.sql(`INSERT INTO ${T('publico', 'produto_magento2_ids')} (PRODUTO_ID, EMPRESA_ID, MAGENTO2_ID) VALUES (?, 1, ?)`, [produto, sku]);
  }
  // Transação de venda da empresa 1 (sem ela, pedido pago fica com pendência)
  const [tr] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  if (tr) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET transacao_venda = ? WHERE empresa_id = 1 AND IFNULL(transacao_venda, 0) = 0`, [tr.c]);
  const [setor] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [vendedor] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const desde = new Date(Date.now() - 30 * DIA).toISOString().slice(0, 10);
  await u.api('PUT', '/integracao/magento2/empresa/1', {
    processado_por: 'WEB', setor_pedido_id: setor ? setor.c : null, vendedor_padrao_id: vendedor ? vendedor.c : null, frete_pedido: 'C', ultima_leitura_pedidos: desde,
  });

  await gerarLojas(produtos, vendedor);

  // Pedidos especiais na loja simulada
  const base = (extra) => ({ discount_amount: 0, tax_amount: 0, ...extra }); // sem o desconto do pedido-base do simulador
  const item = (sku, nome, qtd, preco, ext = {}) => ({ item_id: 0, sku, name: nome, product_type: 'simple', qty_ordered: qtd, price: preco, row_total: Math.round(qtd * preco * 100) / 100, discount_amount: 0, tax_amount: 0, ...ext });
  const pago = { state: 'processing', status: 'processing' };
  const totais = (itens, frete = 0) => { const sub = Math.round(itens.filter((i) => i.product_type !== 'configurable' && i.product_type !== 'bundle').reduce((s, i) => s + i.row_total, 0) * 100) / 100 || Math.round(itens.reduce((s, i) => s + i.row_total, 0) * 100) / 100; return { subtotal: sub, shipping_amount: frete, grand_total: Math.round((sub + frete) * 100) / 100, total_paid: Math.round((sub + frete) * 100) / 100 }; };
  // 1) grade: configurável (pai com o preço) + variação simples (filho zerado)
  const conf = [{ item_id: 1, sku: 'MAG-CAM-001-AZ-M', name: 'Camiseta básica algodão - Azul M', product_type: 'configurable', qty_ordered: 2, price: 64.9, row_total: 129.8, discount_amount: 0 },
    { item_id: 2, sku: 'MAG-CAM-001-AZ-M', name: 'Camiseta básica algodão - Azul M', product_type: 'simple', qty_ordered: 2, price: 0, row_total: 0, discount_amount: 0, parent_item_id: 1 }];
  await simulador('/_simulador/pedido', base({ ...pago, items: conf, subtotal: 129.8, shipping_amount: 15, grand_total: 144.8, total_paid: 144.8, payment: { method: 'pagarme_pix', additional_information: ['PIX'] } }));
  // 2) bundle de preço fixo (kit): filhos zerados
  const kit = [{ item_id: 1, sku: 'KIT-VERAO', name: 'Kit verão (boné + garrafa)', product_type: 'bundle', qty_ordered: 1, price: 119.9, row_total: 119.9, discount_amount: 0 },
    { ...item('MAG-BON-004', 'Boné aba curva', 1, 0), item_id: 2, parent_item_id: 1 }, { ...item('MAG-GAR-006', 'Garrafa térmica 750 ml', 1, 0), item_id: 3, parent_item_id: 1 }];
  await simulador('/_simulador/pedido', base({ ...pago, items: kit, subtotal: 119.9, shipping_amount: 0, grand_total: 119.9, total_paid: 119.9, payment: { method: 'pagarme_pix', additional_information: ['PIX'] } }));
  // 3) SKU ligado a dois produtos (pendência: SKU ambíguo)
  const amb = [item('MAG-AMB-007', 'Luminária de mesa articulada', 1, 159.9)];
  await simulador('/_simulador/pedido', base({ ...pago, items: amb, ...totais(amb, 19.9), payment: { method: 'pagarme_pix', additional_information: ['PIX'] } }));
  // 4) SKU que não existe no SAX (pendência: produto não encontrado)
  const desc = [item('MAG-XYZ-999', 'Caneca personalizada', 3, 39.9), item('MAG-MOC-005', 'Mochila escolar 20 L', 1, 179)];
  await simulador('/_simulador/pedido', base({ ...pago, items: desc, ...totais(desc, 19.9), payment: { method: 'pagarme_creditcard', additional_information: [JSON.stringify({ installments: '2' })] } }));
  // 5) visitante sem CPF (pendência: sem documento)
  const semDocEnd = { firstname: 'Visitante', lastname: 'Sem Documento', street: ['Rua das Acácias', '45'], city: 'Curitiba', region_code: 'PR', postcode: '80010-000', telephone: '' };
  const semDoc = [item('MAG-GAR-006', 'Garrafa térmica 750 ml', 2, 89.9)];
  await simulador('/_simulador/pedido', base({ ...pago, items: semDoc, ...totais(semDoc, 19.9), customer_id: null, customer_is_guest: 1, customer_taxvat: '', customer_firstname: 'Visitante', customer_lastname: 'Sem Documento', billing_address: semDocEnd, extension_attributes: { shipping_assignments: [{ shipping: { address: semDocEnd, method: 'flatrate_flatrate' } }] }, payment: { method: 'pagarme_pix', additional_information: ['PIX'] } }));
  // 6) empresa (CNPJ no vat_id do endereço, razão social no campo empresa)
  const pj = [item('MAG-MOC-005', 'Mochila escolar 20 L', 10, 159)];
  const cnpj = u.cnpj ? u.cnpj().replace(/\D/g, '') : '11222333000181';
  await simulador('/_simulador/pedido', base({ ...pago, items: pj, ...totais(pj, 49.9), customer_taxvat: '', customer_firstname: 'Marina', customer_lastname: 'Coelho',
    billing_address: { firstname: 'Marina', lastname: 'Coelho', company: 'Papelaria Horizonte Ltda', vat_id: cnpj, street: ['Avenida das Flores', '2000', 'Sala 3', 'Centro'], city: 'Ponta Grossa', region_code: 'PR', postcode: '84010-000', telephone: '(42) 3222-1000' },
    payment: { method: 'mercadopago_custom', additional_information: ['installments: 3'] } }));

  // 1ª importação
  const r1 = await u.api('POST', '/integracao/magento2/empresa/1/sincronizar', {}, { tolerar: true });
  // O updated_at da loja tem resolução de 1 s: espera antes de mudar os pedidos, para a 2ª leitura ver a mudança
  await new Promise((ok) => setTimeout(ok, 1100));
  // Na loja: um boleto pendente é pago e um pedido pago é cancelado; 2ª importação aprova e cancela no SAX
  const importados = await u.sql(`SELECT ENTITY_ID e, SITUACAO s, STATE_MAGENTO st FROM ${T('principal', 'pedido_magento2')} WHERE EMPRESA_ID = 1 AND PEDIDO_ID IS NOT NULL ORDER BY ENTITY_ID`);
  const boleto = importados.find((x) => x.st === 'new');
  const pagoCancelar = importados.filter((x) => x.st === 'processing').slice(-1)[0];
  if (boleto) { const p = await loja('GET', `orders/${boleto.e}`); await simulador(`/_simulador/pedido/${boleto.e}`, { state: 'processing', status: 'processing', total_paid: p.grand_total, payment: { ...p.payment, amount_paid: p.grand_total } }); }
  if (pagoCancelar) await loja('POST', `orders/${pagoCancelar.e}/cancel`);
  // Pedido que já saiu faturado no SAX e foi cancelado na loja depois (pendência: cancelar a nota no SAX). Dado fictício do demo:
  // o faturamento é marcado direto no banco, só para a tela mostrar o caso
  const faturado = importados.filter((x) => x.st === 'processing').slice(-3)[0];
  if (faturado && (!pagoCancelar || faturado.e !== pagoCancelar.e)) {
    const [reg] = await u.sql(`SELECT PEDIDO_ID p FROM ${T('principal', 'pedido_magento2')} WHERE EMPRESA_ID = 1 AND ENTITY_ID = ?`, [faturado.e]);
    await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QTDE_FATURADA = QUANTIDADE WHERE ORCAMENTO = ?`, [reg.p]);
    await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SITUACAO = 'FI' WHERE CODIGO = ?`, [reg.p]);
    await simulador(`/_simulador/pedido/${faturado.e}`, { state: 'canceled', status: 'canceled' });
  }
  // Espera 1 s para o updated_at da loja passar do lido
  await new Promise((ok) => setTimeout(ok, 1100));
  const r2 = await u.api('POST', '/integracao/magento2/empresa/1/sincronizar', {}, { tolerar: true });
  if (!ctx || !ctx.avisos) console.log('Magento 2: 1ª importação:', r1 && r1.message, '| 2ª:', r2 && r2.message);
  await gerarRetorno(ctx, produtos, setor);
  await gerarCatalogo(ctx, produtos);
}

// ------------------------------------------------------------------------------------------- etapas 3 a 5

/** Fatura no SAX (dado fictício do demo, direto no banco): itens faturados, pedido FI, nota autorizada e, se pedido, rastreio. */
async function faturarNoDemo(pedido, { numero, rastreio = '' } = {}) {
  const T = u.T;
  const [o] = await u.sql(`SELECT CODIGO, FILIAL, CLIENTE, TRANSACAO, TOTAL_GERAL, VENDEDOR FROM ${T('principal', 'cad_orca')} WHERE CODIGO = ?`, [pedido]);
  const [serie] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`).catch(() => [{ c: 1 }]);
  const [transp] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QTDE_FATURADA = QUANTIDADE WHERE ORCAMENTO = ?`, [pedido]);
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SITUACAO = 'FI' WHERE CODIGO = ?`, [pedido]);
  const hoje = new Date().toISOString().slice(0, 10);
  const nota = await u.inserir('principal', 'cad_nf', [{
    FILIAL: o.FILIAL, SERIE: serie ? serie.c : 1, NUMERO_NF: numero, PEDIDO: pedido, TRANSACAO: o.TRANSACAO || 0, CLI_FOR: 'C', CODIGO_CLI_FOR: o.CLIENTE,
    DATA_EMISSAO: hoje, SITUACAO_NFE: 'A', CANCELADA: 'N', TOTAL_NF: o.TOTAL_GERAL, TRANSPORTADORA: transp ? transp.c : 0, NUMERO_CLI_FOR: MARCA_NOTA, VEND1: o.VENDEDOR,
    CHAVE_NFE: `4126110000000000000055001${String(numero).padStart(9, '0')}10000000`.slice(0, 44),
  }]);
  if (rastreio) {
    await u.inserir('principal', 'codigo_rastreamento', [{ COD_ORCAMENTO: pedido, COD_NF: nota, COD_RASTREIO: rastreio, DATA_COLETA: `${hoje} 08:00:00`, DATA_CADASTRO: `${hoje} 08:00:00`, OBSERVACOES: '' }]);
  }
  return nota;
}

async function gerarRetorno(ctx, produtos, setor) {
  const T = u.T;
  // Produtos ligados à loja na empresa 1 (os 6 SKUs do simulador e os dois do SKU que a loja não tem)
  for (const p of produtos.slice(0, 8)) {
    await u.sql(`INSERT INTO ${T('publico', 'produto_magento2_filial')} (PRODUTO_ID, EMPRESA_ID, INTEGRAR_MAGENTO2, ATIVO_PAINEL, VISIBILIDADE) VALUES (?, 1, 'S', 'S', '4')
      ON DUPLICATE KEY UPDATE INTEGRAR_MAGENTO2 = 'S'`, [p.c]);
  }
  const tabelas = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
  await u.api('PUT', '/integracao/magento2/empresa/1', {
    setores_estoque: setor ? [setor.c] : [], calculo_estoque: 'ESTOQUE_ATUAL', integrar_estoque: 'S', integrar_preco: 'S', conferencia_noturna: 'S',
    tabelas_preco: tabelas.map((t, i) => ({ tabela: t.c, grupo: i === 0 ? '' : 'Wholesale' })),
    comentario_faturado: 'S', enviar_fatura: 'S', notificar_cliente: 'S', enviar_rastreio: 'S', enviar_cancelamento: 'S',
  }, { tolerar: true });
  // Estoque e preço de todos os ligados, enviados pela fila
  await u.api('POST', '/integracao/magento2/empresa/1/fila/conferir', {}, { tolerar: true });
  await u.api('POST', '/integracao/magento2/empresa/1/fila/enviar', {}, { tolerar: true });

  const aprovados = await u.sql(`SELECT p.PEDIDO_ID p, p.ENTITY_ID e FROM ${T('principal', 'pedido_magento2')} p JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p.PEDIDO_ID
    WHERE p.EMPRESA_ID = 1 AND o.SITUACAO = 'AI' AND p.SITUACAO = 'I' AND NOT EXISTS (SELECT 1 FROM ${T('principal', 'pro_orca')} x WHERE x.ORCAMENTO = o.CODIGO AND x.QTDE_SEPARADA > 0) ORDER BY p.PEDIDO_ID`);
  // Faturado no SAX: comentário, fatura e envio com rastreio na loja
  if (aprovados[0]) await faturarNoDemo(aprovados[0].p, { numero: 910001, rastreio: 'DM100000001BR' });
  // Cancelado pela tela de Vendas: cancelado na loja
  if (aprovados[1]) await u.api('POST', `/pedidos_venda/${aprovados[1].p}/cancelar`, { motivo: 'Cliente desistiu da compra (demonstração)' }, { tolerar: true });
  // Cancelado no SAX depois de pago e faturado na loja: pendência para o usuário (reembolso na loja)
  if (aprovados[2]) {
    await simulador(`/_simulador/pedido/${aprovados[2].e}`, { total_invoiced: 1 });
    await u.api('POST', `/pedidos_venda/${aprovados[2].p}/cancelar`, { motivo: 'Produto sem estoque (demonstração)' }, { tolerar: true });
  }
  const r = await u.api('POST', '/integracao/magento2/empresa/1/fila/enviar', {}, { tolerar: true });
  if (!ctx || !ctx.avisos) console.log('Magento 2: fila:', r && r.message);
}

// ------------------------------------------------------------------------------------------- etapa 6 (catálogo)

/** PNG fictício (lado × lado, uma cor com faixa diagonal), gerado aqui para não depender de arquivo. */
function pngDemo(cor, lado = 48) {
  const zlib = require('zlib');
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const bloco = (tipo, d) => { const t = Buffer.concat([Buffer.from(tipo), d]); const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const k = Buffer.alloc(4); k.writeUInt32BE(crc(t)); return Buffer.concat([l, t, k]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(lado, 0); ihdr.writeUInt32BE(lado, 4); ihdr[8] = 8; ihdr[9] = 2;
  const linhas = [];
  for (let y = 0; y < lado; y += 1) {
    const l = [0];
    for (let x = 0; x < lado; x += 1) { const faixa = Math.abs(x - y) < 6; l.push(faixa ? 255 : cor[0], faixa ? 255 : cor[1], faixa ? 255 : cor[2]); }
    linhas.push(Buffer.from(l));
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco('IHDR', ihdr), bloco('IDAT', zlib.deflateSync(Buffer.concat(linhas))), bloco('IEND', Buffer.alloc(0))]);
}

/** Grava fotos fictícias no produto (fotos_prod, imagem no banco). */
async function fotosDemo(produto, cores) {
  const T = u.T;
  await u.sql(`DELETE FROM ${T('publico', 'fotos_prod')} WHERE PRODUTO = ? AND DESCRICAO LIKE ?`, [produto, `${MARCA_FOTO}%`]);
  const [m] = await u.sql(`SELECT IFNULL(MAX(SEQ), 0) s FROM ${T('publico', 'fotos_prod')} WHERE PRODUTO = ?`, [produto]);
  let seq = Number(m.s);
  for (const [i, cor] of cores.entries()) {
    seq += 1;
    await u.sql(`INSERT INTO ${T('publico', 'fotos_prod')} (PRODUTO, SEQ, DESCRICAO, FOTO) VALUES (?, ?, ?, ?)`, [produto, seq, `${MARCA_FOTO} ${i + 1}`, pngDemo(cor)]);
  }
}

/** Marca na empresa 1 um produto (ou uma grade) para a loja. */
async function marcarParaLoja(tipo, id) {
  const T = u.T;
  const [tabela, coluna] = tipo === 'grade' ? ['grade_magento2_filial', 'GRADE_ID'] : ['produto_magento2_filial', 'PRODUTO_ID'];
  await u.sql(`INSERT INTO ${T('publico', tabela)} (${coluna}, EMPRESA_ID, INTEGRAR_MAGENTO2, ATIVO_PAINEL, VISIBILIDADE) VALUES (?, 1, 'S', 'S', '4')
    ON DUPLICATE KEY UPDATE INTEGRAR_MAGENTO2 = 'S'`, [id]);
}

async function gerarCatalogo(ctx, usados) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'magento2_vinculo'))) { aviso(ctx, 'Magento 2: rode a seção 9 do scripts_banco/script_integracao_magento2.sql no demo (catálogo)'); return; }
  const carac = async (nome) => ((await u.sql(`SELECT CODIGO c FROM ${T('publico', 'caracteristicas')} WHERE DESCRICAO = ?`, [nome]))[0] || {}).c || null;
  const tamanhos = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'carac_grade')} WHERE DESCRICAO IN ('Tamanho de roupa', 'Tamanho de luva') ORDER BY CODIGO`);
  const largura = await carac('Largura'); const altura = await carac('Espessura'); const comprimento = await carac('Comprimento');
  await u.api('PUT', '/integracao/magento2/empresa/1', {
    conjunto_atributos_id: 9, categoria_raiz_id: 2, enviar_fotos: 'S', caracteristica_largura_id: largura, caracteristica_altura_id: altura, caracteristica_comprimento_id: comprimento,
    atributos_grade: tamanhos.map((t) => ({ caracteristica_id: t.c, atributo: 'size' })),
  }, { tolerar: true });
  // Produtos simples (fora de grade, com marca, grupo e Nº original), com medidas e fotos fictícias
  const ids = usados.map((p) => Number(p.c));
  const simples = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE IFNULL(GRADE, 0) = 0 AND IFNULL(ATIVO, 'S') <> 'N' AND TRIM(NUM_ORIGINAL) <> ''
    AND MARCA > 0 AND GRUPO > 0 AND IFNULL(BLOQ_RECALC, 'N') <> 'S' ${ids.length ? `AND CODIGO NOT IN (${ids.join(',')})` : ''} ORDER BY CODIGO LIMIT 2`);
  for (const [i, p] of simples.entries()) {
    await marcarParaLoja('produto', p.c);
    for (const [c, v] of [[largura, 30 + i * 5], [altura, 12], [comprimento, 45]]) {
      if (c) await u.sql(`INSERT INTO ${T('publico', 'carac_prod')} (PRODUTO, CARAC, VALOR) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE VALOR = VALUES(VALOR)`, [p.c, c, `${v},0000000`]);
    }
    await fotosDemo(p.c, i === 0 ? [[38, 82, 101], [214, 120, 40]] : [[60, 130, 80]]);
    await u.api('POST', `/integracao/magento2/produto/${p.c}/enviar`, {}, { tolerar: true });
  }
  // Grades: "Cor" (atributo achado pelo nome), "Tamanho de roupa/luva" (de-para → size); erros de propósito: "Grão da lixa" sem
  // atributo na loja e o rodapé sem preço na tabela do preço base (a loja exige preço no produto novo)
  const grades = await u.sql(`SELECT g.CODIGO c, TRIM(g.DESCRICAO) d FROM ${T('publico', 'grades')} g WHERE TRIM(g.DESCRICAO) IN ('Luva nitrílica multiuso', 'Calça de brim profissional', 'Lixa d''água', 'Rodapé de poliestireno 10 cm (barra 2,4 m)')`);
  for (const g of grades) {
    await marcarParaLoja('grade', g.c);
    const [v] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE GRADE = ? AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`, [g.c]);
    if (v && /Luva|Calça/.test(g.d)) await fotosDemo(v.c, [[180, 40, 40]]);
    if (v) await u.api('POST', `/integracao/magento2/produto/${v.c}/enviar`, {}, { tolerar: true });
  }
  // Três rodadas: catálogo; depois preço, estoque e fotos dos SKUs novos
  let r;
  for (let i = 0; i < 3; i += 1) r = await u.api('POST', '/integracao/magento2/empresa/1/fila/enviar', {}, { tolerar: true });
  if (!ctx || !ctx.avisos) console.log('Magento 2: catálogo:', r && r.message);
}

module.exports = { gerar, limpar, gerarLojas, faturarNoDemo, MARCA_NOTA, pngDemo, fotosDemo, marcarParaLoja };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Magento 2: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
