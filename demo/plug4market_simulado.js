// Simulador da API da Xkey Marketplace (hub Plug4Market) para o ambiente demo e os testes (dados fictícios; nada sai da
// máquina). Nenhum teste do SAX Web chama a Plug4Market de verdade — as bases do servidor de testes têm acessos REAIS
// de produção.
// Sobe junto com a API demo (subir.sh, porta 3093); a integração da empresa 1 do demo aponta a URL para cá
// (demo/dados/xkey_marketplace.js).
// Sozinho: node demo/plug4market_simulado.js [porta]   (padrão 3093)
// Nos testes: const sim = require('./demo/plug4market_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas (formato usado pelo desktop, uIntegracaoPlug4Market.pas):
//   POST /auth/login { login, password }                     { accessToken } do usuário (401 com usuário/senha errados)
//   GET  /stores/:cnpj/software-houses/:cnpjSh/token?notEncoded=true   (Bearer do login) { accessToken, refreshToken } da
//        loja; loja desconhecida → 404; software house com CNPJ inválido → 403
//   POST /auth/refresh { refreshToken }                      { accessToken, refreshToken } (o refresh antigo deixa de valer)
//   POST /auth                                               (Bearer da loja) { accessToken, refreshToken }
//   GET  /orders?status=&_page=&integratedStore=&updatedStartDate=&updatedEndDate=   { data: [resumos], total, _page,
//        _limit } — 10 por página; página além do fim devolve data vazio (o desktop para aí)
//   GET  /orders/:id                                          pedido completo (billing, shipping, orderItems, invoices...)
//   POST /orders/:id/confirm { orderIdStore }                 integratedStore = true
//   POST /orders/:id/invoice { nfeSerialNumber, nfeNumber, nfeAccessKey (44 dígitos), xml, nfeDate }  → INVOICED
//   POST /orders/:id/shipment { trackingNumber, shippingCarrier, trackingUrl }  → SHIPPED (só faturado)
//   POST /orders/:id/delivered { deliveredAt }                → COMPLETED (só enviado)
//   GET  /orders/:id/label                                   etiqueta de envio em PDF (só pedido faturado/enviado/entregue
//        de canal com etiqueta; antes disso 400 { statusCode: 400 }; com etiquetaIndisponivel: 200 com um PDF que diz
//        "Erro ao gerar etiqueta... Tente novamente em alguns minutos", como a Plug4Market devolve quando ainda não gerou)
//   GET  /products/:sku | PUT /products/:sku { productId, sku?, stock, crossDockingDays } ou { price, salePrice,
//        saleDateStart, saleDateEnd, salesChannels } — preço e estoque (SKU desconhecido → 404; SKU em recusarSkus → 400)
//   POST /products { sku, productId, productName, name, price, stock, ... } cadastro (etapa 6b; SKU que já existe → 400
//        "Produto já cadastrado na plataforma", como a Plug4Market); PUT /products/:sku também grava o cadastro e as
//        fotos ({ images: [endereços http(s)] })
//   POST /products/announcements { saleChannel: 7, announcements: [{ sku, productId, price, listingType, ... }] } cria o
//        anúncio do Mercado Livre (id MLB..., listingTypeId gold_special = CLASSICO, gold_pro = PREMIUM), devolvido em
//        mercadoLivreAds do GET /products/:sku; PUT /products/:sku/announcements { announcementId, price, ... } altera
//   GET  /custom-categories | /custom-categories/:id       árvore de categorias personalizadas (raiz e filhos de um nó)
//   GET  /attributes?type=N                                atributos (0 cor, 1 tamanho, 2 sabor, 3 voltagem, 4 potência, 6 modelo)
// Pedidos de exemplo para a importação (etapa 4): um que aparece duas vezes na mesma listagem (P4M-1016, repetido), um com
// SKU que não existe no SAX (P4M-1017, P4M-NAO-EXISTE), um com SKU ligado a dois produtos no demo (P4M-1018, P4M-DUP-006),
// um de canal com etiqueta (P4M-1019, canal 26) e um kit (P4M-1020).
// Autenticação: toda rota fora de /auth exige o Bearer da loja (token da loja vencido ou desconhecido → 401).
// Limite: 100 requisições por minuto por loja → 429 com Retry-After (como a Plug4Market).
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/reiniciar,
//   POST /_simulador/config { falhar429: n (as próximas n respondem 429, Retry-After 1), corpo429: n (200 com
//        { status: 429 }, como a Plug4Market às vezes devolve), falhar500: n, demorarMs, expirarTokens: true (os tokens da
//        loja passam a ser recusados: força a renovação), limitePorMinuto, etiquetaIndisponivel: n (as próximas n etiquetas
//        vêm "com erro"), recusarSkus: [skus] (PUT do produto → 400) },
//   POST /_simulador/pedido { ...campos } (acrescenta pedido fictício; devolve o pedido). Com status INVOICED/SHIPPED/COMPLETED o
//        pedido já vem com a nota do marketplace (invoices[0] com XML fictício); OrderType: 1 = fulfillment; cnpjEmitente
//        troca o CNPJ do emitente do XML; invoices: [] tira a nota.
//        Com o id de um pedido que já existe, só muda os campos informados (ex.: { id, status: 'CANCELED' }).
//   POST /_simulador/produto { sku, ...campos } (cria ou altera o produto da loja, ex.: salesChannels: [3, 26] e
//        mercadoLivreAds: [{ id, listingTypeId }], para testar o "Buscar canais" da etapa 6c).
// O GET /products/:sku devolve salesChannels como lista de códigos (números), como a Plug4Market.
const http = require('http');

