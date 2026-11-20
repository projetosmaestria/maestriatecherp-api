// Simulador da API REST do Magento 2 (Adobe Commerce / Magento Open Source) para o ambiente demo e os testes (dados
// fictícios; nada sai da máquina). Nenhum teste do SAX Web chama loja Magento de verdade.
// Sobe junto com a API demo (subir.sh); a integração Magento 2 da empresa 1 do demo aponta a URL para cá
// (demo/dados/magento2.js).
// Sozinho: node demo/magento2_simulado.js [porta]   (padrão 3094)
// Nos testes: const sim = require('./demo/magento2_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Base: /rest/V1 ou /rest/<código da loja>/V1. Rotas imitadas (formato da documentação do Adobe Commerce):
//   GET  store/websites | store/storeConfigs | store/storeViews
//   GET  inventory/sources                         (com o MSI ligado; desligado → 404, como loja sem MSI)
//   GET  orders?searchCriteria...                  { items, search_criteria, total_count } — filtros eq/neq/in/nin/gt/gteq/
//                                                  lt/lteq/like em qualquer campo do pedido (updated_at, status, state,
//                                                  store_id, increment_id), ordenação e paginação (pageSize/currentPage;
//                                                  página além do fim devolve a última, como o Magento)
//   GET  orders/:id
//   POST orders/:id/comments                       { statusHistory } → true (status muda se informado)
//   POST orders/:id/cancel                         true (pedido faturado → 400)
//   POST order/:id/invoice | order/:id/ship        id do documento (invoice → state processing)
//   GET  customers/:id
//   GET  products?searchCriteria... | products/:sku | POST products | PUT products/:sku
//   GET  stockItems/:sku | PUT products/:sku/stockItems/:itemId
//   GET  inventory/source-items?searchCriteria... | POST inventory/source-items { sourceItems }
//   POST products/tier-prices-information { skus } | POST/PUT products/tier-prices { prices } (POST acrescenta, PUT
//        substitui todos os do SKU) | POST products/base-prices | POST products/special-price | special-price-information |
//        special-price-delete (formato do Magento: 200 com a lista dos itens recusados; customer_group pelo CÓDIGO)
//   GET  customerGroups/:id                         { id, code } (0 NOT LOGGED IN, 1 General, 2 Wholesale, 3 Retailer)
//   Catálogo (etapa 6; também em /rest/all/V1):
//   GET  categories/list?searchCriteria | GET categories/:id | POST categories { category } | PUT categories/:id { category }
//   GET  products/attributes?searchCriteria (frontend_label, attribute_code) | GET products/attributes/:code (com options)
//   POST products/attributes/:code/options { option } → "id_<n>" | PUT products/attributes/:code/options/:id → true
//   GET  products/attribute-sets/sets/list           conjuntos (4 Default, 9 Roupas)
//   POST/PUT products: conjunto de atributos tem de existir no produto novo; simples novo sem price → 400 (como a loja);
//        url_key repetida → 400 "URL key for specified store already exists"
//   GET/POST configurable-products/:sku/options[/all] | PUT .../options/:id | GET .../children | POST .../child { childSku }
//        (filho sem o valor do atributo configurável → 400; já ligado → 400 "already attached") | DELETE .../children/:childSku
//   GET/POST products/:sku/media | PUT/DELETE products/:sku/media/:id (base64 conferido; devolve o id)
//   GET  shipments?searchCriteria (order_id)        envios criados pelo ship | POST shipment/track { entity } (rastreio a mais)
//   Fatura (invoice): total_invoiced = grand_total; pedido faturado não cancela (cancel devolve false, como o Magento).
// Autenticação: Authorization: Bearer token-ficticio-magento2, ou OAuth 1.0a (HMAC-SHA256/SHA1) com as CHAVES_OAUTH abaixo
// (assinatura conferida de verdade). Outro acesso → 401 "The consumer isn't authorized to access %resources."
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar429, falhar500, msi, demorarMs },
//   POST /_simulador/reiniciar, POST /_simulador/pedido { ...campos } (acrescenta pedido fictício; devolve o pedido),
//   POST /_simulador/pedido/:entity_id { ...campos } (altera um pedido: pago, cancelado...; updated_at = agora).
const http = require('http');
const oauth = require('../services/integracao/magento2/oauth');

const TOKEN = 'token-ficticio-magento2';
const CHAVES_OAUTH = {
  consumerKey: 'consumidor-ficticio-magento2', consumerSecret: 'segredo-consumidor-ficticio',
  accessToken: 'acesso-ficticio-magento2', tokenSecret: 'segredo-acesso-ficticio',
};

