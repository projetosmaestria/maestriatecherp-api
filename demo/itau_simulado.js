// Simulador das APIs de boletos do Itaú para o ambiente demo e os testes (dados fictícios; nada sai da máquina). Nenhum
// teste do SAX Web chama o Itaú de verdade. Formato: docs/manuais/bancos/itau/api_cobranca.md. Sobe junto com a API demo
// (subir.sh), que usa COBRANCA_ITAU_URL apontando para cá (um servidor só para todas as APIs).
// Sozinho: node demo/itau_simulado.js [porta]   (padrão 3088)
// Nos testes: const sim = require('./demo/itau_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas (sem TLS mútuo: o simulador só atende 127.0.0.1):
//   POST  /oauth/token                                          client_credentials (client_id + client_secret)
//   POST  /cash_management/v2/boletos                           { data: { beneficiario, dado_boleto, ... } }
//   POST  /pix_recebimentos_conciliacoes/v2/boletos_pix         { beneficiario, dado_boleto, dados_qrcode: { chave } }
//   PATCH /cash_management/v2/boletos/:id/data_vencimento | /valor_nominal | /baixa   (id = beneficiário + carteira + nosso número)
//   GET   /boletoscash/v2/boletos?id_beneficiario&codigo_carteira&nosso_numero&view   { data: [...] }
//   GET   /francesas/:id_beneficiario/movimentacoes?data&numero_carteira&tipo_movimentacao&tipo_cobranca&page
// Controle dos testes (fora da API do banco):
//   POST /_simular/pagar  { nossoNumero, valor?, data?, tarifa?, pix? }  → liquidação na francesinha do dia
//   POST /_simular/falhar { vezes, status }   próximas N inclusões respondem com o status
//   POST /_simular/limpar
//   GET  /_simular/estado
const http = require('http');
const crypto = require('crypto');

const CLIENT_ID = 'cliente-demo-itau';
const CLIENT_SECRET = 'segredo-demo-itau';
const POR_PAGINA = 50;
const p2 = (n) => String(n).padStart(2, '0');
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const deCentavos = (s) => r2(Number(String(s || '0').replace(/\D/g, '')) / 100);
const decimal = (v) => r2(v).toFixed(2);