const USUARIO = 'demo@xkeymarketplace.ficticio';
const SENHA = 'senha-ficticia-p4m';
const LOJAS = ['11222333000181', '11222333000262']; // CNPJs das empresas 1 e 2 do demo (fictícios)
const POR_PAGINA = 10;
const STATUS = ['CREATED', 'APPROVED', 'INVOICED', 'SHIPPED', 'COMPLETED', 'CANCELED'];

// Árvore de categorias personalizadas da loja (fictícia): { id, parent ('#' = raiz), alternativeId, text, children }
const CATEGORIAS = [
  { id: 'c1', parent: '#', alternativeId: 'MODA', text: 'Moda', children: true },
  { id: 'c11', parent: 'c1', alternativeId: 'MODA-CAMISETAS', text: 'Camisetas', children: false },
  { id: 'c12', parent: 'c1', alternativeId: 'MODA-CALCADOS', text: 'Calçados', children: true },
  { id: 'c121', parent: 'c12', alternativeId: 'MODA-CALCADOS-TENIS', text: 'Tênis', children: false },
  { id: 'c122', parent: 'c12', alternativeId: 'MODA-CALCADOS-SANDALIAS', text: 'Sandálias', children: false },
  { id: 'c2', parent: '#', alternativeId: 'CASA', text: 'Casa e decoração', children: true },
  { id: 'c21', parent: 'c2', alternativeId: 'CASA-COZINHA', text: 'Cozinha', children: false },
  { id: 'c3', parent: '#', alternativeId: 'FERRAMENTAS', text: 'Ferramentas', children: false },
];
// Atributos por tipo (GET /attributes?type=N: 0 cor, 1 tamanho, 2 sabor, 3 voltagem, 4 potência, 6 modelo)
const ATRIBUTOS = {
  0: [{ id: '1001', value: 'Azul' }, { id: '1002', value: 'Preto' }, { id: '1003', value: 'Branco' }, { id: '1004', value: 'Vermelho' }],
  1: [{ id: '2001', value: 'P' }, { id: '2002', value: 'M' }, { id: '2003', value: 'G' }, { id: '2004', value: 'GG' }],
  2: [{ id: '3001', value: 'Morango' }, { id: '3002', value: 'Chocolate' }],
  3: [{ id: '4001', value: '110V' }, { id: '4002', value: '220V' }, { id: '4003', value: 'Bivolt' }],
  4: [{ id: '5001', value: '500W' }],
  6: [{ id: '6001', value: 'Padrão' }],
};

