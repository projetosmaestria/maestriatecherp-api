// Simulador da API de cobrança da Cresol (Governar TI) para o ambiente demo e os testes (dados fictícios; nada sai da
// máquina). Nenhum teste do SAX Web chama a Cresol de verdade. Formato: docs/manuais/bancos/cresol/api_cobranca.md.
// Sobe junto com a API demo (subir.sh): a API demo usa COBRANCA_CRESOL_URL/COBRANCA_CRESOL_TOKEN_URL apontando para cá.
// Sozinho: node demo/cresol_simulado.js [porta]   (padrão 3092)
// Nos testes: const sim = require('./demo/cresol_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas:
//   POST /token                         grant_type=password (client_id/client_secret do aplicativo + usuário e senha do cooperado)
//   POST /titulos/                      lista com um título → lista com { id, nossoNumero, linhaDigitavel, codigoBarras, ... }
//   GET  /titulos/:id                   título (404 quando não existe)
//   GET  /titulos?status&dt_vencimento_ini/fim&dt_processamento_ini/fim&page&size   { content, last, number, totalElements }
//   PUT  /titulos/:id                   { dtVencimento } (a Cresol só altera o vencimento)
//   PUT  /titulos/:id/operacao/baixar
// Controle dos testes (fora da API do banco):
//   POST /_simular/pagar   { nossoNumero (11 dígitos), valor?, data?, credito?, tarifa?, vencimento? }  → LIQUIDADO
//                          (título que o simulador não conhece, ex.: registrado pelo desktop: informe valor e vencimento)
//   POST /_simular/vencer  { nossoNumero, data? }  → BAIXADO_DECURSO_DE_PRAZO
//   POST /_simular/falhar  { vezes, status }   próximas N inclusões respondem com o status (ex.: 503) ou tempo esgotado (0)
//   POST /_simular/rejeitar { mensagem, codigo }  próxima inclusão é recusada (400)
//   GET  /_simular/estado   títulos e chamadas recebidas
//   POST /_simular/limpar
// Regras de recusa imitadas: CEP sem 8 dígitos, documento do pagador fora do tamanho, nosso número repetido, vencimento
// anterior a hoje, alteração de outro campo além do vencimento.
const http = require('http');

const APP_ID = 'cresolApi';
const APP_SECRET = 'segredo-demo-cresol';
const USUARIO = 'usuario.demo';
const SENHA = 'senha-demo-cresol';
const p2 = (n) => String(n).padStart(2, '0');
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };

