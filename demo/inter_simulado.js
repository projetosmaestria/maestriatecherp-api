// Simulador da API de Cobrança (Bolepix) do Inter para o ambiente demo e os testes (dados fictícios; nada sai da máquina).
// Nenhum teste do SAX Web chama o Inter de verdade. Formato: docs/manuais/bancos/inter/api_cobranca.md (OpenAPI oficial
// na mesma pasta). Sobe junto com a API demo (subir.sh), que usa COBRANCA_INTER_URL apontando para cá.
// Sozinho: node demo/inter_simulado.js [porta]   (padrão 3089)
// Nos testes: const sim = require('./demo/inter_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas (sem TLS mútuo: o simulador só atende 127.0.0.1):
//   POST  /oauth/v2/token                       client_credentials (client_id + client_secret + escopos de cobrança)
//   POST  /cobranca/v3/cobrancas                → { codigoSolicitacao } (emissão assíncrona: a cobrança nasce EM_PROCESSAMENTO)
//   GET   /cobranca/v3/cobrancas/:id            { cobranca, boleto, pix }
//   GET   /cobranca/v3/cobrancas?dataInicial&dataFinal&filtrarDataPor&situacao&paginacao.*   { cobrancas, ultimaPagina, ... }
//   PATCH /cobranca/v3/cobrancas/:id            { dataVencimento?, valorNominal? } → { codigoEdicao, status: PROCESSANDO }
//   GET   /cobranca/v3/cobrancas/edicao/:cod    { status: SUCESSO }
//   POST  /cobranca/v3/cobrancas/:id/cancelar   { motivoCancelamento }
//   GET   /cobranca/v3/cobrancas/:id/pdf        { pdf (base64) }
//   GET   /cobranca/v3/cobrancas/sumario        [{ situacao, quantidade, valor }]
//   PUT/GET/DELETE /cobranca/v3/cobrancas/webhook
// Controle dos testes (fora da API do banco):
//   POST /_simular/emitir  { codigoSolicitacao? }  termina a emissão das cobranças pendentes (ou de uma)
//   POST /_simular/pagar   { codigoSolicitacao, valor?, data?, origem? ('BOLETO'|'PIX') }  → RECEBIDO
//   POST /_simular/expirar { codigoSolicitacao, data? }  → EXPIRADO
//   POST /_simular/configurar { emitirNaHora (bool), falharEmissao (motivo) }
//   POST /_simular/falhar  { vezes, status }   próximas N inclusões respondem com o status
//   POST /_simular/limpar
//   GET  /_simular/estado
const http = require('http');
const crypto = require('crypto');

const CLIENT_ID = 'cliente-demo-inter';
const CLIENT_SECRET = 'segredo-demo-inter';
const CONTA = '12345678';
const p2 = (n) => String(n).padStart(2, '0');
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