const p2 = (n) => String(n).padStart(2, '0');
const iso = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}Z`; };
const r2 = (v) => Math.round(v * 100) / 100;
const DIA = 86400000;

// CPF com dígitos verificadores válidos gerado de um número (fictício)
function cpfFicticio(n) {
  const base = String(300000000 + n * 9137).slice(0, 9).split('').map(Number);
  const dv = (nums) => { const s = nums.reduce((a, d, i) => a + d * (nums.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(base); const d2 = dv([...base, d1]);
  return [...base, d1, d2].join('');
}

const CANAIS = [
  { id: '101', nome: 'Mercado Livre (simulado)' }, { id: '102', nome: 'Amazon (simulado)' },
  { id: '103', nome: 'Magalu (simulado)' }, { id: '104', nome: 'Shopee (simulado)' },
  { id: '26', nome: 'Canal com etiqueta (simulado)' },
];
// Canais em que o marketplace gera a etiqueta (os mesmos do desktop, TPedido.getImprimeEtiquetaPlug4Market)
const CANAIS_COM_ETIQUETA = ['1', '2', '4', '5', '6', '7', '26', '36'];
// Campos do cadastro do produto aceitos no POST/PUT (etapa 6b)
const CAMPOS_CADASTRO = ['productName', 'name', 'categoryId', 'customCategory', 'active', 'brand', 'description', 'weight', 'height', 'width', 'length',
  'warranty', 'ean', 'origin', 'ncm', 'metafields', 'color', 'size', 'flavor', 'voltage', 'gender', 'productId'];
const PRODUTOS = [
  { sku: 'P4M-ARG-001', nome: 'Argamassa colante AC-II 20 kg', price: 34.9, stock: 120 },
  { sku: 'P4M-REJ-002', nome: 'Rejunte flexível cinza 1 kg', price: 18.5, stock: 300 },
  { sku: 'P4M-TIN-003', nome: 'Tinta acrílica fosca branca 18 L', price: 289.0, stock: 40 },
  { sku: 'P4M-PIN-004', nome: 'Pincel trincha 2 polegadas', price: 12.9, stock: 75 },
  { sku: 'P4M-TOR-005', nome: 'Torneira de cozinha bica alta', price: 159.9, stock: 18 },
];
// SKU que o demo liga a dois produtos de propósito (pedido com "SKU repetido no cadastro")
const PRODUTO_DUP = { sku: 'P4M-DUP-006', nome: 'Espátula de aço 8 cm', price: 21.5, stock: 50 };
const SKU_INEXISTENTE = { sku: 'P4M-NAO-EXISTE', nome: 'Produto que o SAX não tem (simulado)', price: 45, stock: 0 };
const NOMES = [['Aline', 'Prado Vasconcelos'], ['Bruno', 'Sampaio Leal'], ['Cíntia', 'Moura Falcão'], ['Davi', 'Lacerda Nunes'],
  ['Érica', 'Torres Bastos'], ['Fernando', 'Quaresma Dias'], ['Gabriela', 'Rocha Seixas'], ['Henrique', 'Valadares Pinto'],
  ['Isadora', 'Campos Brito'], ['João', 'Meireles Costa'], ['Karen', 'Siqueira Lobo'], ['Lucas', 'Arantes Melo']];
const CIDADES = [['Curitiba', 'PR', '4106902', '80010000'], ['Londrina', 'PR', '4113700', '86010000'], ['Joinville', 'SC', '4209102', '89201000'],
  ['Campinas', 'SP', '3509502', '13010000'], ['Porto Alegre', 'RS', '4314902', '90010000']];

function endereco(i, nome) {
  const [cidade, uf, ibge, cep] = CIDADES[i % CIDADES.length];
  return {
    name: nome, street: `Rua das Acácias Fictícias`, streetNumber: String(100 + i * 7), streetComplement: i % 3 === 0 ? `Apto ${10 + i}` : '',
    district: 'Centro', city: cidade, state: uf, zipCode: cep, ibge,
  };
}

/** Chave de acesso fictícia de 44 dígitos com o dígito verificador (módulo 11) certo. */
function chaveFicticia({ cnpj, numero, serie = 1, dataMs, uf = '41' }) {
  const d = new Date(dataMs);
  const base = `${uf}${String(d.getUTCFullYear()).slice(2)}${p2(d.getUTCMonth() + 1)}${cnpj}55${String(serie).padStart(3, '0')}${String(numero).padStart(9, '0')}1${String(10000000 + numero * 37).slice(-8)}`;
  let peso = 2;
  let soma = 0;
  for (let i = base.length - 1; i >= 0; i -= 1) { soma += Number(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  const resto = soma % 11;
  return `${base}${resto < 2 ? 0 : 11 - resto}`;
}

/**
 * Nota que o marketplace emitiu (pedido faturado, fulfillment): invoices[0] com a chave, o número, a data e um XML fictício
 * de NF-e autorizada (nfeProc com emit/CNPJ, protNFe/infProt com o protocolo, ambiente de homologação).
 */
function notaFicticia(n, { total, cnpj = LOJAS[0], dataMs }) {
  const numero = 880000 + n; // faixa livre na série 1 do demo (os outros geradores usam 5001+)
  const chave = chaveFicticia({ cnpj, numero, dataMs });
  const dh = `${iso(dataMs - 3 * 3600000).slice(0, 19)}-03:00`; // horário de Brasília, como a SEFAZ
  const xml = `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${chave}" versao="4.00">`
    + `<ide><cUF>41</cUF><natOp>Venda (simulado)</natOp><mod>55</mod><serie>1</serie><nNF>${numero}</nNF><dhEmi>${dh}</dhEmi><tpAmb>2</tpAmb></ide>`
    + `<emit><CNPJ>${cnpj}</CNPJ><xNome>Empresa Ficticia de Demonstracao Ltda</xNome></emit>`
    + `<total><ICMSTot><vNF>${total.toFixed(2)}</vNF></ICMSTot></total></infNFe></NFe>`
    + `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><dhRecbto>${dh}</dhRecbto><nProt>${141260000000000 + numero}</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e (simulado)</xMotivo></infProt></protNFe></nfeProc>`;
  return { nfeSerialNumber: '1', nfeNumber: String(numero), nfeAccessKey: chave, nfeDate: iso(dataMs), xml };
}

