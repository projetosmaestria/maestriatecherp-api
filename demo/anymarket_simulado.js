// Simulador da API v2 da AnyMarket (api.anymarket.com.br/v2) para o ambiente demo e os testes (dados fictícios; nada sai
// da máquina). Nenhum teste do SAX Web chama a AnyMarket de verdade.
// Sobe junto com a API demo (subir.sh); a integração AnyMarket da empresa 1 do demo aponta a URL para cá
// (demo/dados/anymarket.js).
// Sozinho: node demo/anymarket_simulado.js [porta]   (padrão 3096)
// Nos testes: const sim = require('./demo/anymarket_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Base /v2/. Autenticação pelo header gumgaToken (TOKEN abaixo; outro → 401) e o header platform (registrado em cada
// chamada, para o teste conferir). Rotas imitadas (formato da documentação da AnyMarket):
//   GET  orders?limit=&offset=                    { content: [pedidos], page: { size, totalElements, totalPages, number } }
//   GET  orders/feeds?limit=                      [{ id, token }] dos pedidos alterados e ainda não confirmados
//   PUT  orders/feeds/:id { token }               confirma (token diferente → 400; sem pendência → 404)
//   GET  orders/:id                               pedido completo
//   PUT  orders/:id { status, invoice?, tracking?, cancelDetails? }   INVOICED exige invoice.accessKey; sem voltar atrás
//                                                 (422); pedido cancelado → 422
//   PUT  orders/:id/nfe (application/xml)         XML da nota; o pedido precisa estar INVOICED ou depois (422)
//   PUT  stocks [{ partnerId, quantity, cost, additionalTime }]       204; partnerId 990000+ → 422 com a mensagem
//   GET  skus/marketplaces?partnerID=             anúncios do SKU [{ id, marketPlace, price, discountPrice }]
//   PUT  skus/marketplaces/prices [{ id, price, discountPrice }]      [{ id, errorMsg }] (anúncio desconhecido = erro)
//   PATCH products/:produto/skus/:sku (merge-patch) { price, sellPrice }   sku 990000+ → 404
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar429, falhar500 },
//   POST /_simulador/reiniciar, POST /_simulador/pedido { ...opções } (cria e põe no feed; devolve o pedido),
//   POST /_simulador/pedido/:id { status, ...campos } (altera e põe no feed de novo), POST /_simulador/anuncio
//   { partnerId, marketPlace, price } (cria um anúncio do SKU).
const http = require('http');

const TOKEN = 'token-ficticio-anymarket-demo';
const ORDEM = { PENDING: 1, PAID_WAITING_SHIP: 2, INVOICED: 3, PAID_WAITING_DELIVERY: 4, CONCLUDED: 5, CANCELED: 9 };
const r2 = (v) => Math.round(v * 100) / 100;
const agoraIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

// CPF com dígitos verificadores válidos gerado de um número (fictício)
function cpfFicticio(n) {
  const base = String(400000000 + n * 7919).slice(0, 9).split('').map(Number);
  const dv = (nums, peso) => { const s = nums.reduce((a, d, i) => a + d * (peso - i), 0) % 11; return s < 2 ? 0 : 11 - s; };
  const d1 = dv(base, 10);
  const d2 = dv([...base, d1], 11);
  return [...base, d1, d2].join('');
}

const COMPRADORES = [
  { name: 'Marina Fictícia Albuquerque', email: 'marina.ficticia@exemplo.com.br', cellPhone: '11987651001', city: 'São Paulo', state: 'SP', zipCode: '01310100', street: 'Avenida Paulista', neighborhood: 'Bela Vista' },
  { name: 'Caio Exemplo Valadares', email: 'cliente123@mail.mercadolivre.com', cellPhone: '41998761002', city: 'Curitiba', state: 'PR', zipCode: '80010000', street: 'Rua XV de Novembro', neighborhood: 'Centro' },
  { name: 'Beatriz Demonstração Lins', email: 'beatriz.demo@exemplo.com.br', cellPhone: '51991231003', city: 'Porto Alegre', state: 'RS', zipCode: '90010150', street: 'Rua dos Andradas', neighborhood: 'Centro Histórico' },
];
const MARKETPLACES = {
  MERCADO_LIVRE: { conta: 'LOJA FICTICIA ML', prefixo: '2000', transportadora: 'MERCADO_ENVIOS' },
  SHOPEE: { conta: 'loja_ficticia_shopee', prefixo: '24', transportadora: 'SHOPEE_XPRESS' },
  MAGAZINE_LUIZA: { conta: 'Loja Fictícia Magalu', prefixo: 'LU-', transportadora: 'MAGALU_ENTREGAS' },
};