const DIA = 86400000;
const p2 = (n) => String(n).padStart(2, '0');
const dataMagento = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`; };
const r2 = (v) => Math.round(v * 100) / 100;

// CPF com dígitos verificadores válidos gerado de um número (fictício)
function cpfFicticio(n) {
  const base = String(200000000 + n * 7717).slice(0, 9).split('').map(Number);
  const dv = (nums) => { const s = nums.reduce((a, d, i) => a + d * (nums.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(base); const d2 = dv([...base, d1]);
  return [...base, d1, d2].join('');
}

const PRODUTOS = [
  { sku: 'MAG-CAM-001', name: 'Camiseta básica algodão', price: 59.9 },
  { sku: 'MAG-CAL-002', name: 'Calça jeans reta', price: 149.9 },
  { sku: 'MAG-TEN-003', name: 'Tênis corrida leve', price: 289.0 },
  { sku: 'MAG-BON-004', name: 'Boné aba curva', price: 49.5 },
  { sku: 'MAG-MOC-005', name: 'Mochila escolar 20 L', price: 179.0 },
  { sku: 'MAG-GAR-006', name: 'Garrafa térmica 750 ml', price: 89.9 },
];
const NOMES = [['Ana', 'Ribeiro Prado'], ['Bruno', 'Teixeira Lima'], ['Carla', 'Nogueira Sales'], ['Diego', 'Fontes Andrade'], ['Elisa', 'Barros Melo'],
  ['Fábio', 'Quintana Reis'], ['Gisele', 'Moraes Tavares'], ['Hugo', 'Paiva Carvalho']];

// Métodos de pagamento variados (códigos comuns em lojas brasileiras)
const PAGAMENTOS = [
  // cartão parcelado com juros da loja (additional_information em JSON, como o módulo da Pagar.me)
  { method: 'pagarme_creditcard', parcelas: 3, juros: 0.0399, info: (q) => [JSON.stringify({ installments: String(q), cc_type: 'visa', cc_last_4: '4242' })], state: 'processing', status: 'processing' },
  // PIX pago
  { method: 'pagarme_pix', parcelas: 1, juros: 0, info: () => ['PIX'], state: 'processing', status: 'processing' },
  // boleto pendente de pagamento (vira orçamento)
  { method: 'pagarme_billet', parcelas: 1, juros: 0, info: () => ['Boleto bancário'], state: 'new', status: 'pending' },
  // cartão em 6x no Mercado Pago (texto "installments: 6" e extension_attributes)
  { method: 'mercadopago_custom', parcelas: 6, juros: 0.0599, info: (q) => [`installments: ${q}`], ext: (q) => ({ installments: q }), state: 'processing', status: 'processing' },
  // método que a empresa não configurou no de-para
  { method: 'loja_credito_cliente', parcelas: 1, juros: 0, info: () => ['Crédito na loja'], state: 'processing', status: 'processing' },
  // cartão à vista sem informação de parcelas
  { method: 'pagarme_creditcard', parcelas: 0, juros: 0, info: () => [], state: 'processing', status: 'processing' },
];

function montarPedido(i, agora) {
  const pg = PAGAMENTOS[i % PAGAMENTOS.length];
  const nome = NOMES[i % NOMES.length];
  const convidado = i % 7 === 3;
  const itens = [PRODUTOS[i % PRODUTOS.length], PRODUTOS[(i * 3 + 1) % PRODUTOS.length]].map((p, j) => {
    const qtd = (i + j) % 3 + 1;
    return { item_id: 9000 + i * 10 + j, sku: p.sku, name: p.name, product_type: 'simple', qty_ordered: qtd, price: p.price, row_total: r2(p.price * qtd),
      row_total_incl_tax: r2(p.price * qtd), discount_amount: 0, tax_amount: 0 };
  });
  const subtotal = r2(itens.reduce((s, x) => s + x.row_total, 0));
  const desconto = i % 4 === 1 ? r2(subtotal * 0.05) : 0;
  const frete = i % 5 === 0 ? 0 : 19.9;
  const base = r2(subtotal - desconto + frete);
  const juros = pg.parcelas > 1 ? r2(base * pg.juros) : 0;
  const total = r2(base + juros);
  const criado = agora - (40 - i) * DIA / 2;
  const atualizado = criado + (i % 3) * 3600000;
  const cpf = cpfFicticio(i + 1);
  const estado = i === 9 ? 'canceled' : pg.state;
  const endereco = {
    address_type: 'shipping', firstname: nome[0], lastname: nome[1], street: ['Rua das Palmeiras', String(100 + i), '', 'Centro'],
    city: 'Curitiba', region: 'Paraná', region_code: 'PR', postcode: '80010-000', country_id: 'BR', telephone: `(41) 9${String(81000000 + i * 1371).slice(0, 4)}-${String(1000 + i).slice(-4)}`,
    vat_id: cpf,
  };
  return {
    entity_id: 1000 + i, increment_id: String(100000100 + i), store_id: 1, store_name: 'Loja Demonstração\nLoja Principal\nPortuguês',
    created_at: dataMagento(criado), updated_at: dataMagento(atualizado), state: estado, status: estado === 'canceled' ? 'canceled' : pg.status,
    customer_id: convidado ? null : 500 + (i % NOMES.length), customer_is_guest: convidado ? 1 : 0,
    customer_firstname: nome[0], customer_lastname: nome[1], customer_email: `cliente${i + 1}@loja-ficticia.exemplo`, customer_taxvat: cpf,
    base_currency_code: 'BRL', order_currency_code: 'BRL',
    subtotal, discount_amount: desconto ? -desconto : 0, shipping_amount: frete, tax_amount: 0, grand_total: total,
    base_grand_total: total, total_paid: estado === 'processing' ? total : 0, total_qty_ordered: itens.reduce((s, x) => s + x.qty_ordered, 0),
    shipping_description: frete ? 'Transportadora - Entrega padrão' : 'Frete grátis',
    items: itens,
    billing_address: { ...endereco, address_type: 'billing' },
    payment: {
      method: pg.method, amount_ordered: total, amount_paid: estado === 'processing' ? total : 0,
      additional_information: pg.info(pg.parcelas), ...(pg.ext ? { extension_attributes: pg.ext(pg.parcelas) } : {}),
    },
    status_histories: [],
    extension_attributes: { shipping_assignments: [{ shipping: { address: endereco, method: frete ? 'transportadora_padrao' : 'freeshipping_freeshipping' } }] },
  };
}

function dadosIniciais(agora = Date.now()) {
  const pedidos = Array.from({ length: 30 }, (_, i) => montarPedido(i, agora));
  const clientes = NOMES.map((n, i) => ({
    id: 500 + i, firstname: n[0], lastname: n[1], email: `cliente${i + 1}@loja-ficticia.exemplo`, taxvat: cpfFicticio(i + 1), group_id: 1,
    addresses: [{ firstname: n[0], lastname: n[1], street: ['Rua das Palmeiras', String(100 + i)], city: 'Curitiba', region: { region_code: 'PR' }, postcode: '80010-000', country_id: 'BR', telephone: '(41) 3000-0000' }],
  }));
  const produtos = PRODUTOS.map((p, i) => ({ id: 70 + i, sku: p.sku, name: p.name, price: p.price, status: 1, visibility: 4, type_id: 'simple', attribute_set_id: 4,
    extension_attributes: { website_ids: [1] }, custom_attributes: [] }));
  const estoque = Object.fromEntries(PRODUTOS.map((p, i) => [p.sku, { item_id: 300 + i, product_id: 70 + i, stock_id: 1, qty: 10 + i * 5, is_in_stock: true }]));
  const fontes = [{ source_code: 'default', name: 'Fonte padrão', enabled: true }, { source_code: 'cd_curitiba', name: 'CD Curitiba', enabled: true }];
  const itensFonte = PRODUTOS.flatMap((p, i) => [{ sku: p.sku, source_code: 'default', quantity: 10 + i * 5, status: 1 }]);
  const grupos = [{ id: 0, code: 'NOT LOGGED IN' }, { id: 1, code: 'General' }, { id: 2, code: 'Wholesale' }, { id: 3, code: 'Retailer' }];
  const categorias = [{ id: 1, name: 'Root Catalog', parent_id: 0, is_active: true, level: 0 }, { id: 2, name: 'Default Category', parent_id: 1, is_active: true, level: 1 }];
  const atributos = [
    { attribute_id: 83, attribute_code: 'manufacturer', frontend_label: 'Fabricante', frontend_input: 'select', options: [{ label: ' ', value: '' }, { label: 'Marca Antiga da Loja', value: '201' }] },
    { attribute_id: 93, attribute_code: 'color', frontend_label: 'Cor', frontend_input: 'select', options: [{ label: ' ', value: '' }, { label: 'Azul', value: '49' }, { label: 'Preto', value: '50' }] },
    { attribute_id: 144, attribute_code: 'size', frontend_label: 'Tamanho', frontend_input: 'select', options: [{ label: ' ', value: '' }, { label: 'P', value: '167' }, { label: 'M', value: '168' }] },
  ];
  const conjuntos = [{ attribute_set_id: 4, attribute_set_name: 'Default', entity_type_id: 4 }, { attribute_set_id: 9, attribute_set_name: 'Roupas', entity_type_id: 4 }];
  return { pedidos, clientes, produtos, estoque, fontes, itensFonte, precosGrupo: [], especiais: [], grupos, envios: [], documentos: [], proximoId: 50000,
    categorias, atributos, conjuntos, opcoesConfig: {}, filhos: {}, midias: {}, proximaOpcao: 500, proximaMidia: 1 };
}

// ------------------------------------------------------------------------------------------- searchCriteria

function lerCriterios(params) {
  const grupos = {};
  const ordem = {};
  let pageSize = 0; let currentPage = 1;
  for (const [k, v] of params) {
    let m = k.match(/^searchCriteria\[filter_groups\]\[(\d+)\]\[filters\]\[(\d+)\]\[(field|value|condition_type)\]$/);
    if (m) { grupos[m[1]] = grupos[m[1]] || {}; grupos[m[1]][m[2]] = { ...(grupos[m[1]][m[2]] || {}), [m[3]]: v }; continue; }
    m = k.match(/^searchCriteria\[sortOrders\]\[(\d+)\]\[(field|direction)\]$/);
    if (m) { ordem[m[1]] = { ...(ordem[m[1]] || {}), [m[2]]: v }; continue; }
    if (k === 'searchCriteria[pageSize]') pageSize = Number(v) || 0;
    if (k === 'searchCriteria[currentPage]') currentPage = Math.max(1, Number(v) || 1);
  }
  return { grupos: Object.values(grupos).map((g) => Object.values(g)), ordem: Object.values(ordem), pageSize, currentPage };
}

function confere(valor, f) {
  const c = (f.condition_type || 'eq').toLowerCase();
  const v = valor === null || valor === undefined ? '' : String(valor);
  const alvo = String(f.value ?? '');
  const num = (x) => (x !== '' && !Number.isNaN(Number(x)) ? Number(x) : x);
  const a = num(v); const b = num(alvo);
  switch (c) {
    case 'eq': return v.toLowerCase() === alvo.toLowerCase(); // o MySQL da loja compara sem diferenciar maiúsculas
    case 'neq': return v !== alvo;
    case 'in': return alvo.split(',').map((x) => x.trim()).includes(v);
    case 'nin': return !alvo.split(',').map((x) => x.trim()).includes(v);
    case 'gt': return a > b;
    case 'gteq': return a >= b;
    case 'lt': return a < b;
    case 'lteq': return a <= b;
    case 'like': return new RegExp(`^${alvo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 'i').test(v);
    case 'null': return v === '';
    case 'notnull': return v !== '';
    default: return false;
  }
}

