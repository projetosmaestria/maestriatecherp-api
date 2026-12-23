// Simulador do BB Pay (Banco do Brasil) para o ambiente demo: dados fictícios, nada sai da máquina.
// Sozinho: node demo/bbpay_simulado.js [porta]   (padrão 3078). Sobe junto com a API demo (subir.sh); a integração da
// empresa 1 aponta para ele (demo/dados/bbpay.js). Imita o que o SAX desktop envia e lê (a especificação do banco não foi
// consultada; sem TLS mútuo, porque a conexão é local).
//
// Rotas imitadas:
//   POST /oauth/token                 Basic CLIENT_ID:CLIENT_SECRET, form → { access_token, expires_in }
//   POST /checkout/solicitacoes       ?gw-dev-app-key=  Bearer → 201 com a solicitação
//   GET  /checkout/solicitacoes/{n}   ?numeroConvenio=&gw-dev-app-key=
// Controle dos testes:
//   POST /_simular/pagar  { numero? }              (sem número: a última aguardando)
//   POST /_simular/estado { numero?, codigo }      codigoEstadoSolicitacao (800 expirada, 850 abandonada, 900 excluída)
//   POST /_simular/token                           invalida os tokens já emitidos
//   GET  /_simular/estado                          solicitações e o último corpo recebido
const http = require('http');
const crypto = require('crypto');

const CLIENT_ID = 'cliente-demo-bbpay';
const CLIENT_SECRET = 'segredo-demo-bbpay';
const APP_KEY = 'appkey-demo-bbpay';
const CONVENIO = 701234;

function criar() {
	const solicitacoes = new Map();
	const tokens = new Set();
	let ultimo = null;
	let pedidosDeToken = 0;
	let seq = 9000000 + Math.floor(Date.now() / 1000) % 900000;
	const servidor = http.createServer((req, res) => {
		let dados = '';
		req.on('data', (p) => { dados += p; });
		req.on('end', () => {
			const responder = (status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corpo)); };
			const url = new URL(req.url, 'http://local');
			const q = url.searchParams;
			if (url.pathname === '/oauth/token') {
				pedidosDeToken++;
				if (req.headers.authorization !== `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`) return responder(401, { error: 'invalid_client', error_description: 'Credenciais inválidas' });
				const f = new URLSearchParams(dados);
				if (f.get('grant_type') !== 'client_credentials' || !f.get('scope')) return responder(400, { error: 'invalid_request' });
				const token = crypto.randomBytes(16).toString('hex');
				tokens.add(token);
				return responder(200, { access_token: token, token_type: 'Bearer', expires_in: 600, scope: f.get('scope') });
			}
			let corpo = {};
			try { corpo = dados ? JSON.parse(dados) : {}; } catch (e) { return responder(400, { codigo: 1, mensagem: 'JSON inválido' }); }
			if (url.pathname.startsWith('/_simular/')) {
				if (req.method === 'GET') return responder(200, { solicitacoes: [...solicitacoes.values()], ultimo, pedidosDeToken });
				if (url.pathname.endsWith('/token')) { tokens.clear(); return responder(200, { ok: true }); }
				const s = corpo.numero ? solicitacoes.get(Number(corpo.numero)) : [...solicitacoes.values()].filter((x) => x.codigoEstadoSolicitacao === 0).pop();
				if (!s) return responder(404, { mensagem: 'solicitação não encontrada' });
				s.codigoEstadoSolicitacao = url.pathname.endsWith('/pagar') ? 1 : Number(corpo.codigo);
				if (s.codigoEstadoSolicitacao === 1) Object.assign(s, { quantidadePagamentosEfetivados: 1, valorSomatorioPagamentosEfetivados: s.valorSolicitacao });
				return responder(200, s);
			}
			if (!url.pathname.startsWith('/checkout/solicitacoes')) return responder(404, { codigo: 404, mensagem: 'Rota não encontrada' });
			if (!tokens.has(String(req.headers.authorization || '').replace('Bearer ', ''))) return responder(401, { codigo: 401, mensagem: 'Token inválido ou expirado' });
			if (q.get('gw-dev-app-key') !== APP_KEY) return responder(403, { codigo: 403, mensagem: 'App Key inválida' });
			if (req.method === 'POST') {
				ultimo = corpo;
				const g = corpo.geral || {};
				if (Number(g.numeroConvenio) !== CONVENIO) return responder(422, { codigo: 12, memsagem: 'Convênio não encontrado' });
				if (!(g.valorSolicitacao > 0) || !(corpo.formasPagamento || []).length) return responder(422, { codigo: 7, mensagem: 'Dados da solicitação incompletos' });
				const numero = ++seq;
				const formas = corpo.formasPagamento.map((f) => f.codigoTipoPagamento);
				const s = {
					numeroSolicitacao: numero, descricaoSolicitacao: g.descricaoSolicitacao, codigoEstadoSolicitacao: 0, timestampCriacaoSolicitacao: new Date().toISOString(),
					timestampLimiteSolicitacao: g.timestampLimiteSolicitacao, urlSolicitacao: `https://bbpay.exemplo.com.br/pagar/${numero}`, valorSolicitacao: g.valorSolicitacao, pagamentoUnico: true,
					quantidadePagamentosEfetivados: 0, valorSomatorioPagamentosEfetivados: 0,
					...(formas.includes('PIX') ? { informacoesPix: { txId: `BBPAY${numero}`, textoQrCode: `00020101021226580014br.gov.bcb.pix0136demo-bbpay-${numero}5204000053039865802BR5913EXEMPLO LTDA6009JOINVILLE6304ABCD` } } : {}),
					...(formas.includes('BILLET') ? { informacoesBoleto: { linhaDigitavel: `00190000090${numero}0000000000000000100000000001000`, textoCodigoBarras: `0019100000000100000000000${numero}000000000000` } } : {}),
				};
				solicitacoes.set(numero, s);
				return responder(201, s);
			}
			const s = solicitacoes.get(Number(url.pathname.split('/').pop()));
			if (!s || Number(q.get('numeroConvenio')) !== CONVENIO) return responder(404, { codigo: 404, mensagem: 'Solicitação não encontrada' });
			return responder(200, s);
		});
	});
	return {
		ouvir: (p) => new Promise((ok) => { servidor.listen(p, '127.0.0.1', () => { ok(servidor.address().port); }); }),
		fechar: () => new Promise((ok) => { servidor.close(ok); }),
	};
}

module.exports = { criar, CLIENT_ID, CLIENT_SECRET, APP_KEY, CONVENIO };

if (require.main === module) criar().ouvir(Number(process.argv[2]) || 3078).then((p) => console.log(`BB Pay simulado em http://127.0.0.1:${p}`));
