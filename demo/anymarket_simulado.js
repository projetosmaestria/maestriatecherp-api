// Simulador da API v2 da AnyMarket (api.anymarket.com.br/v2) para o ambiente demo e os testes (dados fictícios; nada sai
// da máquina). Nenhum teste do SAX Web chama a AnyMarket de verdade.
// Sobe junto com a API demo (subir.sh); a integração AnyMarket da empresa 1 do demo aponta a URL para cá
// (demo/dados/anymarket.js).
// Sozinho: node demo/anymarket_simulado.js [porta]   (padrão 3104)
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
//   PUT  stocks [{ partnerId, quantity, cost, additionalTime, stockLocalId? }]   204; partnerId 990000+ → 422 com a mensagem;
//                                                 local desconhecido → 422 (com local: estoqueLocal['partnerId@local'])
//   GET  skus/marketplaces?partnerID=             anúncios do SKU [{ id, marketPlace, price, discountPrice }]
//   PUT  skus/marketplaces/prices [{ id, price, discountPrice }]      [{ id, errorMsg }] (anúncio desconhecido = erro)
//   PATCH products/:produto/skus/:sku (merge-patch) { price, sellPrice, title, ean, active }   sku 990000+ → 404
// Catálogo (etapa 2):
//   GET/POST brands (?partnerId=, ?name=), PUT brands/:id       nome repetido → 422 "já existe"
//   GET categories/fullPath (árvore), POST categories, GET/PUT categories/:id    partnerId repetido → 422 "já existe"
//   GET/POST stocks/locals, PUT stocks/locals/:id               POST/PUT devolvem { message, data }
//   GET/POST variations (?partnerId=, offset, limit), POST variations/:id/values
//   GET/POST products (?sku=, offset, limit), GET/PATCH products/:id (merge-patch), GET/POST products/:id/skus
//                                                 SKU com partnerId já usado → 422; categoria/marca inexistente → 422
//   GET/POST/PUT products/:id/images, DELETE products/:id/images/:imagem   URL com "erro-imagem" → status ERROR
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar429, falhar500 },
//   POST /_simulador/reiniciar, POST /_simulador/pedido { ...opções } (cria e põe no feed; devolve o pedido),
//   POST /_simulador/pedido/:id { status, ...campos } (altera e põe no feed de novo), POST /_simulador/anuncio
//   Full (etapa 3): POST /_simulador/pedido { fulfillment: true, status: 'INVOICED', notaFull: 'COM_CHAVE' | 'SEM_XML' }
//   traz invoice { series, number, accessKey, date, invoiceLink }; o link aponta para GET /_simulador/nfe/:id.xml (XML
//   fictício de NF-e autorizada, sem autenticação) ou, com SEM_XML, para um link que responde 404. Sem notaFull, sem invoice.
//   { partnerId, marketPlace, price } (cria um anúncio do SKU).
//   Notificações (etapa 4): /v2/callbacks/rules (GET, POST, GET/PUT/DELETE /:id) guarda as regras; com uma regra PUSH de
//   ORDER, criar ou alterar um pedido pelo /_simulador faz um POST { type: 'ORDER', event: status, content: { id } } na
//   urlNotification, com o cabeçalho da autenticação da regra (pedido Full só com fulfillment: true). As entregas ficam em
//   estado().dados.notificacoes ({ regra, pedido, evento, status }).
const http = require('http');
const texto = (v) => String(v ?? '').trim();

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

/** Chave de acesso fictícia (44 números) da nota do Full do pedido. */
const chaveFicticia = (id) => `3526121122233300018155001${String(880000 + id).padStart(9, '0')}1${String(id).padStart(8, '0')}`.slice(0, 43) + '7';