/**
 * Pedido completo no formato da AnyMarket. opcoes: { marketPlace, status, fulfillment, itens: [{ partnerId, skuId, titulo,
 * quantidade, preco, desconto, listingType }], frete, desconto, parcelas, cnpj, semEndereco, needInvoiceXML }.
 */
function montarPedido(id, opcoes = {}) {
  const mp = opcoes.marketPlace || 'MERCADO_LIVRE';
  const dadosMp = MARKETPLACES[mp] || { conta: 'Conta fictícia', prefixo: '', transportadora: 'CORREIOS' };
  const c = COMPRADORES[(id - 1) % COMPRADORES.length];
  const doc = opcoes.cnpj || cpfFicticio(id);
  const itens = (opcoes.itens || [{ partnerId: 'AM-DEMO-1', titulo: 'Produto fictício', quantidade: 1, preco: 99.9 }]).map((i, k) => {
    const gross = r2(i.preco * i.quantidade);
    const discount = r2(i.desconto || 0);
    return {
      product: { id: String(800000 + id * 10 + k), title: i.titulo }, sku: { id: String(i.skuId || 900000 + id * 10 + k), partnerId: i.partnerId, title: i.titulo },
      amount: i.quantidade, unit: i.preco, gross, discount, total: r2(gross - discount), listingType: i.listingType || (mp === 'MERCADO_LIVRE' ? 'gold_special' : null),
      shippings: [{ shippingtype: 'Normal', shippingCarrierNormalized: dadosMp.transportadora, shippingCarrierTypeNormalized: dadosMp.transportadora }],
    };
  });
  const brutos = r2(itens.reduce((s, i) => s + i.gross, 0));
  const descontoItens = r2(itens.reduce((s, i) => s + i.discount, 0));
  const desconto = r2(Math.max(descontoItens, opcoes.desconto || 0));
  const frete = opcoes.frete !== undefined ? opcoes.frete : 24.9;
  const total = r2(brutos - desconto + frete);
  const criado = opcoes.createdAt || agoraIso();
  const endereco = opcoes.semEndereco ? {} : {
    street: c.street, number: String(100 + id), comment: id % 2 ? 'Apto 12' : '', neighborhood: c.neighborhood, city: c.city, state: c.state,
    zipCode: c.zipCode, receiverName: c.name, promisedShippingTime: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) + 'T18:00:00-03:00',
  };
  return {
    id, status: opcoes.status || 'PAID_WAITING_SHIP', fulfillment: !!opcoes.fulfillment, accountName: dadosMp.conta, marketPlace: mp,
    marketPlaceId: `${mp}-${id}`, marketPlaceNumber: `${dadosMp.prefixo}${String(id).padStart(8, '0')}`, marketPlaceStatus: opcoes.status || 'PAID_WAITING_SHIP',
    createdAt: criado, paymentDate: (opcoes.status || 'PAID_WAITING_SHIP') === 'PENDING' ? null : criado,
    discount: desconto, freight: frete, sellerFreight: r2(frete * 0.5), interestValue: 0, gross: r2(brutos + frete), total,
    buyer: {
      name: opcoes.cnpj ? `${c.name} Comércio Fictício Ltda` : c.name, email: c.email, document: doc, documentType: opcoes.cnpj ? 'CNPJ' : 'CPF',
      phone: '', cellPhone: c.cellPhone, companyStateTaxId: opcoes.cnpj ? 'ISENTO' : '',
    },
    shipping: endereco,
    billingAddress: { ...endereco, shipmentUserName: c.name, shipmentUserDocument: doc, shipmentUserDocumentType: opcoes.cnpj ? 'CNPJ' : 'CPF' },
    payments: [{ method: opcoes.metodo || 'Cartão de crédito', status: 'Aprovado', value: total, installments: opcoes.parcelas || 1, paymentMethodNormalized: 'CREDIT_CARD' }],
    items: itens,
    metadata: opcoes.needInvoiceXML ? { needInvoiceXML: 'true' } : {},
  };
}

function dadosIniciais() {
  return {
    pedidos: [],
    feed: {}, // id → token pendente
    proximo: 7001,
    estoque: {}, // partnerId → { quantity, cost, additionalTime }
    anuncios: [], // { id, partnerId, marketPlace, price, discountPrice }
    proximoAnuncio: 55001,
    skus: {}, // `${produto}/${sku}` → { price, sellPrice }
    xmls: {}, // pedido → xml
    historico: [], // { pedido, status, invoice, tracking }
  };
}

