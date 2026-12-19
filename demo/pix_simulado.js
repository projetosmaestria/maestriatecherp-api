// Simulador da API Pix (cobrança imediata /cob, padrão do BACEN) do Sicredi, Sicoob, Inter e Itaú para o SAX PDV no
// ambiente demo e nos testes (dados fictícios; nada sai da máquina). Sobe junto com a API demo (subir.sh), que usa
// PDV_PIX_SIMULADOR_URL apontando para cá.
// Sozinho: node demo/pix_simulado.js [porta]   (padrão 3083)
// Nos testes: const sim = require('./demo/pix_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas (sem TLS mútuo: o simulador só atende 127.0.0.1), {banco} = sicredi, sicoob, inter ou itau:
//   POST  /{banco}/token          client_credentials → { access_token, expires_in }
//   PUT   /{banco}/v2/cob/:txid   { calendario.expiracao, valor.original, chave } → cobrança ATIVA com pixCopiaECola
//   GET   /{banco}/v2/cob/:txid   cobrança (com pix[] depois de paga)
//   PATCH /{banco}/v2/cob/:txid   { status: REMOVIDA_PELO_USUARIO_RECEBEDOR }
// Controle dos testes (fora da API do banco):
//   POST /_simular/pagar      { txid?, valor? }   paga a cobrança (sem txid: a última ativa)
//   POST /_simular/configurar { pagarApos: segundos (0 = não paga sozinho), semCopiaCola: bool }
//   POST /_simular/falhar     { vezes, status }   próximas N chamadas a /cob respondem com o status
//   POST /_simular/limpar
//   GET  /_simular/estado
const http = require('http');
const crypto = require('crypto');

const BANCOS = ['sicredi', 'sicoob', 'inter', 'itau'];
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

function criar() {
	const cobs = new Map();
	const conf = { pagarApos: 0, semCopiaCola: false, falhar: { vezes: 0, status: 500 } };
	let ultimaAtiva = '';
	const chamadas = [];

	function pagar(txid, valor) {
		const c = cobs.get(txid);
		if (!c || c.status !== 'ATIVA') return null;
		c.status = 'CONCLUIDA';
		c.pix = [{ endToEndId: `E${crypto.randomBytes(15).toString('hex').slice(0, 31).toUpperCase()}`, txid, valor: (valor ? r2(valor) : r2(c.valor.original)).toFixed(2), horario: new Date().toISOString() }];
		return c;
	}

	const resposta = (res, status, corpo) => {
		res.writeHead(status, { 'Content-Type': 'application/json' });
		res.end(corpo === undefined ? '' : JSON.stringify(corpo));
	};

	const servidor = http.createServer((req, res) => {
		let dados = '';
		req.on('data', (p) => { dados += p; });
		req.on('end', () => {
			let corpo = {};
			try { corpo = dados ? JSON.parse(dados) : {}; } catch (e) { corpo = {}; }
			const url = new URL(req.url, 'http://127.0.0.1');
			const partes = url.pathname.split('/').filter(Boolean);
			chamadas.push({ metodo: req.method, caminho: url.pathname, corpo, cabecalhos: req.headers });

			if (partes[0] === '_simular') {
				if (partes[1] === 'pagar') {
					const c = pagar(corpo.txid || ultimaAtiva, corpo.valor);
					return c ? resposta(res, 200, c) : resposta(res, 404, { erro: 'cobrança ativa não encontrada' });
				}
				if (partes[1] === 'configurar') { Object.assign(conf, corpo); return resposta(res, 200, conf); }
				if (partes[1] === 'falhar') { conf.falhar = { vezes: Number(corpo.vezes) || 1, status: Number(corpo.status) || 500 }; return resposta(res, 200, conf.falhar); }
				if (partes[1] === 'limpar') { cobs.clear(); chamadas.length = 0; Object.assign(conf, { pagarApos: 0, semCopiaCola: false, falhar: { vezes: 0, status: 500 } }); return resposta(res, 200, {}); }
				return resposta(res, 200, { cobrancas: [...cobs.values()], conf, chamadas: chamadas.slice(-50) });
			}

			const banco = partes[0];
			if (!BANCOS.includes(banco)) return resposta(res, 404, { title: 'Não encontrado' });
			if (partes[1] === 'token') return resposta(res, 200, { access_token: `token-${banco}-${crypto.randomBytes(6).toString('hex')}`, token_type: 'Bearer', expires_in: 300 });
			if (partes[1] !== 'v2' || partes[2] !== 'cob' || !partes[3]) return resposta(res, 404, { title: 'Não encontrado' });
			if (!String(req.headers.authorization || '').startsWith('Bearer ')) return resposta(res, 401, { title: 'Não autorizado' });
			if (conf.falhar.vezes > 0) {
				conf.falhar.vezes -= 1;
				return resposta(res, conf.falhar.status, { title: 'Falha simulada', detail: `Erro ${conf.falhar.status} simulado` });
			}
			const txid = decodeURIComponent(partes[3]);
			if (req.method === 'PUT') {
				if (!/^[A-Za-z0-9]{26,35}$/.test(txid)) return resposta(res, 400, { title: 'Requisição inválida', violacoes: [{ propriedade: 'txid', razao: 'deve ter de 26 a 35 letras e números' }] });
				if (!corpo.chave || !corpo.valor || !(Number(corpo.valor.original) > 0)) return resposta(res, 400, { title: 'Requisição inválida', detail: 'chave e valor.original são obrigatórios' });
				if (cobs.has(txid)) return resposta(res, 409, { title: 'txid em uso' });
				const location = `pix.simulado.local/qr/v2/${crypto.randomBytes(8).toString('hex')}`;
				const c = {
					txid, revisao: 0, status: 'ATIVA', calendario: { criacao: new Date().toISOString(), expiracao: Number(corpo.calendario && corpo.calendario.expiracao) || 3600 },
					location, loc: { location }, valor: { original: r2(corpo.valor.original).toFixed(2) }, chave: corpo.chave, solicitacaoPagador: corpo.solicitacaoPagador,
					pixCopiaECola: conf.semCopiaCola ? undefined : `00020101021226${String(location.length + 22).padStart(2, '0')}0014br.gov.bcb.pix25${String(location.length).padStart(2, '0')}${location}5204000053039865802BR5913PIX SIMULADO6008BRASILIA62070503***6304ABCD`,
				};
				cobs.set(txid, c);
				ultimaAtiva = txid;
				if (conf.pagarApos > 0) setTimeout(() => pagar(txid), conf.pagarApos * 1000).unref();
				return resposta(res, 201, c);
			}
			const c = cobs.get(txid);
			if (!c) return resposta(res, 404, { title: 'Cobrança não encontrada' });
			if (req.method === 'GET') return resposta(res, 200, c);
			if (req.method === 'PATCH') {
				if (corpo.status === 'REMOVIDA_PELO_USUARIO_RECEBEDOR' && c.status === 'ATIVA') c.status = 'REMOVIDA_PELO_USUARIO_RECEBEDOR';
				return resposta(res, 200, c);
			}
			return resposta(res, 405, { title: 'Método não permitido' });
		});
	});

	return {
		cobs, conf, chamadas, pagar,
		ouvir: (porta = 3083) => new Promise((ok) => servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port))),
		fechar: () => new Promise((ok) => servidor.close(() => ok())),
	};
}

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3083;
	criar().ouvir(porta).then((p) => console.log(`PIX simulado (Sicredi, Sicoob, Inter, Itaú) em http://127.0.0.1:${p}`));
}

module.exports = { criar };
