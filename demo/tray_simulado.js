// Simulador da API da Tray para o ambiente demo e os testes (dados fictícios; nada sai da máquina). Nenhum teste do SAX Web
// chama a Tray nem um FTP de verdade. O FTP fictício das fotos é o mesmo da Commerceplus (criarFtp).
// Sobe junto com a API demo (subir.sh); a integração Tray da empresa 1 do demo aponta para cá (demo/dados/tray.js).
// Sozinho: node demo/tray_simulado.js [porta] [porta do FTP]   (padrão 3105 e 3106)
// Nos testes: const sim = require('./demo/tray_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Formato da documentação pública (developers.tray.com.br) e do que o SAX desktop usa (uIntegracaoTray.pas):
//   POST /web_api/auth (formulário consumer_key, consumer_secret, code) · GET /web_api/auth?refresh_token=   acesso e renovação
//     (cada renovação invalida a anterior). As demais levam ?access_token=.
//   GET orders/statuses · GET orders?status=&modified=&page=&limit= · GET orders/:id/complete
//   PUT orders/:id { Order } · POST orders/:id/invoices
//   GET products?reference= · POST products { Product } · PUT products/:id · POST e PUT products/variants[/:id]
//   POST products|variants/:id/images { Images } · POST e PUT categories[/:id] { Category }
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/config { falhar429, falhar500, vencerAcesso },
//   POST /_simulador/reiniciar, POST /_simulador/pedido { ...campos }, POST /_simulador/pedido/:id { ...campos },
//   POST /_simulador/produto { id, ...campos }, POST /_simulador/variacao { id, ...campos }.
const http = require('http');
const { criarFtp, cpfFicticio, cnpjFicticio, FTP_USUARIO, FTP_SENHA } = require('./commerceplus_simulado');

const CONSUMER_KEY = 'aplicativo-ficticio-demo';
const CONSUMER_SECRET = 'segredo-ficticio-tray';
const CODIGO = 'codigo-ficticio-da-loja';

const r2 = (v) => Math.round(v * 100) / 100;
/** Data e hora de Brasília "AAAA-MM-DD HH:MM:SS". */
const dataHora = (ms = Date.now()) => new Date(ms - 3 * 3600000).toISOString().slice(0, 19).replace('T', ' ');

const SITUACOES = [
  [1, 'AGUARDANDO PAGAMENTO', 'open'], [2, 'A ENVIAR', 'open'], [3, 'EM SEPARAÇÃO', 'open'], [4, 'ENVIADO', 'closed'], [5, 'FINALIZADO', 'closed'], [6, 'CANCELADO', 'canceled'],
];
const nomeSituacao = (id) => (SITUACOES.find((s) => s[0] === Number(id)) || [])[1];
const FORMAS = { cartao: 'Cartão de crédito - Loja Demo', pix: 'Pix - Loja Demo', boleto: 'Boleto - Loja Demo' };
const CANAIS = { loja: 'LOJA VIRTUAL', marketplace: 'MARKETPLACE FICTICIO' };
const ENVIOS = { economico: 'Entrega Econômica', expresso: 'Entrega Expressa' };

const CLIENTES = [
  ['Marina Lopes Fictícia', 'Rua das Acácias', '120', 'Zona 03', 'Maringá', 'PR', '87050000'],
  ['Otávio Reis Fictício', 'Avenida Brasil', '2500', 'Centro', 'Londrina', 'PR', '86010000'],
  ['Paula Nunes Fictícia', 'Rua XV de Novembro', '45', 'Centro', 'Curitiba', 'PR', '80020310'],
  ['Renato Dias Fictício', 'Rua das Palmeiras', '9', 'Jardim América', 'Cascavel', 'PR', '85801000'],
];

