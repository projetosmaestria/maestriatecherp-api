const b = require('./banco');
const parametrosCliente = require('../../../utils/parametros_cliente');

/*
 * Distância pela rota do Google Maps na previsão de viagem do orçamento (chamado 51693; decisões de 19/12/2026):
 *   - chave de cada cliente: parâmetro da empresa "Chave da API do Google Maps" (empresa_parametros.google_maps_chave,
 *     script_previsao_viagem_google_maps.sql); sem chave o botão não aparece e vale o km do cadastro da cidade;
 *   - origem: o endereço da empresa (filial) do orçamento; destino: o endereço de entrega gravado no orçamento
 *     (cad_orca.*_CLI, do mesmo cliente), senão o de entrega do cliente (cad_clie.*_E), senão o principal;
 *   - o botão "Calcular pela rota" da tela consulta e preenche o km (só ida, de carro), que continua editável.
 * Google Routes API (computeRoutes), pedida pela API (a chave nunca vai para o navegador). A mesma rota fica guardada
 * por 12 horas, para cliques repetidos não serem cobrados de novo.
 */

const URL_ROUTES = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const VALIDADE_MS = 12 * 60 * 60 * 1000;
const MAX_CACHE = 500;
const cache = new Map();

class ErroRota extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

const texto = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const cepValido = (v) => {
	const d = String(v ?? '').replace(/\D/g, '');
	return d.length === 8 && !/^0+$/.test(d) ? `${d.slice(0, 5)}-${d.slice(5)}` : '';
};

/** "Rua X, 120 - Bairro, Cidade - UF, 80010-000, Brasil" (só as partes preenchidas). Vazio sem cidade e sem CEP. */
function montarEndereco({ endereco, numero, bairro, cidade, uf, cep }) {
	const rua = [texto(endereco), texto(numero) && !/^(s\/?n|0+)$/i.test(texto(numero)) ? texto(numero) : ''].filter(Boolean).join(', ');
	const local = [texto(cidade), texto(uf).toUpperCase()].filter(Boolean).join(' - ');
	const cepOk = cepValido(cep);
	if (!local && !cepOk) return '';
	return [[rua, texto(bairro)].filter(Boolean).join(' - '), local, cepOk, 'Brasil'].filter(Boolean).join(', ');
}

/** Chave da API do Google Maps da empresa, ou '' (coluna ainda não criada = sem chave). */
async function chave(filial, t = null) {
	if (!(Number(filial) > 0)) return '';
	if (!(await parametrosCliente.colunasExistentes('empresa_parametros', ['google_maps_chave'])).length) return '';
	const [l] = await b.consultar(`SELECT google_maps_chave AS k FROM ${b.PRI()}.empresa_parametros WHERE empresa_id = :filial`, { filial: Number(filial) }, t).catch(() => []);
	return l ? texto(l.k) : '';
}

/** A rota pode ser calculada nesta empresa? (tem a chave) */
async function disponivel(filial, t = null) {
	return !!(await chave(filial, t));
}

/** Endereço da empresa (origem). */
async function origemDaEmpresa(filial, t = null) {
	const [e] = await b.consultar(`SELECT TRIM(NOME_FANTASIA) AS nome, ENDERECO AS endereco, NUMERO AS numero, BAIRRO AS bairro, CIDADE AS cidade, ESTADO AS uf, CEP AS cep
		FROM ${b.PRI()}.empresas WHERE FILIAL = :filial`, { filial: Number(filial) }, t);
	if (!e) return null;
	return { nome: e.nome || '', texto: montarEndereco(e) };
}

/**
 * Endereço de entrega (destino): { texto, fonte: orcamento|entrega|principal, nome } ou null. O do orçamento só vale se
 * for do mesmo cliente (a tela pode ter trocado o cliente sem gravar).
 */