/** XML fictício de NF-e autorizada (nfeProc) da nota do Full do pedido. */
function xmlFicticio(p) {
  const chave = p.invoice ? p.invoice.accessKey : chaveFicticia(p.id);
  const numero = p.invoice ? p.invoice.number : String(880000 + p.id);
  const data = p.invoice ? p.invoice.date : agoraIso();
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${chave}" versao="4.00">`
    + `<ide><cUF>35</cUF><natOp>Venda (simulada)</natOp><mod>55</mod><serie>1</serie><nNF>${numero}</nNF><dhEmi>${data}</dhEmi><tpAmb>2</tpAmb></ide>`
    + `<emit><CNPJ>11222333000181</CNPJ><xNome>Empresa Fictícia do Marketplace</xNome></emit>`
    + `<total><ICMSTot><vNF>${p.total}</vNF></ICMSTot></total></infNFe></NFe>`
    + `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><dhRecbto>${data}</dhRecbto><nProt>135260000${String(p.id).padStart(6, '0')}</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></nfeProc>`;
}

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
    ...(opcoes.notaFull ? {
      invoice: {
        series: '1', number: String(880000 + id), accessKey: chaveFicticia(id), date: criado,
        invoiceLink: `${opcoes.base || 'http://127.0.0.1'}/_simulador/nfe/${id}${opcoes.notaFull === 'SEM_XML' ? '-indisponivel' : ''}.xml`,
      },
    } : {}),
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
    skus: {}, // `${produto}/${sku}` → { price, sellPrice } (PATCH de SKU fora dos produtos do simulador)
    estoqueLocal: {}, // `${partnerId}@${local}` → { quantity, cost, additionalTime }
    marcas: [], // { id, name, reducedName, partnerId }
    categorias: [], // { id, name, partnerId, parent, priceFactor, definitionPriceScope }
    locais: [], // { id, name, virtual, defaultLocal }
    variacoes: [], // { id, name, partnerId, visualVariation, values: [{ id, description }] }
    produtos: [], // produto completo com skus e images
    proximoId: 61001,
    xmls: {}, // pedido → xml
    historico: [], // { pedido, status, invoice, tracking }
    regras: [], // regras de notificação (/v2/callbacks/rules)
    proximaRegra: 901,
    notificacoes: [], // { regra, pedido, evento, status } entregas feitas
  };
}