/** Pedido no formato da loja. o: { status, forma, parcelas, canal, envio, valorFrete, desconto, itens [{ product_id, variant_id, reference, name, price, quantity }], cnpj, marketplace, cliente }. */
function montarPedido(id, o = {}) {
  const c = CLIENTES[id % CLIENTES.length];
  const itens = o.itens || [{ product_id: 501, name: 'Item fictício', price: 100, quantity: 1 }];
  const produtos = r2(itens.reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0));
  const frete = r2(o.valorFrete ?? 20);
  const desconto = r2(o.desconto || 0);
  const quando = dataHora(Date.now() - Math.max(1, 7100 - id) * 60000);
  const endereco = { address: c[1], number: c[2], complement: '', neighborhood: c[3], city: c[4], state: c[5], zip_code: c[6] };
  return {
    id: String(id), status: o.status || 'A ENVIAR', date: quando.slice(0, 10), hour: quando.slice(11), modified: o.modified || quando, shipment: o.envio === undefined ? ENVIOS.economico : o.envio,
    shipment_value: frete.toFixed(2), taxes: '0.00', discount: desconto.toFixed(2), partial_total: produtos.toFixed(2), total: r2(produtos + frete - desconto).toFixed(2),
    payment_method: o.forma === undefined ? FORMAS.cartao : o.forma, installment: String(o.parcelas || 1), point_sale: o.canal || CANAIS.loja, partner_id: '', external_code: o.marketplace || '',
    store_note: '', estimated_delivery_date: '', sending_code: '',
    ...(o.marketplace ? { MarketplaceOrder: [{ MarketplaceOrder: { marketplace_order_id: o.marketplace } }] } : {}),
    Customer: {
      name: o.cnpj ? 'Comércio Fictício' : c[0], company_name: o.cnpj ? 'Comércio Fictício do Demo Ltda' : '', cpf: o.cnpj ? '' : cpfFicticio(710000000 + id), cnpj: o.cnpj || '', rg: '',
      state_inscription: '', email: `comprador${id}@exemplo.com.br`, gender: '', birth_date: '0000-00-00', phone: '4430000000', cellphone: '44999000000', ...endereco,
      CustomerAddresses: [{ CustomerAddress: { type: '1', ...endereco, ...(o.entrega || {}) } }], ...(o.cliente || {}),
    },
    ProductsSold: itens.map((i) => ({ ProductsSold: { product_id: String(i.product_id || ''), variant_id: String(i.variant_id || '0'), reference: i.reference || '', ean: '', name: i.name, price: Number(i.price).toFixed(2), quantity: String(i.quantity) } })),
  };
}

const dadosIniciais = () => ({
  proximo: 7010, proximoCadastro: 900,
  produtos: { 501: { name: 'Produto fictício A', reference: 'TR-501' }, 502: { name: 'Produto fictício B', reference: 'TR-502' }, 503: { name: 'Produto fictício C', reference: 'TR-503' }, 510: { name: 'Kit fictício', reference: 'TR-KIT' } },
  variacoes: {}, categorias: {}, imagens: {}, notas: [],
  pedidos: [
    montarPedido(7001, { parcelas: 3, itens: [{ product_id: 501, name: 'Produto fictício A', price: 89.9, quantity: 2 }, { product_id: 502, name: 'Produto fictício B', price: 45.5, quantity: 1 }] }),
    montarPedido(7002, { status: 'AGUARDANDO PAGAMENTO', forma: FORMAS.boleto, itens: [{ product_id: 502, name: 'Produto fictício B', price: 120, quantity: 1 }] }),
    montarPedido(7003, { canal: CANAIS.marketplace, forma: FORMAS.pix, desconto: 10, marketplace: 'MKT-2026-0001', itens: [{ product_id: 503, name: 'Produto fictício C', price: 259, quantity: 1 }] }),
    montarPedido(7004, { itens: [{ product_id: 599, reference: 'SEM-LIGACAO', name: 'Produto sem ligação', price: 60, quantity: 1 }] }),
    montarPedido(7005, { envio: ENVIOS.expresso, valorFrete: 39.9, itens: [{ product_id: 501, name: 'Produto fictício A', price: 89.9, quantity: 1 }] }),
    montarPedido(7006, { forma: FORMAS.pix, desconto: 5, itens: [{ product_id: 510, name: 'Kit fictício', price: 199.9, quantity: 1 }] }),
  ],
});