/** Pedido completo fictício. Faturado, enviado ou entregue: com a nota do marketplace (fulfillment → OrderType 1). */
function montarPedido(n, { status = 'APPROVED', canal = CANAIS[n % CANAIS.length], itens = null, criadoMs = Date.now() - (n + 1) * DIA / 3, fulfillment = false, cnpjEmitente = LOJAS[0] } = {}) {
  const [nome, sobrenome] = NOMES[n % NOMES.length];
  const cliente = `${nome} ${sobrenome}`;
  const lista = itens || [PRODUTOS[n % PRODUTOS.length], ...(n % 2 ? [PRODUTOS[(n + 2) % PRODUTOS.length]] : [])].map((p, k) => ({ ...p, quantidade: 1 + ((n + k) % 3) }));
  const orderItems = lista.map((p, k) => {
    const desconto = k === 0 && n % 4 === 0 ? r2(p.price * 0.05) : 0;
    return {
      sku: p.sku, productId: p.sku, variantId: '', name: p.nome, quantity: p.quantidade, price: r2(p.price - desconto), originalPrice: p.price,
      discount: r2(desconto * p.quantidade), unitDiscount: desconto, isKit: false,
    };
  });
  const produtos = r2(orderItems.reduce((s, i) => s + i.price * i.quantity, 0));
  const frete = n % 3 === 0 ? 0 : r2(15 + n * 1.7);
  const id = `P4M-${String(1000 + n)}`;
  const doc = cpfFicticio(n);
  return {
    id, orderId: String(900000 + n), orderIdCustom: '', fulfillmentRefId: fulfillment ? `FUL-${1000 + n}` : '', OrderType: fulfillment ? 1 : 0,
    status, integratedStore: false, createdAt: iso(criadoMs), updatedAt: iso(criadoMs + 3600000), estimatedDeliveredAt: iso(criadoMs + 7 * DIA),
    saleChannel: canal.id, saleChannelName: canal.nome, saleChannelOrderId: `${canal.id}-${700000 + n}`, saleChannelDocumentId: '',
    billing: {
      ...endereco(n, cliente), documentId: doc, email: `${nome.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}.cliente${n}@exemplo.ficticio`,
      phone: `41 9${String(80000000 + n * 1371).slice(0, 8)}`, gender: n % 2 ? 'M' : 'F', dateOfBirth: `198${n % 10}-0${1 + (n % 9)}-1${n % 9}`,
      stateRegistrationId: '', taxPayer: false,
    },
    shipping: { ...endereco(n, cliente), shippingName: n % 2 ? 'Transportadora Fictícia Expressa' : 'Envio padrão do canal', shippingCost: frete },
    orderItems, totalAmount: r2(produtos + frete), shippingCost: frete, interest: 0, discount: r2(orderItems.reduce((s, i) => s + i.discount, 0)),
    payments: [{ method: n % 3 === 0 ? 'PIX' : 'CREDIT_CARD', installments: n % 3 === 0 ? 1 : 1 + (n % 4), value: r2(produtos + frete) }],
    invoices: ['INVOICED', 'SHIPPED', 'COMPLETED'].includes(status) ? [notaFicticia(n, { total: r2(produtos + frete), cnpj: cnpjEmitente, dataMs: criadoMs + 7200000 })] : [],
    shipment: null, deliveredAt: null,
  };
}

function dadosIniciais() {
  const agora = Date.now();
  const pedidos = [];
  const plano = ['CREATED', 'CREATED', 'CREATED', 'APPROVED', 'APPROVED', 'APPROVED', 'APPROVED', 'APPROVED', 'APPROVED', 'APPROVED', 'APPROVED', 'APPROVED',
    'CANCELED', 'INVOICED', 'INVOICED', 'SHIPPED'];
  plano.forEach((status, n) => pedidos.push(montarPedido(n, { status, criadoMs: agora - (plano.length - n) * DIA / 4, fulfillment: status === 'INVOICED' && n % 2 === 0 })));
  // Casos da importação: repetido na listagem, SKU inexistente, SKU repetido no cadastro do SAX, canal com etiqueta e kit
  const repetido = montarPedido(16, { status: 'APPROVED', criadoMs: agora - DIA / 8 });
  pedidos.push(repetido, repetido);
  pedidos.push(montarPedido(17, { status: 'APPROVED', criadoMs: agora - DIA / 9, itens: [{ ...PRODUTOS[0], quantidade: 1 }, { ...SKU_INEXISTENTE, quantidade: 2 }] }));
  pedidos.push(montarPedido(18, { status: 'APPROVED', criadoMs: agora - DIA / 10, itens: [{ ...PRODUTO_DUP, quantidade: 3 }] }));
  pedidos.push(montarPedido(19, { status: 'APPROVED', criadoMs: agora - DIA / 11, canal: CANAIS[4], itens: [{ ...PRODUTOS[1], quantidade: 2 }] }));
  const kit = montarPedido(20, { status: 'APPROVED', criadoMs: agora - DIA / 12, itens: [{ ...PRODUTOS[3], quantidade: 1 }] });
  kit.orderItems = [{
    sku: 'P4M-KIT-PINTURA', productId: 'P4M-KIT-PINTURA', name: 'Kit pintura (tinta + 2 pincéis)', quantity: 1, price: 310.9, originalPrice: 310.9, discount: 0, unitDiscount: 0,
    isKit: true, kitDetails: { components: [{ productId: 'P4M-TIN-003', quantity: 1, price: 289.0 }, { productId: 'P4M-PIN-004', quantity: 2, price: 21.9 }] },
  }];
  kit.totalAmount = r2(310.9 + kit.shippingCost);
  kit.discount = 0;
  pedidos.push(kit);
  return { pedidos, produtos: [...PRODUTOS, PRODUTO_DUP].map((p) => ({ sku: p.sku, productId: p.sku, name: p.nome, price: p.price, salePrice: null, stock: p.stock, crossDockingDays: 0, salesChannels: [], mercadoLivreAds: [] })) };
}