function criar() {
  let dados = dadosIniciais();
  let config = { falhar429: 0, falhar500: 0 };
  let chamadas = [];
  let porta = 0;
  let sequenciaToken = 1;

  const enviar = (res, status, corpo) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(corpo === undefined || corpo === null ? '' : JSON.stringify(corpo));
  };
  const ok = (res, corpo) => enviar(res, 200, corpo);
  const erro = (res, status, mensagem) => enviar(res, status, mensagem ? { code: String(status), message: mensagem } : null);
  const noFeed = (p) => { dados.feed[p.id] = `tk-${p.id}-${sequenciaToken++}`; };
  const pedido = (id) => dados.pedidos.find((p) => p.id === Number(id));

  async function tratar(req, res, texto) {
    const url = new URL(req.url, 'http://local');
    const M = req.method;
    if (url.pathname.startsWith('/_simulador/')) {
      const corpo = texto ? JSON.parse(texto) : {};
      const c = url.pathname.replace('/_simulador/', '');
      if (c === 'estado') return ok(res, { ...dados, config, chamadas });
      if (c === 'config' && M === 'POST') { config = { ...config, ...corpo }; return ok(res, config); }
      if (c === 'reiniciar' && M === 'POST') { dados = dadosIniciais(); chamadas = []; config = { falhar429: 0, falhar500: 0 }; return ok(res, { ok: true }); }
      if (c === 'pedido' && M === 'POST') {
        const p = montarPedido(dados.proximo++, corpo);
        dados.pedidos.push(p);
        noFeed(p);
        return ok(res, p);
      }
      if (c === 'anuncio' && M === 'POST') {
        const a = { id: dados.proximoAnuncio++, partnerId: String(corpo.partnerId), marketPlace: corpo.marketPlace || 'MERCADO_LIVRE', price: corpo.price || 0, discountPrice: corpo.price || 0 };
        dados.anuncios.push(a);
        return ok(res, a);
      }
      const x = c.match(/^pedido\/(\d+)$/);
      if (x && M === 'POST') {
        const p = pedido(x[1]);
        if (!p) return erro(res, 404, 'Pedido não encontrado');
        Object.assign(p, corpo);
        if (corpo.status) { p.marketPlaceStatus = corpo.status; if (corpo.status !== 'PENDING' && !p.paymentDate) p.paymentDate = agoraIso(); }
        noFeed(p);
        return ok(res, p);
      }
      return erro(res, 404, 'Rota do simulador desconhecida');
    }

    if (!url.pathname.startsWith('/v2/')) return erro(res, 404, 'Use /v2/');
    const rota = url.pathname.replace(/^\/v2\//, '').replace(/\/+$/, '');
    const q = url.searchParams;
    chamadas.push({
      metodo: M, rota, query: Object.fromEntries(q.entries()), platform: req.headers.platform || null, tipo: req.headers['content-type'] || null,
      corpo: texto ? texto.slice(0, 2000) : null,
    });
    if (req.headers.gumgatoken !== TOKEN) return erro(res, 401, 'Token inválido');
    if (config.falhar429 > 0) { config.falhar429 -= 1; res.setHeader('ratelimit-reset', '1'); return erro(res, 429, 'Too many requests'); }
    if (config.falhar500 > 0) { config.falhar500 -= 1; return erro(res, 500, 'Erro interno simulado'); }
    const json = () => (texto ? JSON.parse(texto) : {});

    let x;
    if (M === 'GET' && rota === 'orders') {
      const limit = Math.min(100, Math.max(1, Number(q.get('limit')) || 50));
      const offset = Math.max(0, Number(q.get('offset')) || 0);
      const lista = [...dados.pedidos].sort((a, b) => b.id - a.id);
      return ok(res, { content: lista.slice(offset, offset + limit), page: { size: limit, totalElements: lista.length, totalPages: Math.ceil(lista.length / limit), number: Math.floor(offset / limit) } });
    }
    if (M === 'GET' && rota === 'orders/feeds') {
      const limit = Math.min(100, Math.max(1, Number(q.get('limit')) || 50));
      return ok(res, Object.entries(dados.feed).slice(0, limit).map(([id, token]) => ({ id: Number(id), token })));
    }
    if (M === 'PUT' && (x = rota.match(/^orders\/feeds\/(\d+)$/))) {
      const atual = dados.feed[x[1]];
      if (!atual) return erro(res, 404, 'Pedido não está no feed');
      if (json().token !== atual) return erro(res, 400, 'Token do feed diferente do atual');
      delete dados.feed[x[1]];
      return enviar(res, 200, null);
    }
    if (M === 'GET' && (x = rota.match(/^orders\/(\d+)$/))) {
      const p = pedido(x[1]);
      return p ? ok(res, p) : erro(res, 404, 'Pedido não encontrado');
    }
    if (M === 'PUT' && (x = rota.match(/^orders\/(\d+)\/nfe$/))) {
      const p = pedido(x[1]);
      if (!p) return erro(res, 404, 'Pedido não encontrado');
      if (!/<(nfeProc|NFe)/.test(texto || '')) return erro(res, 400, 'XML inválido');
      if (ORDEM[p.status] < ORDEM.INVOICED || p.status === 'CANCELED') return erro(res, 422, 'O pedido precisa estar faturado para receber o XML');
      if (dados.xmls[p.id]) return erro(res, 422, 'XML já enviado para este pedido');
      dados.xmls[p.id] = texto;
      return enviar(res, 200, null);
    }
    if (M === 'PUT' && (x = rota.match(/^orders\/(\d+)$/))) {
      const p = pedido(x[1]);
      if (!p) return erro(res, 404, 'Pedido não encontrado');
      const corpo = json();
      const novo = String(corpo.status || '');
      if (!ORDEM[novo]) return erro(res, 400, `Status ${novo} inválido`);
      if (p.status === 'CANCELED') return erro(res, 422, 'Pedido cancelado não pode ser alterado');
      if (novo !== 'CANCELED' && ORDEM[novo] < ORDEM[p.status]) return erro(res, 422, `Não é possível voltar de ${p.status} para ${novo}`);
      if (novo === 'INVOICED' && !(corpo.invoice && /^\d{44}$/.test(String(corpo.invoice.accessKey || '')))) return erro(res, 422, 'invoice.accessKey: obrigatório (44 dígitos)');
      p.status = novo;
      p.marketPlaceStatus = novo;
      if (corpo.invoice) p.invoice = corpo.invoice;
      if (corpo.tracking) p.tracking = { ...(p.tracking || {}), ...corpo.tracking };
      dados.historico.push({ pedido: p.id, status: novo, invoice: corpo.invoice || null, tracking: corpo.tracking || null, cancelDetails: corpo.cancelDetails || null });
      return ok(res, p);
    }
    if (M === 'PUT' && rota === 'stocks') {
      const lista = json();
      if (!Array.isArray(lista)) return erro(res, 400, 'Envie uma lista');
      if (lista.length > 200) return erro(res, 400, 'No máximo 200 itens por chamada');
      const ruim = lista.find((i) => !i || !i.partnerId || i.quantity === undefined || Number(i.partnerId.replace ? i.partnerId.replace(/\D/g, '') : 0) >= 990000);
      if (ruim) return erro(res, 422, `SKU ${ruim && ruim.partnerId} não encontrado`);
      lista.forEach((i) => { dados.estoque[i.partnerId] = { quantity: i.quantity, cost: i.cost, additionalTime: i.additionalTime }; });
      return enviar(res, 204, null);
    }
    if (M === 'GET' && rota === 'skus/marketplaces') {
      const partner = String(q.get('partnerID') || '');
      return ok(res, dados.anuncios.filter((a) => a.partnerId === partner));
    }
    if (M === 'PUT' && rota === 'skus/marketplaces/prices') {
      const lista = json();
      return ok(res, (Array.isArray(lista) ? lista : []).map((i) => {
        const a = dados.anuncios.find((y) => y.id === Number(i.id));
        if (!a) return { id: i.id, errorMsg: 'Anúncio não encontrado' };
        a.price = i.price; a.discountPrice = i.discountPrice;
        return { id: i.id, errorMsg: null };
      }));
    }
    if (M === 'PATCH' && (x = rota.match(/^products\/([^/]+)\/skus\/([^/]+)$/))) {
      if (!/merge-patch\+json/.test(req.headers['content-type'] || '')) return erro(res, 415, 'Use application/merge-patch+json');
      if (Number(String(x[2]).replace(/\D/g, '')) >= 990000) return erro(res, 404, 'SKU não encontrado');
      const corpo = json();
      dados.skus[`${x[1]}/${x[2]}`] = { ...(dados.skus[`${x[1]}/${x[2]}`] || {}), ...corpo };
      return ok(res, { id: x[2], ...dados.skus[`${x[1]}/${x[2]}`] });
    }
    return erro(res, 404, 'Rota não encontrada');
  }

  const servidor = http.createServer((req, res) => {
    let texto = '';
    req.on('data', (c) => { texto += c; });
    req.on('end', () => { tratar(req, res, texto).catch((e) => erro(res, 500, e.message)); });
  });

  return {
    ouvir: (p = 0) => new Promise((pronto) => servidor.listen(p, '127.0.0.1', () => { porta = servidor.address().port; pronto(porta); })),
    fechar: () => new Promise((pronto) => servidor.close(() => pronto())),
    estado: () => ({ dados, config, chamadas, porta }),
  };
}

module.exports = { criar, dadosIniciais, montarPedido, cpfFicticio, TOKEN, MARKETPLACES };

if (require.main === module) {
  const p = Number(process.argv[2]) || 3096;
  criar().ouvir(p).then((x) => console.log(`AnyMarket simulada em http://127.0.0.1:${x}/v2/`));
}