function codigoBarras(nossoNumero, valor, vencimento) {
	const fator = 1000 + Math.round((new Date(`${vencimento}T12:00:00Z`) - new Date('2025-02-22T12:00:00Z')) / 86400000);
	const livre = `0001112${String(nossoNumero).padStart(11, '0')}1234567`.slice(0, 25);
	const semDv = `0779${String(fator).padStart(4, '0')}${String(Math.round(valor * 100)).padStart(10, '0')}${livre}`;
	let soma = 0; let peso = 2;
	for (let i = semDv.length - 1; i >= 0; i--) { soma += Number(semDv[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	const r = 11 - (soma % 11);
	const dv = r === 0 || r === 10 || r === 11 ? 1 : r;
	return `${semDv.slice(0, 4)}${dv}${semDv.slice(4)}`;
}
const linhaDe = (cb) => `${cb.slice(0, 4)}${cb.slice(19, 24)}0${cb.slice(24, 34)}0${cb.slice(34, 44)}0${cb[4]}${cb.slice(5, 19)}`;

function criar({ clientId = CLIENT_ID, clientSecret = CLIENT_SECRET } = {}) {
	const estado = {
		cobrancas: new Map(), chamadas: [], proximoNossoNumero: 10000001, tokens: new Set(), edicoes: new Map(),
		emitirNaHora: true, falharEmissao: '', falhar: { vezes: 0, status: 503 }, webhook: '',
	};
	let servidor = null;

	function json(res, status, corpo) {
		res.writeHead(status, { 'Content-Type': 'application/json' });
		res.end(corpo === undefined ? '' : JSON.stringify(corpo));
	}
	const problema = (res, status, title, violacoes = []) => json(res, status, { title, detail: '', violacoes });

	function emitir(c) {
		if (c.cobranca.situacao !== 'EM_PROCESSAMENTO') return;
		if (estado.falharEmissao) {
			c.cobranca.situacao = 'FALHA_EMISSAO';
			c.cobranca.motivoCancelamento = estado.falharEmissao;
			return;
		}
		const nn = estado.proximoNossoNumero++;
		const cb = codigoBarras(nn, c.cobranca.valorNominal, c.cobranca.dataVencimento);
		c.cobranca.situacao = 'A_RECEBER';
		c.boleto = { nossoNumero: String(nn), codigoBarras: cb, linhaDigitavel: linhaDe(cb) };
		c.pix = c.formas.includes('PIX') ? { txid: crypto.randomBytes(12).toString('hex'), pixCopiaECola: `00020101021226900014br.gov.bcb.pix2568simulado.inter/${nn}5204000053039865802BR6304ABCD` } : {};
	}
	function remontar(c) {
		const cb = codigoBarras(c.boleto.nossoNumero, c.cobranca.valorNominal, c.cobranca.dataVencimento);
		c.boleto.codigoBarras = cb;
		c.boleto.linhaDigitavel = linhaDe(cb);
	}
	const publico = (c) => ({ cobranca: { ...c.cobranca }, boleto: { ...c.boleto }, pix: { ...c.pix } });

	function validar(x) {
		const v = [];
		const p = x.pagador || {};
		if (!x.seuNumero || String(x.seuNumero).length > 15) v.push({ razao: 'seuNumero obrigatório, até 15 caracteres', propriedade: 'seuNumero' });
		if (!(Number(x.valorNominal) >= 2.5)) v.push({ razao: 'valor mínimo de R$ 2,50', propriedade: 'valorNominal', valor: String(x.valorNominal) });
		if (!x.dataVencimento || x.dataVencimento < hoje()) v.push({ razao: 'data de vencimento não pode ser anterior a hoje', propriedade: 'dataVencimento' });
		if (!(Number(x.numDiasAgenda) >= 0 && Number(x.numDiasAgenda) <= 60)) v.push({ razao: 'numDiasAgenda entre 0 e 60', propriedade: 'numDiasAgenda' });
		if (!/^\d{11}$|^\d{14}$/.test(String(p.cpfCnpj || ''))) v.push({ razao: 'cpfCnpj inválido', propriedade: 'pagador.cpfCnpj' });
		if (!/^\d{8}$/.test(String(p.cep || ''))) v.push({ razao: 'cep deve ter 8 dígitos', propriedade: 'pagador.cep' });
		for (const k of ['nome', 'endereco', 'cidade', 'uf']) if (!p[k]) v.push({ razao: `${k} obrigatório`, propriedade: `pagador.${k}` });
		return v;
	}

	async function lerCorpo(req) {
		const partes = [];
		for await (const p of req) partes.push(p);
		return Buffer.concat(partes).toString('utf8');
	}

	async function tratar(req, res) {
		const u = new URL(req.url, 'http://127.0.0.1');
		const caminho = u.pathname.replace(/\/+$/, '') || '/';
		const bruto = await lerCorpo(req);
		let corpo = {};
		if (bruto && /json/.test(req.headers['content-type'] || '')) { try { corpo = JSON.parse(bruto); } catch (e) { return problema(res, 400, 'JSON inválido'); } }
		estado.chamadas.push({ metodo: req.method, caminho, query: Object.fromEntries(u.searchParams), corpo, conta: req.headers['x-conta-corrente'] || '' });

		// ---- controle dos testes
		if (caminho.startsWith('/_simular/')) {
			const acao = caminho.slice(10);
			if (acao === 'estado') return json(res, 200, { cobrancas: [...estado.cobrancas.values()].map(publico), chamadas: estado.chamadas, webhook: estado.webhook });
			if (acao === 'configurar') {
				if (corpo.emitirNaHora !== undefined) estado.emitirNaHora = !!corpo.emitirNaHora;
				if (corpo.falharEmissao !== undefined) estado.falharEmissao = String(corpo.falharEmissao || '');
				return json(res, 200, { ok: true });
			}
			if (acao === 'limpar') { estado.cobrancas.clear(); estado.edicoes.clear(); estado.chamadas.length = 0; estado.webhook = ''; estado.emitirNaHora = true; estado.falharEmissao = ''; estado.falhar = { vezes: 0, status: 503 }; return json(res, 200, { ok: true }); }
			if (acao === 'falhar') { estado.falhar = { vezes: Number(corpo.vezes) || 1, status: Number(corpo.status) || 503 }; return json(res, 200, { ok: true }); }
			if (acao === 'emitir') {
				for (const c of estado.cobrancas.values()) if (!corpo.codigoSolicitacao || c.cobranca.codigoSolicitacao === corpo.codigoSolicitacao) emitir(c);
				return json(res, 200, { ok: true });
			}
			const c = estado.cobrancas.get(String(corpo.codigoSolicitacao || ''));
			if (!c) return problema(res, 404, 'Cobrança não encontrada no simulador');
			if (acao === 'pagar') {
				Object.assign(c.cobranca, { situacao: 'RECEBIDO', valorTotalRecebido: r2(corpo.valor || c.cobranca.valorNominal), dataSituacao: corpo.data || hoje(), origemRecebimento: corpo.origem || 'BOLETO' });
				return json(res, 200, publico(c));
			}
			if (acao === 'expirar') { Object.assign(c.cobranca, { situacao: 'EXPIRADO', dataSituacao: corpo.data || hoje() }); return json(res, 200, publico(c)); }
			return problema(res, 404, 'Ação de simulação desconhecida');
		}

		// ---- token
		if (caminho === '/oauth/v2/token' && req.method === 'POST') {
			const f = Object.fromEntries(new URLSearchParams(bruto));
			if (f.grant_type !== 'client_credentials' || f.client_id !== clientId || f.client_secret !== clientSecret) return json(res, 401, { error: 'invalid_client', error_description: 'Credenciais inválidas' });
			if (!/boleto-cobranca\.read/.test(f.scope || '') || !/boleto-cobranca\.write/.test(f.scope || '')) return json(res, 400, { error: 'invalid_scope' });
			const token = crypto.randomBytes(16).toString('hex');
			estado.tokens.add(token);
			return json(res, 200, { access_token: token, token_type: 'Bearer', expires_in: 3600, scope: f.scope });
		}

		if (!caminho.startsWith('/cobranca/v3/')) return problema(res, 404, `Rota ${req.method} ${caminho} não existe no simulador`);
		const tok = String(req.headers.authorization || '').replace(/^Bearer /, '');
		if (!estado.tokens.has(tok)) return problema(res, 401, 'Token inválido');
		const rota = caminho.slice('/cobranca/v3'.length);

		if (rota === '/cobrancas' && req.method === 'POST') {
			if (estado.falhar.vezes > 0) { estado.falhar.vezes--; return problema(res, estado.falhar.status, 'Serviço indisponível'); }
			const v = validar(corpo);
			if (v.length) return problema(res, 400, 'Requisição inválida', v);
			// Idempotência de 30 min: mesmo seuNumero + valor + vencimento + documento devolve a mesma solicitação
			const igual = [...estado.cobrancas.values()].find((c) => c.cobranca.seuNumero === corpo.seuNumero && c.cobranca.valorNominal === r2(corpo.valorNominal)
				&& c.cobranca.dataVencimento === corpo.dataVencimento && c.cpfCnpj === corpo.pagador.cpfCnpj);
			if (igual) return json(res, 200, { codigoSolicitacao: igual.cobranca.codigoSolicitacao });
			const id = crypto.randomUUID();
			const c = {
				cpfCnpj: corpo.pagador.cpfCnpj, formas: Array.isArray(corpo.formasRecebimento) ? corpo.formasRecebimento : ['BOLETO', 'PIX'],
				cobranca: {
					codigoSolicitacao: id, seuNumero: corpo.seuNumero, situacao: 'EM_PROCESSAMENTO', dataSituacao: hoje(), dataEmissao: hoje(),
					dataVencimento: corpo.dataVencimento, valorNominal: r2(corpo.valorNominal), valorTotalRecebido: 0, tipoCobranca: 'SIMPLES',
					pagador: corpo.pagador, mora: corpo.mora || null, multa: corpo.multa || null, desconto: corpo.desconto || null,
				},
				boleto: {}, pix: {},
			};
			estado.cobrancas.set(id, c);
			if (estado.emitirNaHora) emitir(c);
			return json(res, 200, { codigoSolicitacao: id });
		}
		if (rota === '/cobrancas' && req.method === 'GET') {
			const q = Object.fromEntries(u.searchParams);
			let lista = [...estado.cobrancas.values()];
			if (q.situacao) lista = lista.filter((c) => c.cobranca.situacao === q.situacao);
			const campo = q.filtrarDataPor === 'PAGAMENTO' ? 'dataSituacao' : q.filtrarDataPor === 'EMISSAO' ? 'dataEmissao' : 'dataVencimento';
			if (q.dataInicial) lista = lista.filter((c) => c.cobranca[campo] >= q.dataInicial);
			if (q.dataFinal) lista = lista.filter((c) => c.cobranca[campo] <= q.dataFinal);
			const tam = Math.min(1000, Math.max(1, Number(q['paginacao.itensPorPagina']) || 100));
			const pag = Math.max(0, Number(q['paginacao.paginaAtual']) || 0);
			const cobrancas = lista.slice(pag * tam, pag * tam + tam).map(publico);
			const totalPaginas = Math.max(1, Math.ceil(lista.length / tam));
			return json(res, 200, { totalPaginas, totalElementos: lista.length, ultimaPagina: pag + 1 >= totalPaginas, primeiraPagina: pag === 0, tamanhoPagina: tam, numeroDeElementos: cobrancas.length, cobrancas });
		}
		if (rota === '/cobrancas/sumario' && req.method === 'GET') {
			const grupos = {};
			for (const c of estado.cobrancas.values()) {
				const g = grupos[c.cobranca.situacao] || (grupos[c.cobranca.situacao] = { situacao: c.cobranca.situacao, quantidade: 0, valor: 0 });
				g.quantidade++; g.valor = r2(g.valor + c.cobranca.valorNominal);
			}
			return json(res, 200, Object.values(grupos));
		}
		if (rota === '/cobrancas/webhook') {
			if (req.method === 'PUT') {
				if (!/^https:\/\//.test(String(corpo.webhookUrl || ''))) return problema(res, 400, 'A URL do webhook precisa ser https');
				estado.webhook = corpo.webhookUrl;
				return json(res, 204);
			}
			if (req.method === 'GET') return estado.webhook ? json(res, 200, { webhookUrl: estado.webhook, criacao: hoje(), atualizacao: hoje() }) : problema(res, 404, 'Webhook não encontrado');
			if (req.method === 'DELETE') { estado.webhook = ''; return json(res, 204); }
		}
		const ed = rota.match(/^\/cobrancas\/edicao\/([\w-]+)$/);
		if (ed && req.method === 'GET') {
			const e = estado.edicoes.get(ed[1]);
			return e ? json(res, 200, e) : problema(res, 404, 'Edição não encontrada');
		}
		const m = rota.match(/^\/cobrancas\/([\w-]+)(\/cancelar|\/pdf)?$/);
		if (m) {
			const c = estado.cobrancas.get(m[1]);
			if (!c) return problema(res, 404, 'Cobrança não encontrada');
			if (req.method === 'GET' && !m[2]) return json(res, 200, publico(c));
			if (req.method === 'GET' && m[2] === '/pdf') {
				if (!c.boleto.linhaDigitavel) return problema(res, 400, 'Cobrança ainda não emitida');
				const pdf = Buffer.from(`%PDF-1.4\n% boleto simulado do Inter ${c.boleto.linhaDigitavel}\n%%EOF\n`).toString('base64');
				return json(res, 200, { pdf });
			}
			if (req.method === 'POST' && m[2] === '/cancelar') {
				if (!['A_RECEBER', 'ATRASADO'].includes(c.cobranca.situacao)) return problema(res, 400, `Cobrança ${c.cobranca.situacao.toLowerCase()} não pode ser cancelada`);
				if (!corpo.motivoCancelamento) return problema(res, 400, 'Informe o motivo do cancelamento', [{ razao: 'obrigatório', propriedade: 'motivoCancelamento' }]);
				Object.assign(c.cobranca, { situacao: 'CANCELADO', dataSituacao: hoje(), motivoCancelamento: corpo.motivoCancelamento });
				return json(res, 202);
			}
			if (req.method === 'PATCH' && !m[2]) {
				if (!['A_RECEBER', 'ATRASADO'].includes(c.cobranca.situacao)) return problema(res, 400, 'Só cobrança a receber pode ser editada');
				if (corpo.dataVencimento && corpo.dataVencimento < hoje()) return problema(res, 400, 'Requisição inválida', [{ razao: 'data de vencimento não pode ser anterior a hoje', propriedade: 'dataVencimento' }]);
				if (corpo.valorNominal !== undefined && !(Number(corpo.valorNominal) >= 2.5)) return problema(res, 400, 'Requisição inválida', [{ razao: 'valor mínimo de R$ 2,50', propriedade: 'valorNominal' }]);
				if (corpo.dataVencimento) c.cobranca.dataVencimento = corpo.dataVencimento;
				if (corpo.valorNominal !== undefined) c.cobranca.valorNominal = r2(corpo.valorNominal);
				remontar(c);
				const codigoEdicao = crypto.randomUUID();
				estado.edicoes.set(codigoEdicao, { codigoEdicao, status: 'SUCESSO' });
				return json(res, 200, { codigoEdicao, status: 'PROCESSANDO' });
			}
		}
		return problema(res, 404, `Rota ${req.method} ${caminho} não existe no simulador`);
	}

	return {
		estado,
		ouvir(porta = 3089) {
			return new Promise((ok) => {
				servidor = http.createServer((req, res) => tratar(req, res).catch((e) => problema(res, 500, e.message)));
				servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port));
			});
		},
		fechar() { return new Promise((ok) => (servidor ? servidor.close(() => ok()) : ok())); },
	};
}

module.exports = { criar, CLIENT_ID, CLIENT_SECRET, CONTA };

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3089;
	criar().ouvir(porta).then((p) => console.log(`Inter simulado em http://127.0.0.1:${p}`));
}
