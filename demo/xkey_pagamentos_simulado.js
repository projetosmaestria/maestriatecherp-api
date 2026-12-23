// Simulador do XKEY Pagamentos (link de pagamento) para o ambiente demo: dados fictícios, nada sai da máquina.
// Sozinho: node demo/xkey_pagamentos_simulado.js [porta]   (padrão 3082). Sobe junto com a API demo (subir.sh); a integração
// da empresa 1 aponta para ele (demo/dados/xkey_pagamentos.js).
//
// Rotas imitadas:
//   POST /exec/invoice/create      header api-key = TOKEN → link aguardando
//   POST /exec/admin/invoices      header api-key = HASH, { filters: { slug } } → { items, total }
//   (o endereço do link é fictício: pagamentos.exemplo.com.br não abre)
// Controle dos testes:
//   POST /_simular/pagar    { slug?, method?: pix|creditcard|debitcard|billet, installments?, brand? }   (sem slug: o último aguardando)
//   POST /_simular/cancelar { slug? }
//   GET  /_simular/estado   links e o último corpo recebido na criação
const http = require('http');
const crypto = require('crypto');

const TOKEN = 'token-demo-xkey-pagamentos';
const HASH = 'hash-demo-xkey-pagamentos';

function criar() {
	const links = new Map();
	const recebidos = [];
	let seq = 5000;
	const servidor = http.createServer((req, res) => {
		let dados = '';
		req.on('data', (p) => { dados += p; });
		req.on('end', () => {
			const responder = (status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corpo)); };
			let corpo = {};
			try { corpo = dados ? JSON.parse(dados) : {}; } catch (e) { return responder(400, { codigo: 1, mensagem: 'JSON inválido' }); }
			const caminho = req.url.split('?')[0];
			const chave = req.headers['api-key'];
			if (caminho === '/exec/invoice/create') {
				if (chave !== TOKEN) return responder(401, { codigo: 401, mensagem: 'Chave de acesso inválida' });
				recebidos.push(corpo);
				const c = corpo.customer || {};
				if (!c.email || !(corpo.options && corpo.options.methods && corpo.options.methods.length)) return responder(422, { codigo: 7, memsagem: 'Dados do comprador incompletos' });
				const slug = crypto.randomBytes(5).toString('hex');
				const link = {
					slug, id: ++seq, cart_id: seq + 1000, app: 'loja-demonstracao', status: 'waiting', url: `https://pagamentos.exemplo.com.br/p/${slug}`, created_at: new Date().toISOString(),
					extra: { name: corpo.options.name }, payments: [], valor: corpo.products && corpo.products[0] && corpo.products[0].price,
				};
				links.set(slug, link);
				return responder(200, link);
			}
			if (caminho === '/exec/admin/invoices') {
				if (chave !== HASH) return responder(401, { codigo: 401, mensagem: 'Hash de acesso inválido' });
				const slug = corpo.filters && corpo.filters.slug;
				const itens = slug ? [links.get(slug)].filter(Boolean) : [...links.values()];
				return responder(200, { items: itens.slice(0, corpo.perPage || 1), total: itens.length });
			}
			if (caminho.startsWith('/_simular/')) {
				if (caminho.endsWith('/estado')) return responder(200, { links: [...links.values()], ultimo: recebidos[recebidos.length - 1] || null });
				const l = corpo.slug ? links.get(corpo.slug) : [...links.values()].filter((x) => x.status === 'waiting').pop();
				if (!l) return responder(404, { mensagem: 'link não encontrado' });
				if (caminho.endsWith('/cancelar')) { l.status = 'canceled'; return responder(200, l); }
				l.status = 'success';
				l.payments.push({ status: 'success', method: corpo.method || 'pix', details: { installments: corpo.installments || 1, nsu: String(seq), brand: corpo.brand || '' } });
				return responder(200, l);
			}
			return responder(404, { codigo: 404, mensagem: 'Rota não encontrada' });
		});
	});
	return {
		ouvir: (p) => new Promise((ok) => { servidor.listen(p, '127.0.0.1', () => { ok(servidor.address().port); }); }),
		fechar: () => new Promise((ok) => { servidor.close(ok); }),
	};
}

module.exports = { criar, TOKEN, HASH };

if (require.main === module) criar().ouvir(Number(process.argv[2]) || 3082).then((p) => console.log(`XKEY Pagamentos simulado em http://127.0.0.1:${p}`));