function criar() {
  let dados = dadosIniciais();
  const zerada = () => ({ falhar429: 0, falhar500: 0, vencerAcesso: false });
  let config = zerada();
  let chamadas = [];
  let acesso = { token: '', renovacao: '', n: 0 };
  const enviar = (res, status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(corpo === undefined ? '' : JSON.stringify(corpo)); };
  const ok = (res, corpo) => enviar(res, 200, corpo);
  const recusa = (res, status, message, causes) => enviar(res, status, { code: status, name: 'Erro', message, ...(causes ? { causes } : {}) });
  const criado = (res, id) => enviar(res, 201, { message: 'Created', id: String(id), code: 201 });
  const salvo = (res, id) => ok(res, { message: 'Saved', id: String(id), code: 200 });

  function autorizar(res) {
    acesso = { n: acesso.n + 1, token: `acesso-ficticio-${acesso.n + 1}`, renovacao: `renovacao-ficticia-${acesso.n + 1}` };
    config.vencerAcesso = false;
    return ok(res, {
      code: 200, message: 'Token gerado', access_token: acesso.token, refresh_token: acesso.renovacao, store_id: '1',
      date_expiration_access_token: dataHora(Date.now() + 3 * 3600000), date_expiration_refresh_token: dataHora(Date.now() + 30 * 86400000),
    });
  }

  function tratar(req, res, texto) {
    const url = new URL(req.url, 'http://local');
    const M = req.method;
    const formulario = /urlencoded/.test(req.headers['content-type'] || '');
    const corpo = texto ? (formulario ? Object.fromEntries(new URLSearchParams(texto)) : JSON.parse(texto)) : {};
    if (url.pathname.startsWith('/_simulador/')) {
      const c = url.pathname.replace('/_simulador/', '');
      if (c === 'estado') return ok(res, { ...dados, config, chamadas });
      if (c === 'config' && M === 'POST') { config = { ...config, ...corpo }; return ok(res, config); }
      if (c === 'reiniciar' && M === 'POST') { dados = dadosIniciais(); chamadas = []; config = zerada(); return ok(res, { ok: true }); }
      if (c === 'pedido' && M === 'POST') { const p = montarPedido(dados.proximo++, corpo); dados.pedidos.push(p); return ok(res, p); }
      if (c === 'produto' && M === 'POST') { dados.produtos[corpo.id] = { ...corpo }; return ok(res, corpo); }
      if (c === 'variacao' && M === 'POST') { dados.variacoes[corpo.id] = { ...corpo }; return ok(res, corpo); }
      const x = c.match(/^pedido\/(\d+)$/);
      const p = x && dados.pedidos.find((y) => y.id === x[1]);
      if (p && M === 'POST') { Object.assign(p, { modified: dataHora() }, corpo); return ok(res, p); }
      return recusa(res, 404, 'Rota do simulador desconhecida');
    }
    if (!url.pathname.startsWith('/web_api/')) return recusa(res, 404, 'Rota não encontrada');
    const rota = url.pathname.replace('/web_api/', '').replace(/\/+$/, '');
    const q = url.searchParams;
    if (rota === 'auth') {
      chamadas.push({ metodo: M, rota, query: {}, corpo: null });
      if (M === 'POST') {
        if (corpo.consumer_key !== CONSUMER_KEY || corpo.consumer_secret !== CONSUMER_SECRET || corpo.code !== CODIGO) return recusa(res, 401, 'Invalid code');
        return autorizar(res);
      }
      return q.get('refresh_token') && q.get('refresh_token') === acesso.renovacao ? autorizar(res) : recusa(res, 401, 'Invalid refresh_token');
    }
    const query = Object.fromEntries([...q.entries()].filter(([k]) => k !== 'access_token'));
    chamadas.push({ metodo: M, rota, query, corpo: texto ? texto.slice(0, 3000) : null });
    if (config.vencerAcesso || !acesso.token || q.get('access_token') !== acesso.token) return recusa(res, 401, 'Token inválido ou expirado');
    if (config.falhar429 > 0) { config.falhar429 -= 1; res.setHeader('Retry-After', '1'); return recusa(res, 429, 'Limite de requisições'); }
    if (config.falhar500 > 0) { config.falhar500 -= 1; return recusa(res, 500, 'Erro interno simulado'); }

    const limite = Math.min(50, Number(q.get('limit')) || 30);
    const pagina = Math.max(1, Number(q.get('page')) || 1);
    const listar = (lista, chave, dentro) => ok(res, { paging: { total: lista.length, page: pagina, offset: (pagina - 1) * limite, limit: limite, maxLimit: 50 }, [chave]: lista.slice((pagina - 1) * limite, pagina * limite).map((x) => ({ [dentro]: x })) });
    if (M === 'GET' && rota === 'orders/statuses') return listar(SITUACOES.map(([id, status, type]) => ({ id: String(id), status, type, default: '1' })), 'OrderStatuses', 'OrderStatus');
    if (M === 'GET' && rota === 'orders') {
      const lista = dados.pedidos.filter((p) => (!q.get('status') || p.status === q.get('status').toUpperCase()) && (!q.get('modified') || String(p.modified).startsWith(q.get('modified'))));
      return listar(lista.map(({ Customer, ProductsSold, ...p }) => p), 'Orders', 'Order');
    }
    let x = rota.match(/^orders\/(\d+)(\/complete|\/invoices)?$/);
    if (x) {
      const p = dados.pedidos.find((y) => y.id === x[1]);
      if (!p) return recusa(res, 404, 'Pedido não encontrado');
      if (M === 'GET') return ok(res, { Order: p });
      if (M === 'POST' && x[2] === '/invoices') {
        if (!corpo.key || !corpo.number || !corpo.xml_danfe) return recusa(res, 400, 'Informe a nota', { key: ['obrigatório'] });
        const id = dados.proximoCadastro++; dados.notas.push({ id, pedido: p.id, number: corpo.number, key: corpo.key, value: corpo.value }); return criado(res, id);
      }
      if (M === 'PUT' && !x[2]) {
        const { status_id: s, ...resto } = corpo.Order || {};
        if (s && !nomeSituacao(s)) return recusa(res, 400, 'Situação inválida');
        Object.assign(p, resto, s ? { status: nomeSituacao(s) } : {}, { modified: dataHora() }); return salvo(res, p.id);
      }
    }
    if (rota === 'products' && M === 'GET') {
      return listar(Object.entries(dados.produtos).filter(([, p]) => !q.get('reference') || p.reference === q.get('reference')).map(([id, p]) => ({ id, ...p })), 'Products', 'Product');
    }
    if (rota === 'products' && M === 'POST') {
      const p = corpo.Product || {};
      if (!p.name || !(Number(p.price) > 0)) return recusa(res, 400, 'Informe o nome e o preço', { name: ['obrigatório'] });
      const id = dados.proximoCadastro++; dados.produtos[id] = p; return criado(res, id);
    }
    if (rota === 'products/variants' && M === 'POST') {
      if (!dados.produtos[corpo.product_id]) return recusa(res, 400, 'Produto pai não encontrado');
      const id = dados.proximoCadastro++; dados.variacoes[id] = corpo; return criado(res, id);
    }
    x = rota.match(/^products\/variants\/(\d+)$/);
    if (x && M === 'PUT') { if (!dados.variacoes[x[1]]) return recusa(res, 404, 'Variação não encontrada'); Object.assign(dados.variacoes[x[1]], corpo); return salvo(res, x[1]); }
    x = rota.match(/^products\/(\d+)$/);
    if (x && M === 'PUT') { if (!dados.produtos[x[1]]) return recusa(res, 404, 'Produto não encontrado'); Object.assign(dados.produtos[x[1]], corpo.Product); return salvo(res, x[1]); }
    x = rota.match(/^(products|variants)\/(\d+)\/images$/);
    if (x && M === 'POST') {
      if (!(x[1] === 'products' ? dados.produtos : dados.variacoes)[x[2]]) return recusa(res, 404, 'Produto não encontrado');
      dados.imagens[`${x[1]}/${x[2]}`] = corpo.Images; return criado(res, x[2]);
    }
    if (rota === 'categories' && M === 'POST') { const id = dados.proximoCadastro++; dados.categorias[id] = corpo.Category; return criado(res, id); }
    x = rota.match(/^categories\/(\d+)$/);
    if (x && M === 'PUT') { if (!dados.categorias[x[1]]) return recusa(res, 404, 'Categoria não encontrada'); Object.assign(dados.categorias[x[1]], corpo.Category); return salvo(res, x[1]); }
    return recusa(res, 404, 'Rota não encontrada');
  }

  const servidor = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => { try { tratar(req, res, Buffer.concat(partes).toString('utf8')); } catch (e) { recusa(res, 500, e.message); } });
  });
  return {
    ouvir: (p = 0) => new Promise((pronto) => { servidor.listen(p, '127.0.0.1', () => pronto(servidor.address().port)); }),
    fechar: () => new Promise((pronto) => { servidor.close(() => pronto()); }),
    estado: () => ({ dados, config, chamadas, acesso }),
    configurar: (c) => { config = { ...config, ...c }; },
  };
}

module.exports = { criar, criarFtp, montarPedido, dadosIniciais, dataHora, cpfFicticio, cnpjFicticio, CONSUMER_KEY, CONSUMER_SECRET, CODIGO, FTP_USUARIO, FTP_SENHA, SITUACOES, FORMAS, CANAIS, ENVIOS };

if (require.main === module) {
  criar().ouvir(Number(process.argv[2]) || 3105).then((x) => console.log(`Tray simulada em http://127.0.0.1:${x}/web_api`));
  criarFtp().ouvir(Number(process.argv[3]) || 3106).then((x) => console.log(`FTP fictício das fotos em 127.0.0.1:${x}`));
}
