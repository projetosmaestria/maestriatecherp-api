// Simulador da Shopee Open Platform v2 (só o que a conciliação usa) para o ambiente demo e os testes: dados fictícios,
// nada sai da máquina. Nenhum teste do SAX Web chama a Shopee de verdade.
// Sozinho: node demo/shopee_simulado.js [porta]   (padrão 3096). Na API: SHOPEE_API_URL=http://localhost:3096,
//   SHOPEE_PARTNER_ID=2000001 e SHOPEE_PARTNER_KEY=chave-ficticia-shopee-simulador.
// Nos testes (sem rede): const sim = require('./demo/shopee_simulado').criar();
//   http.usarTransporte(async (r) => sim.responder(r))   (mercado_livre/http.js; SHOPEE_API_URL qualquer endereço local)
//
// Confere partner_id, timestamp (5 min) e sign = HMAC-SHA256(partner_key, partner_id + caminho + timestamp
// [+ access_token + shop_id]) como a Shopee; erro no formato dela: { error, message, request_id }.
//   GET  /api/v2/shop/auth_partner?redirect=     volta ao redirect com code e shop_id (loja 900001)
//   POST /api/v2/auth/token/get { code, shop_id, partner_id }           acesso de 4 h + renovação (uso único)
//   POST /api/v2/auth/access_token/get { refresh_token, shop_id, partner_id }
//   GET  /api/v2/shop/get_shop_info
//   GET  /api/v2/payment/get_escrow_list?release_time_from&release_time_to&page_size&page_no (máx. 15 dias, página a partir de 1)
//   POST /api/v2/payment/get_escrow_detail_batch { order_sn_list } (máx. 50)
//   GET  /api/v2/payment/get_wallet_transaction_list?create_time_from&create_time_to&page_size&page_no (página a partir de 0)
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/reiniciar, POST /_simulador/config { falhar500 },
//   POST /_simulador/pedido { order_sn, liberado_em (s), order_income: {...} }, POST /_simulador/carteira { ...transação }.
const http = require('http');
const crypto = require('crypto');

const PARTNER_ID = 2000001;
const PARTNER_KEY = 'chave-ficticia-shopee-simulador';
const SHOP_ID = 900001;
const DIA = 24 * 3600;

const r2 = (v) => Math.round(v * 100) / 100;

// Pedido de exemplo do levantamento (Valor Total 99,90, Pix 4,99, taxas líquidas 9,85 + 15,15 → 69,91)
function pedidoExemplo(orderSn, liberadoEm, extra = {}) {
  return {
    order_sn: orderSn, liberado_em: liberadoEm,
    order_income: {
      escrow_amount: 69.91, buyer_total_amount: 94.91, original_price: 99.9, commission_fee: 11.99, service_fee: 18,
      net_commission_fee: 9.85, net_service_fee: 15.15, pix_discount: 4.99, seller_transaction_fee: 0, final_shipping_fee: 0,
      seller_return_refund: 0, escrow_tax: 0, order_ams_commission_fee: 0, ...extra,
    },
  };
}

function estadoInicial(agora = Math.floor(Date.now() / 1000)) {
  return {
    falhar500: 0,
    codigos: {},
    acessos: {},
    renovacoes: {},
    pedidos: [
      pedidoExemplo('2612010001AAAA', agora - 3 * DIA),
      pedidoExemplo('2612010002BBBB', agora - 2 * DIA, { escrow_amount: 0, seller_return_refund: -69.91 }),
      pedidoExemplo('2612010003CCCC', agora - DIA, { escrow_amount: 59.91, order_ams_commission_fee: 10 }),
    ],
    carteira: [
      { transaction_id: 7001, transaction_type: 201, amount: -150, create_time: agora - DIA, description: 'Saque para conta bancária', withdrawal_id: 55001, current_balance: 0 },
      { transaction_id: 7002, transaction_type: 450, amount: -12.5, create_time: agora - DIA, description: 'Ajuste de frete', current_balance: -12.5 },
      { transaction_id: 7003, transaction_type: 101, amount: 69.91, create_time: agora - 3 * DIA, order_sn: '2612010001AAAA', current_balance: 69.91 },
    ],
    chamadas: [],
  };
}