// Código de barras fictício com fator de vencimento (base 22/02/2025 = 1000) e o campo livre da Cresol
function codigoBarras(nossoNumero, valor, vencimento) {
	const fator = 1000 + Math.round((new Date(`${vencimento}T12:00:00Z`) - new Date('2025-02-22T12:00:00Z')) / 86400000);
	const livre = `09${String(nossoNumero).padStart(11, '0')}100312345670`.slice(0, 25);
	const semDv = `1339${String(fator).padStart(4, '0')}${String(Math.round(valor * 100)).padStart(10, '0')}${livre}`;
	let soma = 0; let peso = 2;
	for (let i = semDv.length - 1; i >= 0; i--) { soma += Number(semDv[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	const r = 11 - (soma % 11);
	const dv = r === 0 || r === 10 || r === 11 ? 1 : r;
	return `${semDv.slice(0, 4)}${dv}${semDv.slice(4)}`;
}
const linhaDe = (cb) => `${cb.slice(0, 4)}${cb.slice(19, 24)}0${cb.slice(24, 34)}0${cb.slice(34, 44)}0${cb[4]}${cb.slice(5, 19)}`;

function criar({ appId = APP_ID, appSecret = APP_SECRET, usuario = USUARIO, senha = SENHA } = {}) {
	const estado = { titulos: new Map(), chamadas: [], proximoId: 44500001, falhar: { vezes: 0, status: 503 }, rejeitar: null, tokens: new Set() };
	let servidor = null;

	function json(res, status, corpo) {
		const t = corpo === undefined ? '' : JSON.stringify(corpo);
		res.writeHead(status, { 'Content-Type': 'application/json' });
		res.end(t);
	}
	const erro = (res, status, message, code = 'ERRO_VALIDACAO') => json(res, status, [{ code, message }]);

	const porNossoNumero = (nn) => [...estado.titulos.values()].find((t) => Number(t.nossoNumero) === Number(nn));
	const publico = (t) => ({ ...t });

	function criarTitulo(x) {
		const id = x.id ? String(x.id) : String(estado.proximoId++); // id informado: boleto registrado pelo desktop (_simular/pagar)
		const nn = String(x.nossoNumero || '').padStart(11, '0');
		const cb = codigoBarras(nn, Number(x.valorNominal), x.dtVencimento);
		const t = {
			id, nossoNumero: nn, numeroDocumento: x.numeroDocumento || '', status: 'EM_ABERTO', dtVencimento: x.dtVencimento, dtDocumento: x.dtDocumento || hoje(),
			valorNominal: Number(x.valorNominal), valorDesconto: Number(x.valorDesconto || 0), cdTipoJuros: x.cdTipoJuros || 'ISENTO', valorJuros: Number(x.valorJuros || 0),
			cdTipoMulta: x.cdTipoMulta || 'ISENTO', valorMulta: Number(x.valorMulta || 0), docPagador: x.docPagador || '', pagadorNome: x.pagadorNome || '',
			pagadorEndereco: x.pagadorEndereco || '', pagadorEnderecoNumero: x.pagadorEnderecoNumero || '', pagadorBairro: x.pagadorBairro || '',
			pagadorCep: x.pagadorCep || 0, pagadorCidade: x.pagadorCidade || '', pagadorUf: x.pagadorUf || '',
			codigoBarras: cb, linhaDigitavel: linhaDe(cb), dtProcessamento: hoje(), ocorrencias: [],
		};
		estado.titulos.set(id, t);
		return t;
	}

	function validar(x) {
		const erros = [];
		if (String(x.pagadorCep || '').replace(/\D/g, '').length !== 8) erros.push('CEP do pagador inválido');
		if (![11, 14].includes(String(x.docPagador || '').replace(/\D/g, '').length)) erros.push('Documento do pagador inválido');
		if (!x.dtVencimento || x.dtVencimento < hoje()) erros.push('Data de vencimento inválida');
		if (!(Number(x.valorNominal) > 0)) erros.push('Valor nominal inválido');
		if (x.nossoNumero && porNossoNumero(x.nossoNumero)) erros.push(`Nosso número ${x.nossoNumero} já cadastrado`);
		if (x.cdTipoJuros && !['ISENTO', 'VALOR_FIXO', 'VALOR_PERCENTUAL'].includes(x.cdTipoJuros)) erros.push('Tipo de juros inválido');
		return erros;
	}

	function autorizado(req) {
		const tk = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
		return estado.tokens.has(tk);
	}

	async function corpoDe(req) {
		const partes = [];
		for await (const p of req) partes.push(p);
		const t = Buffer.concat(partes).toString('utf8');
		if (!t) return {};
		if (String(req.headers['content-type'] || '').includes('x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(t));
		try { return JSON.parse(t); } catch (e) { return { _invalido: t }; }
	}

	async function tratar(req, res) {
		const u = new URL(req.url, 'http://x');
		const caminho = u.pathname.replace(/\/+$/, '') || '/';
		const corpo = await corpoDe(req);
		estado.chamadas.push({ metodo: req.method, caminho, query: Object.fromEntries(u.searchParams), corpo });

		// ---------------- controle dos testes
		if (caminho === '/_simular/estado') return json(res, 200, { titulos: [...estado.titulos.values()].map(publico), chamadas: estado.chamadas.slice(-200) });
		if (caminho === '/_simular/limpar') { estado.titulos.clear(); estado.chamadas = []; estado.falhar = { vezes: 0, status: 503 }; estado.rejeitar = null; return json(res, 200, { ok: true }); }
		if (caminho === '/_simular/falhar') { estado.falhar = { vezes: Number(corpo.vezes) || 1, status: Number(corpo.status ?? 503) }; return json(res, 200, estado.falhar); }
		if (caminho === '/_simular/rejeitar') { estado.rejeitar = { message: corpo.mensagem || 'Título recusado', code: corpo.codigo || 'REJEITADO' }; return json(res, 200, estado.rejeitar); }
		if (caminho === '/_simular/pagar') {
			let t = porNossoNumero(corpo.nossoNumero);
			if (!t) t = criarTitulo({ id: corpo.id, nossoNumero: corpo.nossoNumero, valorNominal: Number(corpo.valor), dtVencimento: corpo.vencimento || hoje() });
			const data = corpo.data || hoje();
			const valor = Number(corpo.valor ?? t.valorNominal);
			t.status = 'LIQUIDADO';
			// registro: como na Cresol real, dtProcessamento continua sendo a data de registro do boleto (não a do pagamento)
			t.dtProcessamento = corpo.registro || data;
			t.ocorrencias = [{ tipo: 'C', dtOcorrencia: data, dtCredito: corpo.credito || data, valor }];
			if (Number(corpo.tarifa) > 0) t.ocorrencias.push({ tipo: 'D', dtOcorrencia: data, dtCredito: corpo.credito || data, valor: Number(corpo.tarifa) });
			return json(res, 200, publico(t));
		}
		if (caminho === '/_simular/vencer') {
			const t = porNossoNumero(corpo.nossoNumero);
			if (!t) return erro(res, 404, 'Título não encontrado');
			t.status = 'BAIXADO_DECURSO_DE_PRAZO';
			t.dtProcessamento = corpo.data || hoje();
			return json(res, 200, publico(t));
		}

		// ---------------- token
		if (caminho === '/token' && req.method === 'POST') {
			if (corpo.grant_type !== 'password' || corpo.client_id !== appId || corpo.client_secret !== appSecret) return json(res, 401, { error: 'unauthorized_client', error_description: 'Aplicativo inválido' });
			if (corpo.username !== usuario || corpo.password !== senha) return json(res, 401, { error: 'invalid_grant', error_description: 'Invalid user credentials' });
			const tk = `tk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
			estado.tokens.add(tk);
			return json(res, 200, { access_token: tk, expires_in: 300, token_type: 'bearer', scope: corpo.scope || 'read' });
		}

		if (!autorizado(req)) return json(res, 401, { error: 'invalid_token' });

		// ---------------- títulos
		if (caminho === '/titulos' && req.method === 'POST') {
			if (estado.falhar.vezes > 0) {
				estado.falhar.vezes -= 1;
				if (estado.falhar.status === 0) return; // tempo esgotado: nunca responde
				return erro(res, estado.falhar.status, 'Serviço indisponível', 'INDISPONIVEL');
			}
			if (estado.rejeitar) { const r = estado.rejeitar; estado.rejeitar = null; return erro(res, 400, r.message, r.code); }
			const lista = Array.isArray(corpo) ? corpo : [corpo];
			const erros = lista.flatMap(validar);
			if (erros.length) return json(res, 400, erros.map((message) => ({ code: 'ERRO_VALIDACAO', message })));
			return json(res, 201, lista.map((x) => publico(criarTitulo(x))));
		}
		if (caminho === '/titulos' && req.method === 'GET') {
			const q = Object.fromEntries(u.searchParams);
			let lista = [...estado.titulos.values()];
			if (q.status) lista = lista.filter((t) => t.status === q.status);
			if (q.dt_vencimento_ini) lista = lista.filter((t) => t.dtVencimento >= q.dt_vencimento_ini);
			if (q.dt_vencimento_fim) lista = lista.filter((t) => t.dtVencimento <= q.dt_vencimento_fim);
			if (q.dt_processamento_ini) lista = lista.filter((t) => t.dtProcessamento >= q.dt_processamento_ini);
			if (q.dt_processamento_fim) lista = lista.filter((t) => t.dtProcessamento <= q.dt_processamento_fim);
			const size = Math.max(1, Number(q.size) || 10);
			const page = Math.max(0, Number(q.page) || 0);
			const content = lista.slice(page * size, page * size + size).map(publico);
			return json(res, 200, { content, number: page, size, totalElements: lista.length, last: (page + 1) * size >= lista.length });
		}
		const m = caminho.match(/^\/titulos\/(\d+)(\/operacao\/baixar)?$/);
		if (m) {
			const t = estado.titulos.get(m[1]);
			if (!t) return erro(res, 404, 'Título não encontrado', 'NAO_ENCONTRADO');
			if (req.method === 'GET' && !m[2]) return json(res, 200, publico(t));
			if (req.method === 'PUT' && m[2]) {
				if (t.status !== 'EM_ABERTO') return erro(res, 422, `Título ${t.status.toLowerCase()} não pode ser baixado`);
				t.status = 'BAIXADO_MANUALMENTE';
				t.dtProcessamento = hoje();
				return json(res, 200, publico(t));
			}
			if (req.method === 'PUT') {
				const outros = Object.keys(corpo).filter((k) => k !== 'dtVencimento');
				if (outros.length || !corpo.dtVencimento) return erro(res, 400, 'Só a data de vencimento pode ser alterada');
				if (t.status !== 'EM_ABERTO') return erro(res, 422, 'Título não está em aberto');
				t.dtVencimento = corpo.dtVencimento;
				t.codigoBarras = codigoBarras(t.nossoNumero, t.valorNominal, t.dtVencimento);
				t.linhaDigitavel = linhaDe(t.codigoBarras);
				return json(res, 200, publico(t));
			}
		}
		return erro(res, 404, `Rota ${req.method} ${caminho} não existe no simulador`, 'NAO_ENCONTRADO');
	}

	return {
		estado,
		ouvir(porta = 3092) {
			return new Promise((ok) => {
				servidor = http.createServer((req, res) => tratar(req, res).catch((e) => erro(res, 500, e.message, 'ERRO')));
				servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port));
			});
		},
		fechar() { return new Promise((ok) => (servidor ? servidor.close(() => ok()) : ok())); },
	};
}

module.exports = { criar, APP_ID, APP_SECRET, USUARIO, SENHA };

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3092;
	criar().ouvir(porta).then((p) => console.log(`Cresol simulada em http://127.0.0.1:${p}`));
}