function codigoBarras(carteira, nossoNumero, valor, vencimento) {
	const fator = 1000 + Math.round((new Date(`${vencimento}T12:00:00Z`) - new Date('2025-02-22T12:00:00Z')) / 86400000);
	const livre = `${carteira}${String(nossoNumero).padStart(8, '0')}01234567890000`.slice(0, 25);
	const semDv = `3419${String(fator).padStart(4, '0')}${String(Math.round(valor * 100)).padStart(10, '0')}${livre}`;
	let soma = 0; let peso = 2;
	for (let i = semDv.length - 1; i >= 0; i--) { soma += Number(semDv[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	const r = 11 - (soma % 11);
	const dv = r === 0 || r === 10 || r === 11 ? 1 : r;
	return `${semDv.slice(0, 4)}${dv}${semDv.slice(4)}`;
}
const linhaDe = (cb) => `${cb.slice(0, 4)}${cb.slice(19, 24)}0${cb.slice(24, 34)}0${cb.slice(34, 44)}0${cb[4]}${cb.slice(5, 19)}`;

function criar({ clientId = CLIENT_ID, clientSecret = CLIENT_SECRET } = {}) {
	const estado = { boletos: new Map(), movimentos: [], chamadas: [], tokens: new Set(), falhar: { vezes: 0, status: 503 } };
	let servidor = null;

	function json(res, status, corpo) {
		res.writeHead(status, { 'Content-Type': 'application/json' });
		res.end(corpo === undefined ? '' : JSON.stringify(corpo));
	}
	const erro = (res, status, mensagem, campos = []) => json(res, status, { codigo: String(status), mensagem, campos });
	const chave = (benef, cart, nn) => `${benef}${cart}${String(nn).padStart(8, '0')}`;

	function remontar(b) {
		const cb = codigoBarras(b.carteira, b.nossoNumero, b.valor, b.vencimento);
		b.codigoBarras = cb;
		b.linha = linhaDe(cb);
	}
	function resposta(b) {
		return {
			id_boleto: b.id,
			beneficiario: { id_beneficiario: b.beneficiario },
			dado_boleto: {
				codigo_carteira: b.carteira, descricao_instrumento_cobranca: b.pix ? 'boleto_pix' : 'boleto',
				dados_individuais_boleto: [{
					id_boleto_individual: b.id, numero_nosso_numero: String(b.nossoNumero).padStart(8, '0'), data_vencimento: b.vencimento,
					valor_titulo: decimal(b.valor), numero_linha_digitavel: b.linha, codigo_barras: b.codigoBarras, situacao_geral_boleto: b.situacao, texto_seu_numero: b.seuNumero,
				}],
				...(b.pix ? { qrcode_pix: { emv: b.emv } } : {}),
			},
			...(b.pix ? { dados_qrcode: { chave: b.chavePix, emv: b.emv, txid: b.txid } } : {}),
		};
	}

	function validar(c) {
		const campos = [];
		const d = c.dado_boleto || {};
		const ind = (d.dados_individuais_boleto || [])[0] || {};
		const p = d.pagador || {};
		const pessoa = (p.pessoa || {}).tipo_pessoa || {};
		if (!/^\d{12}$/.test(String((c.beneficiario || {}).id_beneficiario || ''))) campos.push({ campo: 'id_beneficiario', mensagem: 'id_beneficiario deve ter 12 dígitos' });
		if (!/^\d{17}$/.test(String(ind.valor_titulo || ''))) campos.push({ campo: 'valor_titulo', mensagem: 'valor em centavos com 17 dígitos' });
		if (!/^\d{8}$/.test(String(ind.numero_nosso_numero || ''))) campos.push({ campo: 'numero_nosso_numero', mensagem: 'nosso número com 8 dígitos' });
		if (!ind.data_vencimento || ind.data_vencimento < hoje()) campos.push({ campo: 'data_vencimento', mensagem: 'data de vencimento anterior a hoje' });
		if (!/^\d{8}$/.test(String((p.endereco || {}).numero_CEP || ''))) campos.push({ campo: 'numero_CEP', mensagem: 'CEP deve ter 8 dígitos' });
		if (!pessoa.numero_cadastro_pessoa_fisica && !pessoa.numero_cadastro_nacional_pessoa_juridica) campos.push({ campo: 'tipo_pessoa', mensagem: 'documento do pagador obrigatório' });
		return campos;
	}

	async function lerCorpo(req) {
		const partes = [];
		for await (const p of req) partes.push(p);
		return Buffer.concat(partes).toString('utf8');
	}

	function registrar(res, c, pix) {
		if (estado.falhar.vezes > 0) { estado.falhar.vezes--; return erro(res, estado.falhar.status, 'Serviço indisponível'); }
		const campos = validar(c);
		if (pix && !(c.dados_qrcode && c.dados_qrcode.chave)) campos.push({ campo: 'chave', mensagem: 'chave Pix obrigatória no boleto com QR Code' });
		if (campos.length) return erro(res, 400, 'Requisição inválida', campos);
		const d = c.dado_boleto;
		const ind = d.dados_individuais_boleto[0];
		const k = chave(c.beneficiario.id_beneficiario, d.codigo_carteira, ind.numero_nosso_numero);
		if (estado.boletos.has(k)) return erro(res, 422, 'Boleto já existe para este nosso número');
		const b = {
			id: crypto.randomUUID(), beneficiario: c.beneficiario.id_beneficiario, carteira: d.codigo_carteira, nossoNumero: Number(ind.numero_nosso_numero),
			vencimento: ind.data_vencimento, valor: deCentavos(ind.valor_titulo), seuNumero: ind.texto_seu_numero || '', situacao: 'Em Aberto', pix,
			chavePix: pix ? c.dados_qrcode.chave : '', txid: pix ? crypto.randomBytes(12).toString('hex') : '',
		};
		if (pix) b.emv = `00020101021226930014br.gov.bcb.pix2571simulado.itau/${b.nossoNumero}5204000053039865802BR6304ABCD`;
		remontar(b);
		estado.boletos.set(k, b);
		return json(res, 200, pix ? resposta(b) : { data: resposta(b) });
	}

	async function tratar(req, res) {
		const u = new URL(req.url, 'http://127.0.0.1');
		const caminho = u.pathname.replace(/\/+$/, '') || '/';
		const bruto = await lerCorpo(req);
		let corpo = {};
		if (bruto && /json/.test(req.headers['content-type'] || '')) { try { corpo = JSON.parse(bruto); } catch (e) { return erro(res, 400, 'JSON inválido'); } }
		estado.chamadas.push({ metodo: req.method, caminho, query: Object.fromEntries(u.searchParams), corpo, apikey: req.headers['x-itau-apikey'] || '', correlacao: req.headers['x-itau-correlationid'] || '' });

		if (caminho.startsWith('/_simular/')) {
			const acao = caminho.slice(10);
			if (acao === 'estado') return json(res, 200, { boletos: [...estado.boletos.values()], movimentos: estado.movimentos, chamadas: estado.chamadas });
			if (acao === 'limpar') { estado.boletos.clear(); estado.movimentos.length = 0; estado.chamadas.length = 0; estado.falhar = { vezes: 0, status: 503 }; return json(res, 200, { ok: true }); }
			if (acao === 'falhar') { estado.falhar = { vezes: Number(corpo.vezes) || 1, status: Number(corpo.status) || 503 }; return json(res, 200, { ok: true }); }
			if (acao === 'pagar') {
				const b = [...estado.boletos.values()].find((x) => x.nossoNumero === Number(corpo.nossoNumero));
				if (!b) return erro(res, 404, 'Boleto não encontrado no simulador');
				const pago = r2(corpo.valor || b.valor);
				const dif = r2(pago - b.valor);
				b.situacao = 'Pago';
				estado.movimentos.push({
					tipo: 'liquidacoes', bolecode: !!corpo.pix, beneficiario: b.beneficiario, carteira: b.carteira, data: corpo.data || hoje(),
					registro: {
						nosso_numero: String(b.nossoNumero).padStart(8, '0'), seu_numero: b.seuNumero, data_movimentacao: corpo.data || hoje(), valor_titulo: decimal(b.valor),
						valor_acrescimo: decimal(dif > 0 ? dif : 0), valor_decrescimo: decimal(dif < 0 ? -dif : 0), valor_liquido_lancado: decimal(pago - (Number(corpo.tarifa) || 0)),
					},
				});
				return json(res, 200, { ok: true });
			}
			return erro(res, 404, 'Ação de simulação desconhecida');
		}

		if (caminho === '/oauth/token' && req.method === 'POST') {
			const f = Object.fromEntries(new URLSearchParams(bruto));
			if (f.grant_type !== 'client_credentials' || f.client_id !== clientId || f.client_secret !== clientSecret) return json(res, 401, { error: 'invalid_client', error_description: 'client_id ou client_secret inválido' });
			const token = crypto.randomBytes(16).toString('hex');
			estado.tokens.add(token);
			return json(res, 200, { access_token: token, token_type: 'Bearer', expires_in: 300 });
		}
		const tok = String(req.headers.authorization || '').replace(/^Bearer /, '');
		if (!estado.tokens.has(tok)) return erro(res, 401, 'Token inválido');
		if (req.headers['x-itau-apikey'] !== clientId) return erro(res, 403, 'x-itau-apikey ausente ou diferente do client_id');

		if (caminho === '/cash_management/v2/boletos' && req.method === 'POST') return registrar(res, corpo.data || {}, false);
		if (caminho === '/pix_recebimentos_conciliacoes/v2/boletos_pix' && req.method === 'POST') return registrar(res, corpo, true);

		const alt = caminho.match(/^\/cash_management\/v2\/boletos\/(\d{12})(\d{3})(\d{8})\/(data_vencimento|valor_nominal|baixa)$/);
		if (alt && req.method === 'PATCH') {
			const b = estado.boletos.get(chave(alt[1], alt[2], alt[3]));
			if (!b) return erro(res, 404, 'Boleto não encontrado');
			if (b.situacao !== 'Em Aberto') return erro(res, 422, `Boleto ${b.situacao.toLowerCase()} não pode ser alterado`);
			if (alt[4] === 'data_vencimento') {
				if (!corpo.data_vencimento || corpo.data_vencimento < hoje()) return erro(res, 400, 'Requisição inválida', [{ campo: 'data_vencimento', mensagem: 'data de vencimento anterior a hoje' }]);
				b.vencimento = corpo.data_vencimento;
			} else if (alt[4] === 'valor_nominal') {
				if (!(Number(corpo.valor_titulo) > 0)) return erro(res, 400, 'Requisição inválida', [{ campo: 'valor_titulo', mensagem: 'valor inválido' }]);
				b.valor = r2(corpo.valor_titulo);
			} else {
				b.situacao = 'Baixada';
				estado.movimentos.push({ tipo: 'baixas', beneficiario: b.beneficiario, carteira: b.carteira, data: hoje(),
					registro: { nosso_numero: String(b.nossoNumero).padStart(8, '0'), seu_numero: b.seuNumero, data_movimentacao: hoje(), valor_titulo: decimal(b.valor) } });
			}
			remontar(b);
			return json(res, 204);
		}

		if (caminho === '/boletoscash/v2/boletos' && req.method === 'GET') {
			const q = Object.fromEntries(u.searchParams);
			let lista = [...estado.boletos.values()].filter((b) => b.beneficiario === q.id_beneficiario);
			if (q.codigo_carteira) lista = lista.filter((b) => b.carteira === q.codigo_carteira);
			if (q.nosso_numero) lista = lista.filter((b) => b.nossoNumero === Number(q.nosso_numero));
			if (!lista.length) return erro(res, 404, 'Nenhum boleto encontrado');
			return json(res, 200, { data: lista.map(resposta) });
		}

		const fr = caminho.match(/^\/francesas\/(\d{12})\/movimentacoes$/);
		if (fr && req.method === 'GET') {
			const q = Object.fromEntries(u.searchParams);
			const bolecode = q.tipo_cobranca === 'bolecode';
			const lista = estado.movimentos.filter((m) => m.beneficiario === fr[1] && m.data === q.data && m.tipo === q.tipo_movimentacao
				&& (!q.numero_carteira || m.carteira === q.numero_carteira) && (m.tipo !== 'liquidacoes' || !!m.bolecode === bolecode)).map((m) => m.registro);
			if (!lista.length) return erro(res, 404, 'Sem movimentação na data');
			const page = Math.max(1, Number(q.page) || 1);
			const total = Math.ceil(lista.length / POR_PAGINA);
			return json(res, 200, { data: lista.slice((page - 1) * POR_PAGINA, page * POR_PAGINA), pagination: { page, total_pages: total, total_elements: lista.length } });
		}
		return erro(res, 404, `Rota ${req.method} ${caminho} não existe no simulador`);
	}

	return {
		estado,
		ouvir(porta = 3088) {
			return new Promise((ok) => {
				servidor = http.createServer((req, res) => tratar(req, res).catch((e) => erro(res, 500, e.message)));
				servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port));
			});
		},
		fechar() { return new Promise((ok) => (servidor ? servidor.close(() => ok()) : ok())); },
	};
}

module.exports = { criar, CLIENT_ID, CLIENT_SECRET };

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3088;
	criar().ouvir(porta).then((p) => console.log(`Itaú simulado em http://127.0.0.1:${p}`));
}