function criar() {
  let dados = dadosIniciais();
  let config = { falhar429: 0, falhar500: 0 };
  let chamadas = [];
  let porta = 0;
  let sequenciaToken = 1;
  let req0 = null;

  const enviar = (res, status, corpo) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(corpo === undefined || corpo === null ? '' : JSON.stringify(corpo));
  };
  const ok = (res, corpo) => enviar(res, 200, corpo);
  const erro = (res, status, mensagem) => enviar(res, status, mensagem ? { code: String(status), message: mensagem } : null);
  const noFeed = (p) => { dados.feed[p.id] = `tk-${p.id}-${sequenciaToken++}`; };
  const pedido = (id) => dados.pedidos.find((p) => p.id === Number(id));

  /** Avisa as regras PUSH de ORDER (como a AnyMarket: só diz o que mudou; o pedido vem do GET orders/{id}). */
  async function notificar(p) {
    for (const regra of dados.regras) {
      if (regra.notificationEngine !== 'PUSH') continue;
      const n = (regra.notifications || []).find((x) => x && x.notificationType === 'ORDER');
      if (!n || (p.fulfillment && !n.fulfillment)) continue;
      if (Array.isArray(n.eventTypes) && n.eventTypes.length && !n.eventTypes.includes(p.status)) continue;
      const a = regra.authentication || {};
      const headers = { 'Content-Type': 'application/json' };
      let destino = regra.urlNotification;
      if (a.type === 'HEADER' && a.name) headers[a.name] = a.token;
      if (a.type === 'QUERY_PARAM' && a.name) destino += `${destino.includes('?') ? '&' : '?'}${encodeURIComponent(a.name)}=${encodeURIComponent(a.token)}`;
      const registro = { regra: regra.id, pedido: p.id, evento: p.status, status: 0 };
      dados.notificacoes.push(registro);
      try {
        const r = await fetch(destino, { method: 'POST', headers, body: JSON.stringify({ type: 'ORDER', event: p.status, content: { id: String(p.id), oi: `${p.id}.`, metadata: '' } }), signal: AbortSignal.timeout(5000) });
        registro.status = r.status;
      } catch (e) {
        registro.status = 0; registro.erro = e.message;
      }
    }
  }
  const validarRegra = (b) => {
    if (!b || !texto(b.name)) return 'name: obrigatório';
    if (!['PUSH', 'FEED'].includes(b.notificationEngine)) return 'notificationEngine: PUSH ou FEED';
    if (b.notificationEngine === 'PUSH' && !/^https?:\/\//.test(String(b.urlNotification || ''))) return 'urlNotification: começa com http:// ou https://';
    if (String(b.urlNotification || '').length > 255) return 'urlNotification: até 255 caracteres';
    if (!Array.isArray(b.notifications) || !b.notifications.length) return 'notifications: informe ao menos um tipo';
    return null;
  };

  async function tratar(req, res, texto) {
    const url = new URL(req.url, 'http://local');
    const M = req.method;
    if (url.pathname.startsWith('/_simulador/')) {
      const corpo = texto ? JSON.parse(texto) : {};
      const c = url.pathname.replace('/_simulador/', '');
      if (c === 'estado') return ok(res, { ...dados, config, chamadas });
      if (c === 'config' && M === 'POST') { config = { ...config, ...corpo }; return ok(res, config); }
      if (c === 'reiniciar' && M === 'POST') { dados = dadosIniciais(); chamadas = []; config = { falhar429: 0, falhar500: 0 }; return ok(res, { ok: true }); }
      const nfe = c.match(/^nfe\/(\d+)\.xml$/);
      if (nfe && M === 'GET') {
        const p = pedido(nfe[1]);
        if (!p) return erro(res, 404, 'Nota não encontrada');
        res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
        return res.end(xmlFicticio(p));
      }
      if (/^nfe\/\d+-indisponivel\.xml$/.test(c)) return erro(res, 404, 'XML indisponível');
      if (c === 'pedido' && M === 'POST') {
        const p = montarPedido(dados.proximo++, { ...corpo, base: `http://${req.headers.host}` });
        dados.pedidos.push(p);
        noFeed(p);
        await notificar(p);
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
        await notificar(p);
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
    if (rota === 'callbacks/rules' && M === 'GET') return ok(res, dados.regras);
    if (rota === 'callbacks/rules' && M === 'POST') {
      const b = json();
      const problema = validarRegra(b);
      if (problema) return erro(res, 400, problema);
      const regra = { ...b, id: dados.proximaRegra++, origin: 'MANUAL' };
      dados.regras.push(regra);
      return ok(res, regra);
    }
    if ((x = rota.match(/^callbacks\/rules\/(\d+)$/))) {
      const i = dados.regras.findIndex((y) => y.id === Number(x[1]));
      if (i < 0) return erro(res, 404, 'Regra não encontrada');
      if (M === 'GET') return ok(res, dados.regras[i]);
      if (M === 'DELETE') { dados.regras.splice(i, 1); return enviar(res, 204, null); }
      if (M === 'PUT') {
        const b = json();
        const problema = validarRegra(b);
        if (problema) return erro(res, 400, problema);
        dados.regras[i] = { ...b, id: dados.regras[i].id, origin: 'MANUAL' };
        return ok(res, dados.regras[i]);
      }
    }
    if (M === 'PUT' && rota === 'stocks') {
      const lista = json();
      if (!Array.isArray(lista)) return erro(res, 400, 'Envie uma lista');
      if (lista.length > 200) return erro(res, 400, 'No máximo 200 itens por chamada');
      const ruim = lista.find((i) => !i || !i.partnerId || i.quantity === undefined || Number(i.partnerId.replace ? i.partnerId.replace(/\D/g, '') : 0) >= 990000);
      if (ruim) return erro(res, 422, `SKU ${ruim && ruim.partnerId} não encontrado`);
      const semLocal = lista.find((i) => i.stockLocalId && !dados.locais.some((l) => l.id === Number(i.stockLocalId)));
      if (semLocal) return erro(res, 422, `Local de estoque ${semLocal.stockLocalId} não encontrado`);
      lista.forEach((i) => {
        const v = { quantity: i.quantity, cost: i.cost, additionalTime: i.additionalTime };
        if (i.stockLocalId) dados.estoqueLocal[`${i.partnerId}@${i.stockLocalId}`] = v; else dados.estoque[i.partnerId] = v;
      });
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
    if (M === 'PATCH' && (x = rota.match(/^products\/([^/]+)\/skus\/([^/]+)$/)) && !dados.produtos.some((p) => p.id === Number(x[1]))) {
      if (!/merge-patch\+json/.test(req.headers['content-type'] || '')) return erro(res, 415, 'Use application/merge-patch+json');
      if (Number(String(x[2]).replace(/\D/g, '')) >= 990000) return erro(res, 404, 'SKU não encontrado');
      const corpo = json();
      dados.skus[`${x[1]}/${x[2]}`] = { ...(dados.skus[`${x[1]}/${x[2]}`] || {}), ...corpo };
      return ok(res, { id: x[2], ...dados.skus[`${x[1]}/${x[2]}`] });
    }
    req0 = req;
    const catalogo = tratarCatalogo(M, rota, q, json);
    if (catalogo) return enviar(res, catalogo[0], catalogo[1]);
    return erro(res, 404, 'Rota não encontrada');
  }

  // ------------------------------------------------------------------ catálogo (etapa 2): devolve [status, corpo] ou null
  const novoId = () => dados.proximoId++;
  const falha = (status, mensagem) => [status, { code: String(status), message: mensagem }];
  const igual = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const pagina = (lista, q) => {
    const limit = Math.min(100, Math.max(1, Number(q.get('limit')) || 50));
    const offset = Math.max(0, Number(q.get('offset')) || 0);
    return { content: lista.slice(offset, offset + limit), page: { size: limit, totalElements: lista.length, totalPages: Math.ceil(lista.length / limit), number: Math.floor(offset / limit) } };
  };
  const arvore = (pai) => dados.categorias.filter((c) => (c.parent || null) === pai).map((c) => ({ ...c, parent: c.parent ? { id: c.parent } : undefined, children: arvore(c.id) }));
  const skuEmUso = (partnerId, exceto) => dados.produtos.some((p) => p.skus.some((s) => s.partnerId === String(partnerId) && s !== exceto));
  function validarSku(s, produto) {
    if (!s || !s.title || !s.partnerId || s.price === undefined || s.amount === undefined) return 'SKU: title, partnerId, amount e price são obrigatórios';
    if (skuEmUso(s.partnerId)) return `SKU com partnerId ${s.partnerId} já cadastrado`;
    if (produto && produto.hasVariations) {
      for (const [tipo, valor] of Object.entries(s.variations || {})) {
        const t = dados.variacoes.find((v) => igual(v.name, tipo));
        if (!t) return `Tipo de variação ${tipo} não existe`;
        if (!t.values.some((v) => igual(v.description, valor))) return `Valor ${valor} não existe na variação ${tipo}`;
      }
      if (!Object.keys(s.variations || {}).length) return 'SKU de produto com variações precisa de variations';
    }
    return null;
  }
  const novoSku = (s) => ({ id: novoId(), title: s.title, partnerId: String(s.partnerId), ean: s.ean || null, amount: Number(s.amount) || 0, additionalTime: Number(s.additionalTime) || 0, price: s.price, sellPrice: s.sellPrice ?? s.price, stockLocalId: s.stockLocalId || null, variations: s.variations || {}, active: s.active !== false });

  function tratarCatalogo(M, rota, q, json) {
    let x;
    // Marcas
    if (M === 'GET' && rota === 'brands') {
      let lista = dados.marcas;
      if (q.get('partnerId')) lista = lista.filter((b) => b.partnerId === q.get('partnerId'));
      if (q.get('name')) lista = lista.filter((b) => igual(b.name, q.get('name')));
      return [200, pagina(lista, q)];
    }
    if (M === 'POST' && rota === 'brands') {
      const b = json();
      if (!b.name) return falha(422, 'name: obrigatório');
      if (dados.marcas.some((m) => igual(m.name, b.name))) return falha(422, 'Marca já existe com esse nome');
      const m = { id: novoId(), name: b.name, reducedName: b.reducedName || null, partnerId: b.partnerId || null };
      dados.marcas.push(m);
      return [201, m];
    }
    if (M === 'PUT' && (x = rota.match(/^brands\/(\d+)$/))) {
      const m = dados.marcas.find((y) => y.id === Number(x[1]));
      if (!m) return falha(404, 'Marca não encontrada');
      Object.assign(m, { name: json().name || m.name, partnerId: json().partnerId ?? m.partnerId });
      return [200, m];
    }
    // Categorias
    if (M === 'GET' && rota === 'categories/fullPath') return [200, arvore(null)];
    if (M === 'GET' && rota === 'categories') return [200, pagina(dados.categorias.filter((c) => !c.parent), q)];
    if (M === 'POST' && rota === 'categories') {
      const c = json();
      if (!c.name) return falha(422, 'name: obrigatório');
      if (c.partnerId && dados.categorias.some((y) => y.partnerId === c.partnerId)) return falha(422, `Já existe uma categoria com o partnerId ${c.partnerId}`);
      if (c.parent && c.parent.id && !dados.categorias.some((y) => y.id === Number(c.parent.id))) return falha(422, 'Categoria pai não encontrada');
      const nova = { id: novoId(), name: c.name, partnerId: c.partnerId || null, parent: c.parent && c.parent.id ? Number(c.parent.id) : null, priceFactor: c.priceFactor || 1, definitionPriceScope: c.definitionPriceScope || 'SKU' };
      dados.categorias.push(nova);
      return [201, nova];
    }
    if ((x = rota.match(/^categories\/(\d+)$/))) {
      const c = dados.categorias.find((y) => y.id === Number(x[1]));
      if (!c) return falha(404, 'Categoria não encontrada');
      if (M === 'GET') return [200, { ...c, children: arvore(c.id) }];
      if (M === 'PUT') {
        const b = json();
        if (b.partnerId && dados.categorias.some((y) => y.partnerId === b.partnerId && y !== c)) return falha(422, `Já existe uma categoria com o partnerId ${b.partnerId}`);
        Object.assign(c, { name: b.name || c.name, partnerId: b.partnerId ?? c.partnerId, parent: b.parent && b.parent.id ? Number(b.parent.id) : c.parent });
        return [200, c];
      }
    }
    // Locais de estoque
    if (M === 'GET' && rota === 'stocks/locals') return [200, dados.locais];
    if (M === 'POST' && rota === 'stocks/locals') {
      const b = json();
      if (!b.name) return falha(422, 'name: obrigatório');
      if (dados.locais.some((l) => igual(l.name, b.name))) return falha(422, 'Já existe um local de estoque com esse nome');
      const l = { id: novoId(), name: b.name, virtual: !!b.virtual, defaultLocal: !!b.defaultLocal, zipCode: b.zipCode || null };
      dados.locais.push(l);
      return [201, { message: 'Local de estoque criado', data: l }];
    }
    if (M === 'PUT' && (x = rota.match(/^stocks\/locals\/(\d+)$/))) {
      const l = dados.locais.find((y) => y.id === Number(x[1]));
      if (!l) return falha(404, 'Local não encontrado');
      Object.assign(l, { name: json().name || l.name });
      return [200, { message: 'Local de estoque alterado', data: l }];
    }
    // Variações
    if (M === 'GET' && rota === 'variations') {
      const lista = q.get('partnerId') ? dados.variacoes.filter((v) => v.partnerId === q.get('partnerId')) : dados.variacoes;
      return [200, pagina(lista, q)];
    }
    if (M === 'POST' && rota === 'variations') {
      const b = json();
      if (!b.name) return falha(422, 'name: obrigatório');
      if (dados.variacoes.some((v) => igual(v.name, b.name))) return falha(422, 'Tipo de variação já existe');
      const v = { id: novoId(), name: b.name, partnerId: b.partnerId || null, visualVariation: !!b.visualVariation, values: (b.values || []).map((y) => ({ id: novoId(), description: y.description, partnerId: y.partnerId || null })) };
      dados.variacoes.push(v);
      return [201, v];
    }
    if (M === 'POST' && (x = rota.match(/^variations\/(\d+)\/values$/))) {
      const v = dados.variacoes.find((y) => y.id === Number(x[1]));
      if (!v) return falha(404, 'Variação não encontrada');
      const b = json();
      if (v.values.some((y) => igual(y.description, b.description))) return falha(422, 'Valor já existe');
      const valor = { id: novoId(), description: b.description, partnerId: b.partnerId || null };
      v.values.push(valor);
      return [200, valor];
    }
    // Produtos
    if (M === 'GET' && rota === 'products') {
      const lista = q.get('sku') ? dados.produtos.filter((p) => p.skus.some((s) => s.partnerId === q.get('sku'))) : dados.produtos;
      return [200, pagina(lista, q)];
    }
    if (M === 'POST' && rota === 'products') {
      const b = json();
      for (const campo of ['title', 'description', 'category', 'brand', 'skus']) if (!b[campo]) return falha(422, `${campo}: obrigatório`);
      if (!dados.categorias.some((c) => c.id === Number(b.category.id))) return falha(422, 'Categoria não encontrada');
      if (!dados.marcas.some((m) => m.id === Number(b.brand.id))) return falha(422, 'Marca não encontrada');
      if (!b.skus.length) return falha(422, 'skus: informe ao menos um SKU');
      if (new Set(b.skus.map((s) => s.partnerId)).size !== b.skus.length) return falha(422, 'partnerId repetido nos SKUs');
      for (const s of b.skus) { const e = validarSku(s, b); if (e) return falha(422, e); }
      const p = { ...b, id: novoId(), isProductActive: b.isProductActive !== false, images: [], skus: b.skus.map(novoSku) };
      dados.produtos.push(p);
      return [201, p];
    }
    if ((x = rota.match(/^products\/(\d+)$/))) {
      const p = dados.produtos.find((y) => y.id === Number(x[1]));
      if (!p) return falha(404, 'Produto não encontrado');
      if (M === 'GET') return [200, p];
      if (M === 'PATCH') {
        if (!/merge-patch\+json/.test(req0.headers['content-type'] || '')) return falha(415, 'Use application/merge-patch+json');
        const b = json();
        if (b.skus || b.images) return falha(422, 'Imagens e SKUs têm APIs próprias');
        Object.assign(p, b);
        return [200, p];
      }
    }
    if ((x = rota.match(/^products\/(\d+)\/skus$/))) {
      const p = dados.produtos.find((y) => y.id === Number(x[1]));
      if (!p) return falha(404, 'Produto não encontrado');
      if (M === 'GET') return [200, p.skus];
      if (M === 'POST') {
        const b = json();
        const e = validarSku(b, p);
        if (e) return falha(422, e);
        const s = novoSku(b);
        p.skus.push(s);
        return [201, s];
      }
    }
    if (M === 'PATCH' && (x = rota.match(/^products\/(\d+)\/skus\/(\d+)$/))) {
      const p = dados.produtos.find((y) => y.id === Number(x[1]));
      if (!p) return null; // fora do catálogo simulado: rota antiga (só preço)
      if (!/merge-patch\+json/.test(req0.headers['content-type'] || '')) return falha(415, 'Use application/merge-patch+json');
      const s = p.skus.find((y) => y.id === Number(x[2]));
      if (!s) return falha(404, 'SKU não encontrado');
      const b = json();
      for (const k of ['title', 'partnerId', 'ean', 'price', 'sellPrice', 'active']) if (b[k] !== undefined) s[k] = b[k];
      return [200, s];
    }
    // Imagens
    if ((x = rota.match(/^products\/(\d+)\/images(?:\/(\d+))?$/))) {
      const p = dados.produtos.find((y) => y.id === Number(x[1]));
      if (!p) return falha(404, 'Produto não encontrado');
      const imagem = x[2] ? p.images.find((i) => i.id === Number(x[2])) : null;
      if (M === 'GET' && !x[2]) return [200, p.images];
      if (M === 'DELETE' && x[2]) {
        if (!imagem) return falha(404, 'Imagem não encontrada');
        p.images = p.images.filter((i) => i !== imagem);
        return [204, null];
      }
      const marcarPrincipal = (i) => { if (i.main) p.images.forEach((y) => { if (y !== i) y.main = false; }); };
      if (M === 'POST' && !x[2]) {
        const b = json();
        if (!/^https?:\/\//.test(String(b.url || ''))) return falha(422, 'url: informe o endereço da imagem');
        if (p.images.length >= 1000) return falha(422, 'Limite de 1000 imagens');
        const erroBaixar = /erro-imagem/.test(b.url);
        const i = { id: novoId(), index: Number(b.index) || p.images.length + 1, main: !!b.main, url: b.url, originalImage: b.url, variation: b.variation || null, status: erroBaixar ? 'ERROR' : 'PROCESSED', statusMessage: erroBaixar ? 'Não foi possível baixar a imagem' : null };
        p.images.push(i);
        marcarPrincipal(i);
        return [201, i];
      }
      if (M === 'PUT' && !x[2]) {
        const b = json();
        const i = p.images.find((y) => y.id === Number(b.id));
        if (!i) return falha(404, 'Imagem não encontrada');
        i.index = Number(b.index) || i.index;
        if (b.main !== undefined) i.main = !!b.main;
        marcarPrincipal(i);
        return [200, i];
      }
    }
    return null;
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
  const p = Number(process.argv[2]) || 3104;
  criar().ouvir(p).then((x) => console.log(`AnyMarket simulada em http://127.0.0.1:${x}/v2/`));
}