function criar() {
  let dados = dadosIniciais();
  const configInicial = () => ({ falhar429: 0, corpo429: 0, falhar500: 0, demorarMs: 0, limitePorMinuto: 100, etiquetaIndisponivel: 0, recusarSkus: [] });
  let config = configInicial();
  let seq = 1;
  let tokensUsuario = new Set();
  let tokensLoja = new Map(); // token → { cnpj, validade }
  let refreshs = new Map(); // refresh → cnpj
  let janelas = new Map(); // cnpj → [instantes]
  const chamadas = [];
  let porta = 0;

  const responder = (res, status, corpo, cabecalhos = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...cabecalhos });
    res.end(corpo === undefined ? '' : JSON.stringify(corpo));
  };
  const erro = (res, status, message, cabecalhos) => responder(res, status, { statusCode: status, message }, cabecalhos);
  const novoParDaLoja = (cnpj) => {
    const accessToken = `loja-${cnpj}-${seq}-${Math.random().toString(36).slice(2, 10)}`;
    const refreshToken = `refresh-${cnpj}-${seq}-${Math.random().toString(36).slice(2, 10)}`;
    seq += 1;
    tokensLoja.set(accessToken, { cnpj, validade: Date.now() + 24 * 3600000 });
    refreshs.set(refreshToken, cnpj);
    return { accessToken, refreshToken };
  };
  const bearer = (req) => String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');

  async function tratar(req, res, corpo) {
    const url = new URL(req.url, 'http://localhost');
    const rota = url.pathname.replace(/^\/+|\/+$/g, '');
    const M = req.method;
    chamadas.push({ metodo: M, rota, em: Date.now() });
    if (chamadas.length > 2000) chamadas.splice(0, chamadas.length - 2000);

    // Controle do simulador
    if (rota === '_simulador/estado') return responder(res, 200, { config, pedidos: dados.pedidos.length, produtos: dados.produtos, lojas_com_token: [...new Set([...tokensLoja.values()].map((t) => t.cnpj))], chamadas: chamadas.slice(-50) });
    if (rota === '_simulador/reiniciar' && M === 'POST') {
      dados = dadosIniciais(); config = configInicial();
      tokensUsuario = new Set(); tokensLoja = new Map(); refreshs = new Map(); janelas = new Map(); chamadas.length = 0;
      return responder(res, 200, { ok: true });
    }
    if (rota === '_simulador/config' && M === 'POST') {
      const c = corpo || {};
      if (c.expirarTokens) { tokensLoja = new Map(); delete c.expirarTokens; }
      config = { ...config, ...c };
      return responder(res, 200, config);
    }
    if (rota === '_simulador/produto' && M === 'POST') {
      const c = corpo || {};
      const sku = String(c.sku || '').trim();
      if (!sku) return erro(res, 400, 'sku obrigatório');
      let p = dados.produtos.find((y) => y.sku === sku);
      if (!p) { p = { sku, productId: sku, price: 0, salePrice: null, stock: 0, crossDockingDays: 0, salesChannels: [], mercadoLivreAds: [] }; dados.produtos.push(p); }
      Object.assign(p, c);
      return responder(res, 200, p);
    }
    if (rota === '_simulador/pedido' && M === 'POST') {
      const n = dados.pedidos.length;
      const c = corpo || {};
      // Pedido que já existe (mesmo id): muda os campos informados (ex.: status CANCELED) e a data de alteração
      const existente = c.id ? dados.pedidos.find((x) => x.id === c.id) : null;
      if (existente) { Object.assign(existente, c, { updatedAt: iso(Date.now()) }); return responder(res, 200, existente); }
      const canal = c.saleChannel ? { id: String(c.saleChannel), nome: c.saleChannelName || `Canal ${c.saleChannel} (simulado)` } : undefined;
      const p = { ...montarPedido(n, { status: c.status || 'APPROVED', fulfillment: Number(c.OrderType) === 1, cnpjEmitente: c.cnpjEmitente || LOJAS[0], ...(canal ? { canal } : {}) }), ...c };
      delete p.cnpjEmitente;
      p.updatedAt = iso(Date.now());
      dados.pedidos.push(p);
      return responder(res, 201, p);
    }

    if (config.demorarMs) await new Promise((r) => setTimeout(r, config.demorarMs));
    if (config.falhar500 > 0) { config.falhar500 -= 1; return erro(res, 500, 'Internal server error (simulado)'); }
    if (config.falhar429 > 0) { config.falhar429 -= 1; return erro(res, 429, 'Too Many Requests', { 'Retry-After': '1' }); }

    // Autenticação
    if (rota === 'auth/login' && M === 'POST') {
      const c = corpo || {};
      if (c.login !== USUARIO || c.password !== SENHA) return erro(res, 401, 'Login ou senha inválidos');
      const t = `usuario-${seq}-${Math.random().toString(36).slice(2, 10)}`; seq += 1;
      tokensUsuario.add(t);
      return responder(res, 200, { accessToken: t });
    }
    let x;
    if ((x = rota.match(/^stores\/([^/]+)\/software-houses\/([^/]+)\/token$/)) && M === 'GET') {
      if (!tokensUsuario.has(bearer(req))) return erro(res, 401, 'Unauthorized');
      if (!/^\d{14}$/.test(x[2])) return erro(res, 403, 'Software house não autorizada');
      if (!LOJAS.includes(x[1])) return erro(res, 404, 'Loja não encontrada para este CNPJ');
      return responder(res, 200, novoParDaLoja(x[1]));
    }
    if (rota === 'auth/refresh' && M === 'POST') {
      const r = corpo && corpo.refreshToken;
      const cnpj = refreshs.get(r);
      if (!cnpj) return erro(res, 401, 'Refresh token inválido');
      refreshs.delete(r);
      return responder(res, 200, novoParDaLoja(cnpj));
    }
    if (rota === 'auth' && M === 'POST') {
      const t = tokensLoja.get(bearer(req));
      if (!t) return erro(res, 401, 'Unauthorized');
      return responder(res, 200, novoParDaLoja(t.cnpj));
    }

    // Demais rotas: token da loja + limite de 100 por minuto por loja
    const sessao = tokensLoja.get(bearer(req));
    if (!sessao || sessao.validade < Date.now()) return erro(res, 401, 'Unauthorized');
    const agora = Date.now();
    const janela = (janelas.get(sessao.cnpj) || []).filter((t) => agora - t < 60000);
    if (janela.length >= config.limitePorMinuto) {
      janelas.set(sessao.cnpj, janela);
      return erro(res, 429, 'Too Many Requests', { 'Retry-After': String(Math.max(1, Math.ceil((60000 - (agora - janela[0])) / 1000))) });
    }
    janela.push(agora);
    janelas.set(sessao.cnpj, janela);
    if (config.corpo429 > 0) { config.corpo429 -= 1; return responder(res, 200, { status: 429, message: 'Too Many Requests' }); }

    if (rota === 'orders' && M === 'GET') {
      const q = url.searchParams;
      let lista = dados.pedidos;
      if (q.get('status')) lista = lista.filter((p) => p.status === q.get('status'));
      if (q.get('integratedStore')) lista = lista.filter((p) => String(p.integratedStore) === String(q.get('integratedStore')).toLowerCase());
      if (q.get('updatedStartDate')) lista = lista.filter((p) => p.updatedAt >= q.get('updatedStartDate'));
      if (q.get('updatedEndDate')) lista = lista.filter((p) => p.updatedAt <= q.get('updatedEndDate'));
      const pagina = Math.max(1, Number(q.get('_page')) || 1);
      // (o pedido repetido de propósito aparece duas vezes na listagem, como acontece na Plug4Market)
      const fatia = lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
      return responder(res, 200, {
        data: fatia.map((p) => ({ id: p.id, orderId: p.orderId, status: p.status, createdAt: p.createdAt, updatedAt: p.updatedAt, saleChannel: p.saleChannel, saleChannelName: p.saleChannelName, totalAmount: p.totalAmount })),
        total: lista.length, _page: pagina, _limit: POR_PAGINA,
      });
    }
    if ((x = rota.match(/^orders\/([^/]+)\/label$/)) && M === 'GET') {
      const p = dados.pedidos.find((y) => y.id === decodeURIComponent(x[1]));
      if (!p) return erro(res, 404, 'Pedido não encontrado');
      if (!CANAIS_COM_ETIQUETA.includes(String(p.saleChannel)) || !['INVOICED', 'SHIPPED', 'COMPLETED'].includes(p.status)) {
        return responder(res, 400, { statusCode: 400, message: 'A Operação é permitida apenas para pedidos com status FATURADO/INVOICED' });
      }
      const pdf = (txt) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n% ${txt}\n%%EOF\n`, 'latin1');
      if (config.etiquetaIndisponivel > 0) {
        config.etiquetaIndisponivel -= 1;
        res.writeHead(200, { 'Content-Type': 'application/pdf' });
        return res.end(pdf('Erro ao gerar etiqueta do pedido. Tente novamente em alguns minutos'));
      }
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      return res.end(pdf(`Etiqueta ficticia do pedido ${p.orderId} - ${p.shipping && p.shipping.shippingName}`));
    }
    if ((x = rota.match(/^orders\/([^/]+)$/)) && M === 'GET') {
      const p = dados.pedidos.find((y) => y.id === decodeURIComponent(x[1]));
      return p ? responder(res, 200, p) : erro(res, 404, 'Pedido não encontrado');
    }
    if ((x = rota.match(/^orders\/([^/]+)\/(confirm|invoice|shipment|delivered)$/)) && M === 'POST') {
      const p = dados.pedidos.find((y) => y.id === decodeURIComponent(x[1]));
      if (!p) return erro(res, 404, 'Pedido não encontrado');
      const c = corpo || {};
      const tocar = () => { p.updatedAt = iso(Date.now()); };
      if (x[2] === 'confirm') { p.integratedStore = true; p.orderIdStore = String(c.orderIdStore || ''); tocar(); return responder(res, 200, {}); }
      if (p.status === 'CANCELED') return erro(res, 400, 'Pedido cancelado não pode ser alterado');
      if (x[2] === 'invoice') {
        if (!/^\d{44}$/.test(String(c.nfeAccessKey || ''))) return erro(res, 400, 'nfeAccessKey deve ter 44 dígitos');
        if (!c.nfeNumber) return erro(res, 400, 'nfeNumber é obrigatório');
        p.invoices = [{ nfeNumber: String(c.nfeNumber), nfeSerialNumber: String(c.nfeSerialNumber || ''), nfeAccessKey: c.nfeAccessKey, nfeDate: c.nfeDate || iso(Date.now()), xml: c.xml ? '(recebido)' : '' }];
        p.status = 'INVOICED'; tocar(); return responder(res, 200, {});
      }
      if (x[2] === 'shipment') {
        if (p.status !== 'INVOICED') return erro(res, 400, 'O pedido precisa estar faturado (INVOICED) para informar o envio');
        if (!c.trackingNumber) return erro(res, 400, 'trackingNumber é obrigatório');
        p.shipment = { trackingNumber: c.trackingNumber, shippingCarrier: c.shippingCarrier || '', trackingUrl: c.trackingUrl || '' };
        p.status = 'SHIPPED'; tocar(); return responder(res, 200, {});
      }
      if (p.status !== 'SHIPPED') return erro(res, 400, 'O pedido precisa estar enviado (SHIPPED) para ser entregue');
      p.deliveredAt = c.deliveredAt || iso(Date.now()); p.status = 'COMPLETED'; tocar(); return responder(res, 200, {});
    }
    // Catálogo (etapa 6a): categorias personalizadas da loja e atributos (como a Plug4Market: lista na raiz e, para cada nó
    // com children=true, GET /custom-categories/{id} devolve os filhos)
    if (rota === 'custom-categories' && M === 'GET') {
      return responder(res, 200, CATEGORIAS.filter((c) => c.parent === '#'));
    }
    if ((x = rota.match(/^custom-categories\/([^/]+)$/)) && M === 'GET') {
      const id = decodeURIComponent(x[1]);
      if (!CATEGORIAS.some((c) => c.id === id)) return erro(res, 404, 'Categoria não encontrada');
      return responder(res, 200, CATEGORIAS.filter((c) => c.parent === id));
    }
    if (rota === 'attributes' && M === 'GET') {
      const tipo = url.searchParams.get('type');
      if (!(tipo in ATRIBUTOS)) return erro(res, 400, 'type inválido');
      return responder(res, 200, ATRIBUTOS[tipo]);
    }
    if ((x = rota.match(/^products\/([^/]+)$/)) && (M === 'GET' || M === 'PUT')) {
      const sku = decodeURIComponent(x[1]);
      const p = dados.produtos.find((y) => y.sku === sku);
      if (!p) return erro(res, 404, 'Produto não encontrado');
      if (M === 'GET') return responder(res, 200, { ...p, salesChannels: (p.salesChannels || []).map((y) => (y && typeof y === 'object' ? Number(y.id) : Number(y))).filter((n) => n > 0) });
      if ((config.recusarSkus || []).includes(sku)) return erro(res, 400, `Produto ${sku} bloqueado no canal (simulado)`);
      const c = corpo || {};
      if (c.stock !== undefined) {
        if (!(Number(c.stock) >= 0)) return erro(res, 400, 'stock deve ser maior ou igual a zero');
        p.stock = Number(c.stock);
        if (c.crossDockingDays !== undefined) p.crossDockingDays = Number(c.crossDockingDays) || 0;
      }
      if (c.price !== undefined) {
        if (!(Number(c.price) > 0)) return erro(res, 400, 'price deve ser maior que zero');
        p.price = Number(c.price);
      }
      for (const k of ['salePrice', 'saleDateStart', 'saleDateEnd', 'salesChannels']) if (c[k] !== undefined) p[k] = c[k];
      if (c.images !== undefined) {
        if (!Array.isArray(c.images) || c.images.some((u) => !/^https?:\/\//i.test(String(u)))) return erro(res, 400, 'images deve ser uma lista de endereços http(s)');
        p.images = c.images.map(String);
      }
      for (const k of CAMPOS_CADASTRO) if (c[k] !== undefined) p[k] = c[k];
      return responder(res, 200, p);
    }
    if (rota === 'products' && M === 'POST') {
      const c = corpo || {};
      const sku = String(c.sku || '').trim();
      if (!sku) return erro(res, 400, 'sku é obrigatório');
      if (dados.produtos.some((y) => y.sku === sku)) return erro(res, 400, `Produto ${sku} já cadastrado na plataforma`);
      if (!String(c.name || '').trim()) return erro(res, 400, 'name é obrigatório');
      if (c.price !== undefined && !(Number(c.price) > 0)) return erro(res, 400, 'price deve ser maior que zero');
      const p = { sku, productId: String(c.productId || sku), price: Number(c.price) || 0, salePrice: null, stock: Number(c.stock) || 0, crossDockingDays: Number(c.crossDockingDays) || 0, salesChannels: [], mercadoLivreAds: [] };
      for (const k of ['salePrice', 'saleDateStart', 'saleDateEnd', 'salesChannels', ...CAMPOS_CADASTRO]) if (c[k] !== undefined) p[k] = c[k];
      dados.produtos.push(p);
      return responder(res, 201, p);
    }
    if (rota === 'products/announcements' && M === 'POST') {
      const c = corpo || {};
      const lista = Array.isArray(c.announcements) ? c.announcements : [];
      if (Number(c.saleChannel) !== 7 || !lista.length) return erro(res, 400, 'saleChannel 7 e announcements são obrigatórios');
      for (const a of lista) {
        const p = dados.produtos.find((y) => y.sku === String(a.sku || ''));
        if (!p) return erro(res, 404, `Produto ${a.sku} não encontrado`);
        if (!(Number(a.price) > 0)) return erro(res, 400, 'price deve ser maior que zero');
        p.mercadoLivreAds = p.mercadoLivreAds || [];
        dados.sequenciaML = (dados.sequenciaML || 4000) + 1;
        p.mercadoLivreAds.push({ id: `MLB${dados.sequenciaML}`, listingTypeId: String(a.listingType || '').toUpperCase() === 'PREMIUM' ? 'gold_pro' : 'gold_special', price: Number(a.price), title: a.productName || p.name || '' });
      }
      return responder(res, 201, {});
    }
    if ((x = rota.match(/^products\/([^/]+)\/announcements$/)) && M === 'PUT') {
      const p = dados.produtos.find((y) => y.sku === decodeURIComponent(x[1]));
      if (!p) return erro(res, 404, 'Produto não encontrado');
      const c = corpo || {};
      const ad = (p.mercadoLivreAds || []).find((y) => y.id === String(c.announcementId || ''));
      if (!ad) return erro(res, 404, `Anúncio ${c.announcementId} não encontrado`);
      if (c.price !== undefined) { if (!(Number(c.price) > 0)) return erro(res, 400, 'price deve ser maior que zero'); ad.price = Number(c.price); }
      if (c.productName) ad.title = c.productName;
      return responder(res, 200, ad);
    }
    return erro(res, 404, 'Cannot ' + M + ' /' + rota);
  }

  const servidor = http.createServer((req, res) => {
    let texto = '';
    req.on('data', (c) => { texto += c; });
    req.on('end', () => {
      let corpo = null;
      try { corpo = texto ? JSON.parse(texto) : null; } catch (e) { return erro(res, 400, 'JSON inválido'); }
      tratar(req, res, corpo).catch((e) => erro(res, 500, e.message));
    });
  });

  return {
    ouvir: (p = 0) => new Promise((pronto) => servidor.listen(p, '127.0.0.1', () => { porta = servidor.address().port; pronto(porta); })),
    fechar: () => new Promise((pronto) => servidor.close(() => pronto())),
    estado: () => ({ dados, config, chamadas, tokensLoja, refreshs }),
    configurar: (c) => { config = { ...config, ...c }; },
    expirarTokens: () => { tokensLoja = new Map(); },
    url: () => `http://127.0.0.1:${porta}`,
  };
}

module.exports = { criar, dadosIniciais, montarPedido, notaFicticia, chaveFicticia, USUARIO, SENHA, LOJAS, CANAIS, CANAIS_COM_ETIQUETA, PRODUTOS, PRODUTO_DUP, SKU_INEXISTENTE, STATUS, CATEGORIAS, ATRIBUTOS };

if (require.main === module) {
  const p = Number(process.argv[2]) || 3093;
  criar().ouvir(p).then((x) => console.log(`Xkey Marketplace (Plug4Market) simulada em http://127.0.0.1:${x}`));
}