function buscar(lista, params) {
  const crit = lerCriterios(params);
  let r = lista.filter((x) => crit.grupos.every((g) => g.some((f) => confere(x[f.field], f))));
  for (const o of [...crit.ordem].reverse()) {
    const dir = String(o.direction || 'ASC').toUpperCase() === 'DESC' ? -1 : 1;
    r = [...r].sort((a, b) => (a[o.field] > b[o.field] ? dir : a[o.field] < b[o.field] ? -dir : 0));
  }
  const total = r.length;
  if (crit.pageSize > 0) {
    const ultima = Math.max(1, Math.ceil(total / crit.pageSize));
    const pagina = Math.min(crit.currentPage, ultima); // além do fim: a última (comportamento do Magento)
    r = r.slice((pagina - 1) * crit.pageSize, pagina * crit.pageSize);
  }
  return { items: r, search_criteria: { filter_groups: crit.grupos.map((g) => ({ filters: g })), page_size: crit.pageSize || undefined, current_page: crit.currentPage }, total_count: total };
}

// ------------------------------------------------------------------------------------------- servidor

function criar() {
  let dados = dadosIniciais();
  let config = { falhar429: 0, falhar500: 0, msi: true, demorarMs: 0 };
  const chamadas = [];
  let porta = 0;

  const erro = (res, status, message, parameters) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message, ...(parameters ? { parameters } : {}) })); };
  const ok = (res, corpo, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corpo)); };

  function autenticado(req) {
    const h = String(req.headers.authorization || '');
    if (/^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, '') === TOKEN ? 'BEARER' : null;
    if (/^OAuth\s+/i.test(h)) return oauth.conferir(req.method, `http://127.0.0.1:${porta}${req.url}`, h, CHAVES_OAUTH) ? 'OAUTH' : null;
    return null;
  }

  async function tratar(req, res, corpo) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const caminho = url.pathname;

    if (caminho.startsWith('/_simulador/')) {
      if (caminho === '/_simulador/estado') {
        return ok(res, {
          config, chamadas: chamadas.slice(-200), totalChamadas: chamadas.length, pedidos: dados.pedidos.length, documentos: dados.documentos, envios: dados.envios,
          estoque: dados.estoque, itensFonte: dados.itensFonte, precos: dados.produtos.map((p) => ({ sku: p.sku, price: p.price })), precosGrupo: dados.precosGrupo, especiais: dados.especiais,
          categorias: dados.categorias, atributos: dados.atributos, opcoesConfig: dados.opcoesConfig, filhos: dados.filhos,
          produtos: dados.produtos.map((p) => ({ ...p })),
          midias: Object.fromEntries(Object.entries(dados.midias).map(([k, v]) => [k, v.map((m) => ({ id: m.id, label: m.label, position: m.position, types: m.types, tamanho: m.tamanho }))])),
        });
      }
      let z;
      if ((z = caminho.match(/^\/_simulador\/pedido\/(\d+)\/situacao$/))) {
        // Situação de um pedido (estado, status, fatura e histórico de comentários) para conferir o retorno do SAX
        const p = dados.pedidos.find((o) => o.entity_id === Number(z[1]));
        return p ? ok(res, { entity_id: p.entity_id, state: p.state, status: p.status, total_invoiced: p.total_invoiced || 0, status_histories: p.status_histories, envios: dados.envios.filter((e) => e.order_id === p.entity_id) }) : erro(res, 404, 'pedido não encontrado no simulador');
      }
      if (caminho === '/_simulador/config' && req.method === 'POST') { config = { ...config, ...corpo }; return ok(res, config); }
      if (caminho === '/_simulador/reiniciar' && req.method === 'POST') { dados = dadosIniciais(); config = { falhar429: 0, falhar500: 0, msi: true, demorarMs: 0 }; chamadas.length = 0; return ok(res, { ok: true }); }
      if (caminho === '/_simulador/pedido' && req.method === 'POST') {
        const p = { ...montarPedido(dados.pedidos.length, Date.now()), ...corpo };
        p.entity_id = 1000 + dados.pedidos.length; p.increment_id = String(100000100 + dados.pedidos.length);
        p.updated_at = dataMagento(Date.now());
        dados.pedidos.push(p);
        return ok(res, p);
      }
      let y;
      if ((y = caminho.match(/^\/_simulador\/pedido\/(\d+)$/)) && req.method === 'POST') {
        // Altera um pedido existente (ex.: boleto pago, cancelado na loja); updated_at vai para agora
        const p = dados.pedidos.find((o) => o.entity_id === Number(y[1]));
        if (!p) return erro(res, 404, 'pedido não encontrado no simulador');
        Object.assign(p, corpo || {}, { updated_at: dataMagento(Date.now()) });
        return ok(res, p);
      }
      return erro(res, 404, 'rota do simulador não encontrada');
    }

    const m = caminho.match(/^\/rest(?:\/[^/]+)?\/V1\/(.+)$/);
    if (!m) return erro(res, 404, 'Request does not match any route.');
    const rota = m[1].replace(/\/+$/, '');
    const auth = autenticado(req);
    chamadas.push({ metodo: req.method, rota, auth: auth || 'recusado', em: new Date().toISOString() });
    if (!auth) return erro(res, 401, "The consumer isn't authorized to access %resources.", { resources: 'Magento_Sales::actions_view' });
    if (config.demorarMs) await new Promise((r) => setTimeout(r, config.demorarMs));
    if (config.falhar429 > 0) { config.falhar429 -= 1; res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '0' }); return res.end(JSON.stringify({ message: 'Too Many Requests' })); }
    if (config.falhar500 > 0) { config.falhar500 -= 1; return erro(res, 503, 'Service Unavailable'); }

    const M = req.method;
    let x;
    if (M === 'GET' && rota === 'store/websites') return ok(res, [{ id: 0, code: 'admin', name: 'Admin', default_group_id: 0 }, { id: 1, code: 'base', name: 'Loja Demonstração', default_group_id: 1 }]);
    if (M === 'GET' && rota === 'store/storeViews') return ok(res, [{ id: 1, code: 'default', name: 'Português', website_id: 1, store_group_id: 1, is_active: 1 }]);
    if (M === 'GET' && rota === 'store/storeConfigs') {
      return ok(res, [{ id: 1, code: 'default', website_id: 1, locale: 'pt_BR', base_currency_code: 'BRL', default_display_currency_code: 'BRL', timezone: 'America/Sao_Paulo',
        weight_unit: 'kgs', base_url: `http://127.0.0.1:${porta}/`, secure_base_url: `http://127.0.0.1:${porta}/` }]);
    }
    if (M === 'GET' && rota === 'inventory/sources') return config.msi ? ok(res, { items: dados.fontes, total_count: dados.fontes.length }) : erro(res, 404, 'Request does not match any route.');
    if (M === 'GET' && rota === 'orders') return ok(res, buscar(dados.pedidos, url.searchParams));
    if ((x = rota.match(/^orders\/(\d+)$/)) && M === 'GET') {
      const p = dados.pedidos.find((o) => o.entity_id === Number(x[1]));
      return p ? ok(res, p) : erro(res, 404, 'The entity that was requested doesn\'t exist. Verify the entity and try again.');
    }
    if ((x = rota.match(/^orders\/(\d+)\/comments$/)) && M === 'POST') {
      const p = dados.pedidos.find((o) => o.entity_id === Number(x[1]));
      if (!p) return erro(res, 404, 'The entity that was requested doesn\'t exist. Verify the entity and try again.');
      const h = (corpo && corpo.statusHistory) || {};
      p.status_histories.push({ comment: h.comment || '', status: h.status || p.status, created_at: dataMagento(Date.now()) });
      if (h.status) p.status = h.status;
      p.updated_at = dataMagento(Date.now());
      return ok(res, true);
    }
    if ((x = rota.match(/^orders\/(\d+)\/cancel$/)) && M === 'POST') {
      const p = dados.pedidos.find((o) => o.entity_id === Number(x[1]));
      if (!p) return erro(res, 404, 'The entity that was requested doesn\'t exist. Verify the entity and try again.');
      if (p.faturado || Number(p.total_invoiced) > 0) return ok(res, false); // o Magento devolve false quando não pode cancelar
      p.state = 'canceled'; p.status = 'canceled'; p.updated_at = dataMagento(Date.now());
      return ok(res, true);
    }
    if ((x = rota.match(/^order\/(\d+)\/(invoice|ship)$/)) && M === 'POST') {
      const p = dados.pedidos.find((o) => o.entity_id === Number(x[1]));
      if (!p) return erro(res, 404, 'The entity that was requested doesn\'t exist. Verify the entity and try again.');
      if (p.state === 'canceled') return erro(res, 400, 'The order does not allow an invoice to be created.');
      dados.proximoId += 1;
      dados.documentos.push({ tipo: x[2], pedido: p.entity_id, id: dados.proximoId, corpo });
      if (x[2] === 'invoice') {
        if (Number(p.total_invoiced) >= Number(p.grand_total)) return erro(res, 400, 'The order does not allow an invoice to be created.');
        p.faturado = true; p.total_invoiced = p.grand_total; p.state = 'processing'; p.status = 'processing'; p.total_paid = p.grand_total;
      } else {
        if (dados.envios.some((e) => e.order_id === p.entity_id)) return erro(res, 400, 'The order does not allow a shipment to be created.');
        dados.envios.push({ entity_id: dados.proximoId, order_id: p.entity_id, tracks: ((corpo && corpo.tracks) || []).map((t) => ({ ...t })) });
        p.state = p.faturado ? 'complete' : 'processing'; p.status = p.state;
      }
      p.updated_at = dataMagento(Date.now());
      return ok(res, String(dados.proximoId));
    }
    if ((x = rota.match(/^customerGroups\/(\d+)$/)) && M === 'GET') {
      const g = dados.grupos.find((y) => y.id === Number(x[1]));
      return g ? ok(res, { ...g, tax_class_id: 3 }) : erro(res, 404, 'No such entity with %fieldName = %fieldValue', { fieldName: 'id', fieldValue: x[1] });
    }
    if (M === 'GET' && rota === 'shipments') return ok(res, buscar(dados.envios, url.searchParams));
    if (M === 'POST' && rota === 'shipment/track') {
      const t = (corpo && corpo.entity) || {};
      const envio = dados.envios.find((e) => e.entity_id === Number(t.parent_id) && e.order_id === Number(t.order_id));
      if (!envio) return erro(res, 400, 'Could not save the shipment tracking.');
      envio.tracks.push({ track_number: t.track_number, title: t.title, carrier_code: t.carrier_code });
      dados.proximoId += 1;
      return ok(res, { ...t, entity_id: dados.proximoId });
    }
    if ((x = rota.match(/^customers\/(\d+)$/)) && M === 'GET') {
      const c = dados.clientes.find((o) => o.id === Number(x[1]));
      return c ? ok(res, c) : erro(res, 404, 'No such entity with %fieldName = %fieldValue', { fieldName: 'customerId', fieldValue: x[1] });
    }
    if (M === 'GET' && rota === 'products') return ok(res, buscar(dados.produtos, url.searchParams));
    // ------------------------------------------------------------------------- catálogo (etapa 6)
    if (M === 'GET' && rota === 'products/attribute-sets/sets/list') return ok(res, buscar(dados.conjuntos, url.searchParams));
    if (M === 'GET' && rota === 'products/attributes') return ok(res, buscar(dados.atributos.map((a) => ({ ...a, options: undefined })), url.searchParams));
    if ((x = rota.match(/^products\/attributes\/([^/]+)\/options(?:\/(\d+))?$/))) {
      const a = dados.atributos.find((y) => y.attribute_code === decodeURIComponent(x[1]));
      if (!a) return erro(res, 404, 'The attribute with a "%1" attributeCode doesn\'t exist. Verify the attribute and try again.', [decodeURIComponent(x[1])]);
      const op = (corpo && corpo.option) || {};
      if (M === 'GET' && !x[2]) return ok(res, a.options);
      if (M === 'POST' && !x[2]) {
        const rotulo = String(op.label || '').trim();
        if (!rotulo) return erro(res, 400, 'The attribute option label is empty. Enter the value and try again.');
        if (a.options.some((o) => String(o.label).toLowerCase() === rotulo.toLowerCase())) return erro(res, 400, 'Admin store attribute option label "%1" is already exists.', [rotulo]);
        dados.proximaOpcao += 1;
        a.options.push({ label: rotulo, value: String(dados.proximaOpcao) });
        return ok(res, `id_${dados.proximaOpcao}`);
      }
      if (M === 'PUT' && x[2]) {
        const o = a.options.find((y) => y.value === x[2]);
        if (!o) return erro(res, 404, 'The option with "%1" ID doesn\'t exist.', [x[2]]);
        o.label = String(op.label || o.label);
        return ok(res, true);
      }
    }
    if ((x = rota.match(/^products\/attributes\/([^/]+)$/)) && M === 'GET') {
      const a = dados.atributos.find((y) => y.attribute_code === decodeURIComponent(x[1]));
      return a ? ok(res, a) : erro(res, 404, 'The attribute with a "%1" attributeCode doesn\'t exist. Verify the attribute and try again.', [decodeURIComponent(x[1])]);
    }
    if (M === 'GET' && rota === 'categories/list') return ok(res, buscar(dados.categorias, url.searchParams));
    if (M === 'POST' && rota === 'categories') {
      const c = (corpo && corpo.category) || {};
      if (!c.name || !dados.categorias.some((y) => y.id === Number(c.parent_id))) return erro(res, 400, 'Could not save category');
      const nova = { id: Math.max(...dados.categorias.map((y) => y.id)) + 1, name: c.name, parent_id: Number(c.parent_id), is_active: c.is_active !== false, include_in_menu: c.include_in_menu !== false };
      dados.categorias.push(nova);
      return ok(res, nova);
    }
    if ((x = rota.match(/^categories\/(\d+)$/))) {
      const c = dados.categorias.find((y) => y.id === Number(x[1]));
      if (!c) return erro(res, 404, 'No such entity with %fieldName = %fieldValue', { fieldName: 'id', fieldValue: x[1] });
      if (M === 'GET') return ok(res, c);
      if (M === 'PUT') { const n = (corpo && corpo.category) || {}; ['name', 'is_active', 'include_in_menu'].forEach((k) => { if (n[k] !== undefined) c[k] = n[k]; }); return ok(res, c); }
    }
    const atributoDoProduto = (p, codigo) => ((p.custom_attributes || []).find((a) => a.attribute_code === codigo) || {}).value;
    const salvarProduto = (novo, existente) => {
      if (!existente && !dados.conjuntos.some((c) => c.attribute_set_id === Number(novo.attribute_set_id))) return [400, 'Invalid attribute set entity type'];
      if (!existente && (novo.type_id || 'simple') === 'simple' && (novo.price === undefined || novo.price === null)) return [400, 'The "price" attribute value is empty. Set the attribute and try again.'];
      const chave = atributoDoProduto(novo, 'url_key');
      if (chave && dados.produtos.some((y) => y.sku !== novo.sku && atributoDoProduto(y, 'url_key') === chave)) return [400, 'URL key for specified store already exists.'];
      return null;
    };
    const mesclar = (atual, n) => {
      const r = { ...atual, ...n };
      if (atual && n.custom_attributes) {
        const m = new Map((atual.custom_attributes || []).map((a) => [a.attribute_code, a]));
        n.custom_attributes.forEach((a) => m.set(a.attribute_code, a));
        r.custom_attributes = [...m.values()];
      }
      if (atual && n.extension_attributes) r.extension_attributes = { ...(atual.extension_attributes || {}), ...n.extension_attributes };
      return r;
    };
    if ((x = rota.match(/^products\/([^/]+)\/media(?:\/(\d+))?$/))) {
      const sku = decodeURIComponent(x[1]);
      if (!dados.produtos.some((y) => y.sku === sku)) return erro(res, 404, 'The product that was requested doesn\'t exist. Verify the product and try again.');
      const lista = dados.midias[sku] = dados.midias[sku] || [];
      if (M === 'GET' && !x[2]) return ok(res, lista.map((m) => ({ id: m.id, media_type: 'image', label: m.label, position: m.position, disabled: false, types: m.types, file: m.file })));
      const e = (corpo && corpo.entry) || {};
      const tiposUnicos = (tipos) => { (tipos || []).forEach((t) => lista.forEach((m) => { m.types = (m.types || []).filter((y) => y !== t); })); };
      if (M === 'POST' && !x[2]) {
        const c = e.content || {};
        const bin = Buffer.from(String(c.base64_encoded_data || ''), 'base64');
        if (!bin.length || !['image/jpeg', 'image/png', 'image/gif'].includes(c.type)) return erro(res, 400, 'The image content is invalid. Verify the content and try again.');
        tiposUnicos(e.types);
        dados.proximaMidia += 1;
        lista.push({ id: dados.proximaMidia, label: e.label || '', position: Number(e.position) || 0, types: e.types || [], file: `/s/i/${c.name}`, tamanho: bin.length });
        return ok(res, dados.proximaMidia);
      }
      const m = lista.find((y) => y.id === Number(x[2]));
      if (!m) return erro(res, 404, 'No image with the provided ID was found. Verify the ID and try again.');
      if (M === 'PUT') { tiposUnicos(e.types); Object.assign(m, { label: e.label ?? m.label, position: e.position ?? m.position, types: e.types ?? m.types }); return ok(res, true); }
      if (M === 'DELETE') { dados.midias[sku] = lista.filter((y) => y !== m); return ok(res, true); }
    }
    if ((x = rota.match(/^configurable-products\/([^/]+)\/(options\/all|options|options\/(\d+)|children|child|children\/([^/]+))$/))) {
      const sku = decodeURIComponent(x[1]);
      const pai = dados.produtos.find((y) => y.sku === sku);
      if (!pai) return erro(res, 404, 'The product that was requested doesn\'t exist. Verify the product and try again.');
      if (pai.type_id !== 'configurable') return erro(res, 400, 'This is implemented for the "configurable" configurable product only.');
      const opcoes = dados.opcoesConfig[sku] = dados.opcoesConfig[sku] || [];
      const filhos = dados.filhos[sku] = dados.filhos[sku] || [];
      if (M === 'GET' && x[2] === 'options/all') return ok(res, opcoes);
      if (M === 'POST' && x[2] === 'options') {
        const o = (corpo && corpo.option) || {};
        if (opcoes.some((y) => String(y.attribute_id) === String(o.attribute_id))) return erro(res, 400, 'Something went wrong while saving option.');
        dados.proximaOpcao += 1;
        opcoes.push({ ...o, id: dados.proximaOpcao });
        return ok(res, dados.proximaOpcao);
      }
      if (M === 'PUT' && x[3]) {
        const o = opcoes.find((y) => y.id === Number(x[3]));
        if (!o) return erro(res, 404, 'Requested option doesn\'t exist');
        Object.assign(o, (corpo && corpo.option) || {}, { id: o.id });
        return ok(res, o.id);
      }
      if (M === 'GET' && x[2] === 'children') return ok(res, filhos.map((f) => dados.produtos.find((y) => y.sku === f)).filter(Boolean));
      if (M === 'POST' && x[2] === 'child') {
        const filho = dados.produtos.find((y) => y.sku === (corpo && corpo.childSku));
        if (!filho) return erro(res, 404, 'The product that was requested doesn\'t exist. Verify the product and try again.');
        if (filhos.includes(filho.sku)) return erro(res, 400, 'The product is already attached.');
        for (const o of opcoes) {
          const a = dados.atributos.find((y) => String(y.attribute_id) === String(o.attribute_id));
          if (a && !atributoDoProduto(filho, a.attribute_code)) return erro(res, 400, 'The child product doesn\'t have the "%1" attribute value. Verify the value and try again.', [a.attribute_code]);
        }
        filhos.push(filho.sku);
        return ok(res, true);
      }
      if (M === 'DELETE' && x[4]) {
        const f = decodeURIComponent(x[4]);
        if (!filhos.includes(f)) return erro(res, 404, 'The option that was requested doesn\'t exist. Verify the entity and try again.');
        dados.filhos[sku] = filhos.filter((y) => y !== f);
        return ok(res, true);
      }
    }
    if ((x = rota.match(/^products\/([^/]+)$/))) {
      const sku = decodeURIComponent(x[1]);
      const i = dados.produtos.findIndex((p) => p.sku === sku);
      if (M === 'GET') return i >= 0 ? ok(res, dados.produtos[i]) : erro(res, 404, 'The product that was requested doesn\'t exist. Verify the product and try again.');
      if (M === 'PUT') {
        const n = { ...((corpo && corpo.product) || {}), sku };
        const falha = salvarProduto(i >= 0 ? mesclar(dados.produtos[i], n) : n, i >= 0);
        if (falha) return erro(res, falha[0], falha[1]);
        const novo = i >= 0 ? mesclar(dados.produtos[i], n) : { id: 70 + dados.produtos.length, ...n };
        if (i >= 0) dados.produtos[i] = novo; else dados.produtos.push(novo);
        return ok(res, novo);
      }
    }
    if (M === 'POST' && rota === 'products') {
      const p = (corpo && corpo.product) || {};
      if (!p.sku) return erro(res, 400, 'The "%1" attribute value is empty. Set the attribute and try again.', ['sku']);
      const i = dados.produtos.findIndex((y) => y.sku === p.sku);
      const falha = salvarProduto(i >= 0 ? mesclar(dados.produtos[i], p) : p, i >= 0);
      if (falha) return erro(res, falha[0], falha[1]);
      const novo = i >= 0 ? mesclar(dados.produtos[i], p) : { id: 70 + dados.produtos.length, ...p };
      if (i >= 0) dados.produtos[i] = novo; else {
        dados.produtos.push(novo);
        if ((novo.type_id || 'simple') === 'simple') dados.estoque[novo.sku] = { item_id: 300 + dados.produtos.length, product_id: novo.id, stock_id: 1, qty: 0, is_in_stock: false };
      }
      return ok(res, novo);
    }
    if ((x = rota.match(/^stockItems\/([^/]+)$/)) && M === 'GET') {
      const e = dados.estoque[decodeURIComponent(x[1])];
      return e ? ok(res, e) : erro(res, 404, 'The Product with the "%1" SKU doesn\'t exist.', [decodeURIComponent(x[1])]);
    }
    if ((x = rota.match(/^products\/([^/]+)\/stockItems\/(\d+)$/)) && M === 'PUT') {
      const e = dados.estoque[decodeURIComponent(x[1])];
      if (!e) return erro(res, 404, 'The Product with the "%1" SKU doesn\'t exist.', [decodeURIComponent(x[1])]);
      Object.assign(e, (corpo && corpo.stockItem) || {});
      return ok(res, e.item_id);
    }
    if (rota === 'inventory/source-items') {
      if (!config.msi) return erro(res, 404, 'Request does not match any route.');
      if (M === 'GET') return ok(res, buscar(dados.itensFonte, url.searchParams));
      if (M === 'POST') {
        for (const s of (corpo && corpo.sourceItems) || []) {
          const i = dados.itensFonte.findIndex((y) => y.sku === s.sku && y.source_code === s.source_code);
          if (i >= 0) dados.itensFonte[i] = { ...dados.itensFonte[i], ...s }; else dados.itensFonte.push(s);
        }
        return ok(res, []);
      }
    }
    if (M === 'POST' && rota === 'products/tier-prices-information') {
      const skus = (corpo && corpo.skus) || [];
      return ok(res, dados.precosGrupo.filter((p) => skus.includes(p.sku)));
    }
    const skuExiste = (sku) => dados.produtos.some((y) => y.sku === sku);
    const recusa = (sku) => ({ message: 'The SKU specified in the request does not exist: %sku.', parameters: [sku] });
    if (rota === 'products/tier-prices' && (M === 'POST' || M === 'PUT')) {
      const todos = (corpo && corpo.prices) || [];
      const falhas = [];
      const lista = todos.filter((p) => {
        if (!skuExiste(p.sku)) { falhas.push(recusa(p.sku)); return false; }
        if (String(p.customer_group).toLowerCase() !== 'all groups' && !dados.grupos.some((g) => g.code.toLowerCase() === String(p.customer_group).toLowerCase())) {
          falhas.push({ message: 'No such entity with Customer Group = %groupId.', parameters: [p.sku, p.customer_group] }); return false;
        }
        return true;
      });
      if (M === 'PUT') { const skus = new Set(lista.map((p) => p.sku)); dados.precosGrupo = dados.precosGrupo.filter((p) => !skus.has(p.sku)); }
      for (const p of lista) {
        const i = dados.precosGrupo.findIndex((y) => y.sku === p.sku && y.customer_group === p.customer_group && Number(y.quantity) === Number(p.quantity) && Number(y.website_id) === Number(p.website_id));
        if (i >= 0) dados.precosGrupo[i] = p; else dados.precosGrupo.push(p);
      }
      return ok(res, falhas);
    }
    if (M === 'POST' && rota === 'products/base-prices') {
      const falhas = [];
      for (const p of (corpo && corpo.prices) || []) { const prod = dados.produtos.find((y) => y.sku === p.sku); if (prod) prod.price = p.price; else falhas.push(recusa(p.sku)); }
      return ok(res, falhas);
    }
    if (M === 'POST' && rota === 'products/special-price-information') {
      const skus = (corpo && corpo.skus) || [];
      return ok(res, dados.especiais.filter((p) => skus.includes(p.sku)));
    }
    if (M === 'POST' && rota === 'products/special-price') {
      const falhas = [];
      for (const p of (corpo && corpo.prices) || []) {
        if (!skuExiste(p.sku)) { falhas.push(recusa(p.sku)); continue; }
        const data = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
        if ((p.price_from && !data.test(p.price_from)) || (p.price_to && !data.test(p.price_to))) { falhas.push({ message: 'Invalid attribute %fieldName = %fieldValue.', parameters: [p.sku, 'Price From'] }); continue; }
        const i = dados.especiais.findIndex((y) => y.sku === p.sku && Number(y.store_id) === Number(p.store_id) && y.price_from === p.price_from && (y.price_to || '') === (p.price_to || ''));
        if (i >= 0) dados.especiais[i] = { ...p }; else dados.especiais.push({ ...p });
      }
      return ok(res, falhas);
    }
    if (M === 'POST' && rota === 'products/special-price-delete') {
      for (const p of (corpo && corpo.prices) || []) {
        dados.especiais = dados.especiais.filter((y) => !(y.sku === p.sku && Number(y.store_id) === Number(p.store_id) && Number(y.price) === Number(p.price) && (y.price_from || '') === (p.price_from || '') && (y.price_to || '') === (p.price_to || '')));
      }
      return ok(res, []);
    }
    return erro(res, 404, 'Request does not match any route.');
  }

  const servidor = http.createServer((req, res) => {
    let texto = '';
    req.on('data', (c) => { texto += c; });
    req.on('end', () => {
      let corpo = null;
      try { corpo = texto ? JSON.parse(texto) : null; } catch (e) { return erro(res, 400, 'Decoding error.'); }
      tratar(req, res, corpo).catch((e) => erro(res, 500, e.message));
    });
  });

  return {
    ouvir: (p = 0) => new Promise((pronto) => servidor.listen(p, '127.0.0.1', () => { porta = servidor.address().port; pronto(porta); })),
    fechar: () => new Promise((pronto) => servidor.close(() => pronto())),
    estado: () => ({ dados, config, chamadas }),
  };
}

module.exports = { criar, dadosIniciais, montarPedido, TOKEN, CHAVES_OAUTH, PAGAMENTOS };

if (require.main === module) {
  const p = Number(process.argv[2]) || 3094;
  criar().ouvir(p).then((x) => console.log(`Magento 2 simulado em http://127.0.0.1:${x}/rest/V1`));
}
