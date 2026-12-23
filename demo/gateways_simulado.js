/*
 * Simulador do Pagar.me (API v5) e do Mercado Pago (conta e relatório de liberações) para o demo e os testes da
 * Conciliação marketplace. Só dados fictícios; nada sai para a internet.
 *
 *   node demo/gateways_simulado.js [porta]      (padrão 3097)
 *   .env da API: PAGARME_API_URL=http://localhost:3097/core/v5  MERCADO_PAGO_API_URL=http://localhost:3097
 *
 * Credenciais aceitas: Pagar.me sk_simulador_loja (um recebedor) e sk_simulador_dois (dois recebedores); Mercado Pago
 * APP_USR-simulador-loja. Qualquer outra responde 401. GET /_simulador/estado mostra as chamadas (sem as credenciais).
 */
const http = require('http');

const RECEBEDOR = { id: 're_simulador0000000000001', name: 'Loja Exemplo Ltda', status: 'active' };
const OUTRO = { id: 're_simulador0000000000002', name: 'Parceiro Exemplo ME', status: 'active' };
const CHAVES = { sk_simulador_loja: [RECEBEDOR], sk_simulador_dois: [RECEBEDOR, OUTRO] };
const ACESSO_MP = 'APP_USR-simulador-loja';
const CONTA_MP = { id: 5550001112, nickname: 'LOJA_EXEMPLO' };
const DIA_MS = 24 * 3600 * 1000;

/** Cobranças e recebíveis fictícios. dia(n) → 'AAAA-MM-DD'. Valores em centavos. */
function dadosPagarme(dia) {
  const cobrancas = [];
  const recebiveis = [];
  let n = 9000;
  // lista: [parcela, dia, valor, taxa, antecipação, tipo]
  const venda = (code, parcelas, lista) => {
    const id = `ch_simulador${String(cobrancas.length + 1).padStart(4, '0')}`;
    cobrancas.push({ id, code, status: 'paid', amount: lista.filter((x) => !x[5]).reduce((s, x) => s + x[2], 0), last_transaction: { installments: parcelas } });
    for (const [installment, d, amount, fee, anticipation, type] of lista) {
      recebiveis.push({
        id: ++n, status: 'paid', amount, fee, anticipation_fee: anticipation || 0, fraud_coverage_fee: 0, installment, charge_id: id, recipient_id: RECEBEDOR.id,
        payment_date: `${dia(d)}T00:00:00Z`, accrual_at: `${dia(d - 30)}T15:00:00Z`, created_at: `${dia(d - 30)}T15:00:00Z`, type: type || 'credit',
        payment_method: parcelas > 1 ? 'credit_card' : 'pix',
      });
    }
  };
  venda('LV-2001', 1, [[1, -9, 20000, 798]]); // à vista
  venda('LV-2002', 3, [[1, -8, 10000, 399]]); // parcelada: só a 1ª parcela já foi paga
  venda('LV-2003', 3, [[1, -7, 6000, 239, 95], [2, -7, 6000, 239, 190], [3, -7, 6000, 239, 285]]); // antecipada
  venda('LV-2004', 2, [[1, -6, 12000, 479]]); // parcelada com um título só no SAX
  venda('LV-2005', 1, [[1, -6, 12000, 479], [1, -5, -12000, -479, 0, 'refund']]); // estornada
  venda('LV-2006', 1, [[1, -5, 8990, 359]]); // sem pedido no SAX
  venda('LV-2007', 1, [[1, -4, 9000, 359], [1, -2, -9000, 0, 0, 'chargeback']]); // contestada: a tarifa não volta
  venda('LV-2008', 1, [[1, -3, 15000, 599]]); // título de 149,00
  return { cobrancas, recebiveis };
}

const COLUNAS = ['DATE', 'SOURCE_ID', 'EXTERNAL_REFERENCE', 'RECORD_TYPE', 'DESCRIPTION', 'NET_CREDIT_AMOUNT', 'NET_DEBIT_AMOUNT', 'GROSS_AMOUNT', 'MP_FEE_AMOUNT',
  'FINANCING_FEE_AMOUNT', 'SHIPPING_FEE_AMOUNT', 'TAXES_AMOUNT', 'EFFECTIVE_COUPON_AMOUNT', 'BALANCE_AMOUNT', 'INSTALLMENTS', 'ORDER_ID'];

/** Relatório de liberações (CSV em inglês, como o da API) com as linhas entre os dois dias. */
function relatorioMercadoPago(dia, inicio, fim) {
  // [dia, id, referência, descrição, bruto, tarifa, parcelamento, pedido interno]
  const todas = [
    [-9, 70001, 'LV-3001', 'payment', 180, -8.98, 0, 880001],
    [-8, 70002, 'LV-3002', 'payment', 250, -12.48, -9.75, 880002],
    [-7, 70003, 'LV-3003', 'payment', 75, -3.74, 0, 880003],
    [-6, 70004, 'LV-3004', 'payment', 60, -2.99, 0, 880004],
    [-5, 70004, 'LV-3004', 'refund', -60, 2.99, 0, 880004],
    [-4, 70005, '', 'payment', 50, 0, 0, ''],
    [-3, 70006, '', 'payout', -400, 0, 0, ''],
  ];
  const v = (x) => (Math.round(x * 100) / 100).toFixed(2);
  let saldo = 100;
  const linhas = [];
  for (const [d, id, ref, descricao, bruto, tarifa, parc, pedido] of todas) {
    const liquido = Math.round((bruto + tarifa + parc) * 100) / 100;
    const data = dia(d);
    if (data > fim) continue;
    const antes = saldo;
    saldo = Math.round((saldo + liquido) * 100) / 100;
    if (data < inicio) continue;
    if (!linhas.length) linhas.push([`${inicio}T00:00:00.000-03:00`, '', '', 'initial_available_balance', '', v(antes), '0.00', v(antes), 0, 0, 0, 0, 0, v(antes), '', '']);
    linhas.push([`${data}T10:15:00.000-03:00`, id, ref, 'release', descricao, v(Math.max(liquido, 0)), v(Math.max(-liquido, 0)), v(bruto), v(tarifa), v(parc), '0.00', '0.00', '0.00', v(saldo), 1, pedido]);
  }
  if (linhas.length) linhas.push(['', '', '', 'total', '', v(saldo), '0.00', '', '', '', '', '', '', v(saldo), '', '']);
  return [COLUNAS, ...linhas].map((l) => l.join(',')).join('\n');
}