function criar() {
  let estado = estadoInicial();
  // Atende uma chamada sem rede (os testes usam pelo transporte falso de mercado_livre/http.js; o servidor, abaixo, também)
  const responder = ({ metodo = 'GET', url, corpo = '' }) => {
      const u = new URL(url, 'http://localhost');
      const caminho = u.pathname;
      const q = Object.fromEntries(u.searchParams.entries());
      let json = {};
      try { json = corpo ? JSON.parse(Buffer.isBuffer(corpo) ? corpo.toString('utf8') : corpo) : {}; } catch (e) { json = {}; }
      const req = { method: metodo };
      const enviar = (status, dados, headers = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, corpo: dados === undefined ? '' : JSON.stringify(dados) });
      const erro = (status, codigo, mensagem) => enviar(status, { error: codigo, message: mensagem, request_id: crypto.randomBytes(8).toString('hex') });
      const ok = (response, extra = {}) => enviar(200, { error: '', message: '', request_id: crypto.randomBytes(8).toString('hex'), ...extra, ...(response !== undefined ? { response } : {}) });

      if (caminho.startsWith('/_simulador/')) {
        if (caminho === '/_simulador/estado') return enviar(200, estado);
        if (caminho === '/_simulador/reiniciar') { estado = estadoInicial(); return enviar(200, { ok: true }); }
        if (caminho === '/_simulador/config') { Object.assign(estado, json); return enviar(200, { ok: true }); }
        if (caminho === '/_simulador/pedido') { const p = pedidoExemplo(json.order_sn, json.liberado_em, json.order_income); estado.pedidos.push(p); return enviar(200, p); }
        if (caminho === '/_simulador/carteira') { estado.carteira.push(json); return enviar(200, json); }
        return enviar(404, {});
      }
      estado.chamadas.push({ metodo: req.method, caminho, query: q, corpo: json });
      if (estado.falhar500 > 0) { estado.falhar500--; return erro(500, 'error_server', 'Falha simulada.'); }

      // Assinatura
      const ts = Number(q.timestamp);
      if (Number(q.partner_id) !== PARTNER_ID) return erro(403, 'error_partner', 'partner_id inválido.');
      if (!(Math.abs(Date.now() / 1000 - ts) <= 300)) return erro(403, 'error_param', 'timestamp fora do prazo.');
      const daLoja = !caminho.startsWith('/api/v2/auth/') && caminho !== '/api/v2/shop/auth_partner';
      const base = `${PARTNER_ID}${caminho}${ts}${daLoja ? `${q.access_token || ''}${q.shop_id || ''}` : ''}`;
      const esperado = crypto.createHmac('sha256', PARTNER_KEY).update(base).digest('hex');
      if (q.sign !== esperado) return erro(403, 'error_sign', 'Wrong sign.');
      if (daLoja) {
        const a = estado.acessos[q.access_token];
        if (!a || String(a.shopId) !== String(q.shop_id)) return erro(403, 'invalid_access_token', 'Invalid access_token.');
        if (a.expira < Date.now() / 1000) return erro(403, 'invalid_access_token', 'Access token expired.');
      }

      const novoAcesso = (shopId) => {
        const acesso = `ac-${crypto.randomBytes(12).toString('hex')}`;
        const renovacao = `rf-${crypto.randomBytes(12).toString('hex')}`;
        estado.acessos[acesso] = { shopId, expira: Math.floor(Date.now() / 1000) + 4 * 3600 };
        estado.renovacoes[renovacao] = { shopId };
        return { access_token: acesso, refresh_token: renovacao, expire_in: 4 * 3600, shop_id: shopId, partner_id: PARTNER_ID };
      };

      switch (caminho) {
        case '/api/v2/shop/auth_partner': {
          const code = `code-${crypto.randomBytes(8).toString('hex')}`;
          estado.codigos[code] = { shopId: SHOP_ID };
          const destino = new URL(q.redirect);
          destino.searchParams.set('code', code);
          destino.searchParams.set('shop_id', String(SHOP_ID));
          return enviar(302, undefined, { location: destino.toString() });
        }
        case '/api/v2/auth/token/get': {
          const c = estado.codigos[json.code];
          if (!c || Number(json.shop_id) !== c.shopId) return erro(400, 'error_auth', 'Invalid code.');
          delete estado.codigos[json.code];
          return enviar(200, { error: '', message: '', ...novoAcesso(c.shopId) });
        }
        case '/api/v2/auth/access_token/get': {
          const r = estado.renovacoes[json.refresh_token];
          if (!r || Number(json.shop_id) !== r.shopId) return erro(400, 'error_auth', 'Invalid refresh_token.');
          delete estado.renovacoes[json.refresh_token]; // uso único
          return enviar(200, { error: '', message: '', ...novoAcesso(r.shopId) });
        }
        case '/api/v2/shop/get_shop_info':
          return enviar(200, { error: '', message: '', shop_name: 'Loja Fictícia Shopee', region: 'BR', status: 'NORMAL' });
        case '/api/v2/payment/get_escrow_list': {
          const de = Number(q.release_time_from);
          const ate = Number(q.release_time_to);
          if (!(de > 0) || !(ate >= de)) return erro(400, 'error_param', 'release_time_from/release_time_to obrigatórios.');
          if (ate - de > 15 * DIA) return erro(400, 'error_param', 'O intervalo não pode passar de 15 dias.');
          const tamanho = Math.min(Number(q.page_size) || 40, 100);
          const pagina = Math.max(Number(q.page_no) || 1, 1);
          const todos = estado.pedidos.filter((p) => p.liberado_em >= de && p.liberado_em <= ate)
            .map((p) => ({ order_sn: p.order_sn, payout_amount: p.order_income.escrow_amount, escrow_release_time: p.liberado_em }));
          return ok({ escrow_list: todos.slice((pagina - 1) * tamanho, pagina * tamanho), more: pagina * tamanho < todos.length });
        }
        case '/api/v2/payment/get_escrow_detail_batch': {
          const lista = Array.isArray(json.order_sn_list) ? json.order_sn_list : [];
          if (!lista.length || lista.length > 50) return erro(400, 'error_param', 'order_sn_list deve ter de 1 a 50 pedidos.');
          return ok(lista.map((sn) => estado.pedidos.find((p) => p.order_sn === sn)).filter(Boolean)
            .map((p) => ({ escrow_detail: { order_sn: p.order_sn, buyer_user_name: 'comprador_ficticio', return_order_sn_list: p.order_income.seller_return_refund ? [`R${p.order_sn}`] : [], order_income: p.order_income } })));
        }
        case '/api/v2/payment/get_wallet_transaction_list': {
          const de = Number(q.create_time_from);
          const ate = Number(q.create_time_to);
          if (ate - de > 15 * DIA) return erro(400, 'error_param', 'O intervalo não pode passar de 15 dias.');
          const tamanho = Math.min(Number(q.page_size) || 40, 100);
          const pagina = Math.max(Number(q.page_no) || 0, 0);
          const todos = estado.carteira.filter((x) => x.create_time >= de && x.create_time <= ate);
          return ok({ transaction_list: todos.slice(pagina * tamanho, (pagina + 1) * tamanho), more: (pagina + 1) * tamanho < todos.length });
        }
        default:
          return erro(404, 'error_not_found', 'Caminho não existe no simulador.');
      }
  };
  const servidor = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
      const r = responder({ metodo: req.method, url: req.url, corpo });
      res.writeHead(r.status, r.headers);
      res.end(r.corpo);
    });
  });
  return {
    servidor,
    responder,
    ouvir: (porta = 3096) => new Promise((ok) => servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port))),
    fechar: () => new Promise((ok) => servidor.close(() => ok())),
    estado: () => estado,
    reiniciar: () => { estado = estadoInicial(); },
  };
}

module.exports = { criar, pedidoExemplo, PARTNER_ID, PARTNER_KEY, SHOP_ID, r2 };

if (require.main === module) {
  const porta = Number(process.argv[2]) || 3096;
  criar().ouvir(porta).then((p) => console.log(`Simulador da Shopee em http://localhost:${p} (partner_id ${PARTNER_ID})`));
}