async function destino({ orcamento = 0, cliente = 0 }, t = null) {
	if (Number(orcamento) > 0) {
		const [o] = await b.consultar(`SELECT CLIENTE AS cliente, ENDERECO_CLI AS endereco, NUMERO_CLI AS numero, BAIRRO_CLI AS bairro, CIDADE_CLI AS cidade, ESTADO_CLI AS uf, CEP_CLI AS cep
			FROM ${b.PRI()}.cad_orca WHERE CODIGO = :orc`, { orc: Number(orcamento) }, t).catch(() => []);
		if (o && (!(Number(cliente) > 0) || Number(o.cliente) === Number(cliente))) {
			const txt = montarEndereco(o);
			if (txt) return { texto: txt, fonte: 'orcamento' };
			if (!(Number(cliente) > 0)) cliente = Number(o.cliente) || 0;
		}
	}
	if (!(Number(cliente) > 0)) return null;
	const [c] = await b.consultar(`SELECT ENDERECO AS endereco, NUMERO AS numero, BAIRRO AS bairro, CIDADE AS cidade, ESTADO AS uf, CEP AS cep,
			ENDERECO_E AS endereco_e, NUMERO_E AS numero_e, BAIRRO_E AS bairro_e, CIDADE_E AS cidade_e, ESTADO_E AS uf_e, CEP_E AS cep_e
		FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente: Number(cliente) }, t);
	if (!c) return null;
	const entrega = montarEndereco({ endereco: c.endereco_e, numero: c.numero_e, bairro: c.bairro_e, cidade: c.cidade_e, uf: c.uf_e, cep: c.cep_e });
	if (entrega) return { texto: entrega, fonte: 'entrega' };
	const principal = montarEndereco(c);
	return principal ? { texto: principal, fonte: 'principal' } : null;
}

/** Link para abrir a mesma rota no Google Maps (a tela mostra ao lado do km). */
const linkMaps = (de, para) => `https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${encodeURIComponent(de)}&destination=${encodeURIComponent(para)}`;

/** Mensagem do erro do Google em português (o texto original vai para o log do servidor). */
function mensagemGoogle(status, corpo) {
	const st = corpo && corpo.error && corpo.error.status;
	// Chave inválida vem como 400 INVALID_ARGUMENT ("API key not valid"), com o motivo API_KEY_INVALID nos detalhes
	const chaveInvalida = /api.?key/i.test(String((corpo && corpo.error && corpo.error.message) || '')) || JSON.stringify((corpo && corpo.error && corpo.error.details) || []).includes('API_KEY_INVALID');
	if (chaveInvalida || status === 403 || st === 'PERMISSION_DENIED') return 'O Google recusou a chave da API do Google Maps desta empresa. Confira a chave em Empresas > Parâmetros da empresa e se a "Routes API" está ativada no Google Cloud.';
	if (status === 429 || st === 'RESOURCE_EXHAUSTED') return 'O limite de consultas da chave do Google Maps desta empresa foi atingido. Tente mais tarde ou confira a cota no Google Cloud.';
	if (status === 400 || st === 'INVALID_ARGUMENT') return 'O Google não entendeu o endereço da empresa ou o de entrega. Confira os endereços (cidade, UF e CEP).';
	return 'O Google Maps não respondeu agora. Tente de novo ou informe o km à mão.';
}

/** Distância de carro (metros) e duração (segundos) no Google Routes. Lança ErroRota. */
async function consultarGoogle(apiKey, de, para, fetcher = fetch) {
	const id = `${apiKey.slice(-6)}|${de}|${para}`;
	const guardada = cache.get(id);
	if (guardada && Date.now() - guardada.em < VALIDADE_MS) return guardada.r;
	let resp;
	try {
		resp = await fetcher(URL_ROUTES, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration' },
			body: JSON.stringify({ origin: { address: de }, destination: { address: para }, travelMode: 'DRIVE', languageCode: 'pt-BR', regionCode: 'BR', units: 'METRIC' }),
			signal: AbortSignal.timeout(15000),
		});
	} catch (e) {
		console.error('Previsão de viagem: Google Maps sem resposta:', e.message);
		throw new ErroRota(502, mensagemGoogle(0, null));
	}
	const corpo = await resp.json().catch(() => null);
	if (!resp.ok) {
		console.error('Previsão de viagem: Google Maps respondeu', resp.status, corpo && corpo.error ? corpo.error.message : '');
		throw new ErroRota(502, mensagemGoogle(resp.status, corpo));
	}
	const rota = corpo && Array.isArray(corpo.routes) ? corpo.routes[0] : null;
	if (!rota || !(Number(rota.distanceMeters) > 0)) throw new ErroRota(422, 'O Google Maps não encontrou uma rota de carro entre o endereço da empresa e o de entrega. Confira os endereços ou informe o km à mão.');
	const r = { metros: Number(rota.distanceMeters), segundos: parseInt(String(rota.duration || '0'), 10) || 0 };
	if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
	cache.set(id, { em: Date.now(), r });
	return r;
}

/**
 * Rota da empresa até a entrega: { km (ida, uma casa), duracao_min, origem { nome, texto }, destino { texto, fonte }, link }.
 * Lança ErroRota 422 (sem chave, sem endereço, sem rota) ou 502 (Google).
 */
async function calcular({ filial, orcamento = 0, cliente = 0 }, { fetcher } = {}) {
	const apiKey = await chave(filial);
	if (!apiKey) throw new ErroRota(422, 'Esta empresa não tem a chave da API do Google Maps (Empresas > Parâmetros da empresa > Faturamentos). Use a distância do cadastro da cidade ou informe o km.');
	const de = await origemDaEmpresa(filial);
	if (!de || !de.texto) throw new ErroRota(422, 'O cadastro da empresa está sem endereço (cidade, UF ou CEP). Complete em Empresas para calcular pela rota.');
	const para = await destino({ orcamento, cliente });
	if (!para) throw new ErroRota(422, 'Escolha o cliente: o endereço de entrega (do orçamento ou do cliente) está sem cidade, UF e CEP.');
	const g = await consultarGoogle(apiKey, de.texto, para.texto, fetcher);
	return {
		km: Math.round(g.metros / 100) / 10,
		duracao_min: Math.round(g.segundos / 60),
		origem: de, destino: para,
		link: linkMaps(de.texto, para.texto),
	};
}

module.exports = { calcular, disponivel, chave, destino, origemDaEmpresa, montarEndereco, consultarGoogle, mensagemGoogle, ErroRota, _cache: cache };