/** opcoes: { agora, esperaRelatorio: consultas ao /list até o relatório ficar pronto } */
function criar({ agora = Date.now(), esperaRelatorio = 1 } = {}) {
  const dia = (n) => new Date(agora - 3 * 3600 * 1000 + n * DIA_MS).toISOString().slice(0, 10);
  const estado = { ...dadosPagarme(dia), relatorios: [], configuracao: null, chamadas: [], limitar: 0 };

  const responder = ({ metodo = 'GET', url, headers = {}, corpo = '' }) => {
    const u = new URL(url, 'http://localhost');
    const q = Object.fromEntries(u.searchParams.entries());
    const enviar = (status, dados) => ({ status, headers: { 'content-type': 'application/json' }, corpo: typeof dados === 'string' ? dados : JSON.stringify(dados) });
    const auth = String(headers.Authorization || headers.authorization || '');
    const json = corpo ? JSON.parse(String(corpo)) : {};
    if (u.pathname === '/_simulador/estado') return enviar(200, estado);
    estado.chamadas.push({ metodo, caminho: u.pathname, query: q });
    if (estado.limitar > 0) { estado.limitar--; return enviar(429, { message: 'Too many requests' }); }

    if (u.pathname.startsWith('/core/v5/')) {
      const lista = CHAVES[Buffer.from(auth.replace(/^Basic /, ''), 'base64').toString('utf8').replace(/:$/, '')];
      if (!lista) return enviar(401, { message: 'Authorization has been denied for this request.' });
      const caminho = u.pathname.slice('/core/v5'.length);
      if (caminho === '/recipients') return enviar(200, { data: lista, paging: { total: lista.length } });
      if (caminho === '/payables') {
        const achados = estado.recebiveis.filter((r) => (!q.status || r.status === q.status) && (!q.recipient_id || r.recipient_id === q.recipient_id)
          && Date.parse(r.payment_date) >= Date.parse(q.payment_date_since) && Date.parse(r.payment_date) <= Date.parse(q.payment_date_until)
          && Date.parse(r.created_at) >= (q.created_since ? Date.parse(q.created_since) : agora - 180 * DIA_MS));
        const de = Number(q.forward_cursor) || 0;
        const tamanho = Math.min(Number(q.size) || 10, estado.paginaMaxima || 1000);
        const fim = de + tamanho;
        return enviar(200, { data: achados.slice(de, fim), paging: fim < achados.length ? { forward_cursor: String(fim) } : {} });
      }
      const c = caminho.match(/^\/charges\/([\w]+)$/);
      const achada = c && estado.cobrancas.find((x) => x.id === c[1]);
      return achada ? enviar(200, achada) : enviar(404, { message: 'Not found.' });
    }

    if (auth !== `Bearer ${ACESSO_MP}`) return enviar(401, { message: 'invalid access token' });
    const base = '/v1/account/release_report';
    if (u.pathname === '/users/me') return enviar(200, CONTA_MP);
    if (u.pathname === `${base}/config`) {
      if (metodo === 'GET') return estado.configuracao ? enviar(200, estado.configuracao) : enviar(404, { message: 'not found' });
      estado.configuracao = json;
      return enviar(200, json);
    }
    if (u.pathname === base && metodo === 'POST') {
      estado.relatorios.push({
        file_name: `saxweb-liberacoes-${CONTA_MP.id}-${estado.relatorios.length + 1}.csv`, begin_date: json.begin_date, end_date: json.end_date,
        date_created: new Date().toISOString(), created_from: 'manual', faltam: esperaRelatorio,
      });
      return enviar(202, {});
    }
    if (u.pathname === `${base}/list`) {
      const prontos = estado.relatorios.filter((r) => r.faltam <= 0);
      estado.relatorios.forEach((r) => { r.faltam--; });
      return enviar(200, prontos.map(({ faltam, ...r }) => r));
    }
    const r = estado.relatorios.find((x) => u.pathname === `${base}/${x.file_name}`);
    const local = (d) => new Date(Date.parse(d) - 3 * 3600 * 1000).toISOString().slice(0, 10);
    return r ? enviar(200, relatorioMercadoPago(dia, local(r.begin_date), local(r.end_date))) : enviar(404, { message: 'not found' });
  };

  const servidor = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
      const r = responder({ metodo: req.method, url: req.url, headers: req.headers, corpo });
      res.writeHead(r.status, r.headers);
      res.end(r.corpo);
    });
  });
  return { servidor, responder, estado, dia };
}

module.exports = { criar, relatorioMercadoPago, RECEBEDOR, OUTRO, ACESSO_MP, CONTA_MP };

if (require.main === module) {
  const porta = Number(process.argv[2]) || 3097;
  criar({ esperaRelatorio: 2 }).servidor.listen(porta, '127.0.0.1', () => console.log(`Simulador do Pagar.me e do Mercado Pago em http://localhost:${porta}`));
}
