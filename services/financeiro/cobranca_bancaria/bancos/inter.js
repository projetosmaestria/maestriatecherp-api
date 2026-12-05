const { requisicao } = require('../http');
const { ErroCobranca, texto, digitos, n, cortar, semAcento, data } = require('../comum');

/*
 * Inter (077): perfil do banco + adaptador da API Cobrança (Boleto com Pix) v3 do Banco Inter. Especificação oficial
 * (OpenAPI do portal developers.inter.co, guardada em docs/manuais/bancos/inter/): swagger-cobranca-bolepix.yaml e
 * swagger-token.yaml; resumo em docs/manuais/bancos/inter/api_cobranca.md.
 *
 * Autenticação: OAuth2 client_credentials (POST /oauth/v2/token, form com client_id, client_secret, grant_type e
 * scope) com TLS mútuo (certificado .crt + .key baixado na criação da aplicação no Internet Banking). Token de 60 min,
 * reaproveitado (o token tem limite de 5 chamadas por minuto). Conta corrente no cabeçalho x-conta-corrente (a mesma
 * aplicação pode atender várias contas).
 *
 * Operações (limites de produção): emitir POST /cobrancas (120/min, assíncrona: devolve o codigoSolicitacao e o boleto
 * sai em seguida), recuperar GET /cobrancas/{codigoSolicitacao} (120/min), editar PATCH /cobrancas/{codigoSolicitacao}
 * (10/min; vencimento e valor; o valor pode levar até 30 min para valer) com a situação em GET /cobrancas/edicao/{codigo},
 * cancelar POST /cobrancas/{codigoSolicitacao}/cancelar, PDF GET /cobrancas/{codigoSolicitacao}/pdf, listar
 * GET /cobrancas (filtro por data de pagamento e situação, paginado) e webhook PUT/GET/DELETE /cobrancas/webhook (um por
 * conta, só https).
 *
 * Nosso número: gerado pelo banco (11 dígitos); o id do boleto no banco é o codigoSolicitacao (cobranca_titulo.ID_BANCO).
 * Pix: a cobrança sai com o QR Code da chave Pix cadastrada na conta, salvo quando o Pix no boleto está desligado
 * (formasRecebimento = BOLETO). Multa e mora valem a partir do dia seguinte ao vencimento (a API não tem data de início).
 * Controle de duplicidade do banco: mesmo seuNumero + valor + vencimento + pagador em 30 min não gera outra cobrança.
 *
 * Endereços (sobrepostos por .env para o simulador do demo e dos testes): COBRANCA_INTER_URL (servidor único com
 * /cobranca/v3 e /oauth/v2/token).
 */

const CODIGO = '077';
const NOME = 'Inter';
const URLS = {
	P: { base: 'https://cdpj.partners.bancointer.com.br/cobranca/v3', token: 'https://cdpj.partners.bancointer.com.br/oauth/v2/token' },
	T: { base: 'https://cdpj-sandbox.partners.uatinter.co/cobranca/v3', token: 'https://cdpj-sandbox.partners.uatinter.co/oauth/v2/token' },
};
const ESCOPOS = 'boleto-cobranca.read boleto-cobranca.write';
const ITENS_POR_PAGINA = 1000;
const MAX_PAGINAS = 20;
const ESPERA_EMISSAO_MS = Number(process.env.COBRANCA_INTER_ESPERA_MS) || 1500;
const TENTATIVAS_EMISSAO = 3;
// Situações da cobrança que viram evento na conferência (as demais: A_RECEBER, ATRASADO, EM_PROCESSAMENTO, PROTESTO, FALHA_EMISSAO)
const SITUACOES_MOVIMENTO = ['RECEBIDO', 'MARCADO_RECEBIDO', 'CANCELADO', 'EXPIRADO'];
const MOTIVOS_BAIXA = { MARCADO_RECEBIDO: 'Marcado como recebido no Inter', CANCELADO: 'Cancelado no Inter', EXPIRADO: 'Expirado (prazo de pagamento acabou)' };

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const diasEntre = (de, ate) => Math.round((new Date(`${ate}T12:00:00`) - new Date(`${de}T12:00:00`)) / 86400000);

// ------------------------------------------------------------------------------------------- nosso número

/** O banco gera o nosso número: o texto gravado é o próprio número (11 dígitos). */
function formatarNossoNumero(numero) {
	return String(n(numero)).padStart(11, '0');
}

function lerNossoNumero(textoGravado) {
	const d = digitos(textoGravado);
	return d && d.length <= 12 ? Number(d) : null;
}

const numeroDaApi = (v) => Number(digitos(v)) || null;
const MAX_NOSSO_NUMERO = 99999999999;

// ------------------------------------------------------------------------------------------- cliente da API

const tokens = new Map();

function urls(ambiente) {
	const base = texto(process.env.COBRANCA_INTER_URL).replace(/\/+$/, '');
	if (base) return { base: `${base}/cobranca/v3`, token: `${base}/oauth/v2/token` };
	return URLS[ambiente === 'T' ? 'T' : 'P'];
}

function criarCliente(conf) {
	const ambiente = conf.ambiente === 'T' ? 'T' : 'P';
	const u = urls(ambiente);
	const contaCorrente = digitos(conf.contaCorrente);
	const chaveToken = `${conf.chave || conf.tipo}|${ambiente}|${conf.clientId}`;

	async function token(forcar = false) {
		const guardado = tokens.get(chaveToken);
		if (!forcar && guardado && guardado.validade > Date.now()) return guardado.token;
		if (!conf.clientId || !conf.clientSecret) throw new ErroCobranca(422, 'Informe o client_id e o client_secret da aplicação do Inter no convênio.');
		if (!conf.certPem || !conf.chavePem) throw new ErroCobranca(422, 'Envie o certificado (.crt) e a chave (.key) da aplicação do Inter no convênio.');
		const r = await requisicao({
			url: u.token, metodo: 'POST',
			form: { client_id: conf.clientId, client_secret: conf.clientSecret, grant_type: 'client_credentials', scope: ESCOPOS },
			cert: conf.certPem, key: conf.chavePem,
		});
		const j = r.json || {};
		if (r.status !== 200 || !j.access_token) {
			const motivo = j.error_description || j.error || j.title || j.detail || (r.corpo || '').slice(0, 200);
			throw new ErroCobranca(r.status >= 500 ? 502 : 422, `O Inter recusou a autenticação (HTTP ${r.status}${motivo ? `: ${motivo}` : ''}). Confira o client_id, o client_secret, o certificado e os escopos de cobrança (leitura e escrita) da aplicação no Internet Banking.`,
				{ transitorio: r.status >= 500 || r.status === 429 });
		}
		tokens.set(chaveToken, { token: j.access_token, validade: Date.now() + (Math.max(Number(j.expires_in) || 300, 60) - 60) * 1000 });
		return j.access_token;
	}

	async function chamar(metodo, caminho, { query = null, corpo = null, porSegundo = 2 } = {}) {
		const qs = query ? `?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString()}` : '';
		for (let tentativa = 1; tentativa <= 2; tentativa++) {
			const r = await requisicao({
				url: `${u.base}${caminho}${qs}`, metodo, corpo,
				cabecalhos: { Authorization: `Bearer ${await token(tentativa === 2)}`, ...(contaCorrente ? { 'x-conta-corrente': contaCorrente } : {}) },
				cert: conf.certPem, key: conf.chavePem,
				limite: { chave: `${CODIGO}|${conf.chave || conf.tipo}|${porSegundo}`, porSegundo },
			});
			if (r.status === 401 && tentativa === 1) continue;
			if (r.status >= 200 && r.status < 300) return r;
			throw erroDaResposta(r);
		}
		return null;
	}

	/** Cobrança detalhada → { id, nossoNumero, linhaDigitavel, codigoBarras, pixCopiaCola, situacao, pendente, falha } */
	function normalizar(j) {
		if (!j) return null;
		const cob = j.cobranca || {};
		const bol = j.boleto || {};
		const pix = j.pix || {};
		const situacao = texto(cob.situacao).toUpperCase();
		const nossoNumero = numeroDaApi(bol.nossoNumero);
		return {
			id: texto(cob.codigoSolicitacao), nossoNumero, linhaDigitavel: digitos(bol.linhaDigitavel), codigoBarras: digitos(bol.codigoBarras),
			pixCopiaCola: texto(pix.pixCopiaECola), situacao, vencimento: data(cob.dataVencimento), valor: r2(cob.valorNominal),
			pendente: situacao === 'EM_PROCESSAMENTO' || (!nossoNumero && situacao !== 'FALHA_EMISSAO'),
			falha: situacao === 'FALHA_EMISSAO' ? `O Inter não conseguiu emitir a cobrança${cob.motivoCancelamento ? `: ${texto(cob.motivoCancelamento)}` : ''}. Confira os dados do cliente e registre de novo.` : '',
		};
	}

	async function consultar(nossoNumero, { idBanco = '' } = {}) {
		if (!idBanco) return null;
		try {
			return normalizar((await chamar('GET', `/cobrancas/${encodeURIComponent(idBanco)}`)).json);
		} catch (e) {
			if (e.statusBanco === 404) return null;
			throw e;
		}
	}

	async function listar(query) {
		const lista = [];
		for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
			const r = await chamar('GET', '/cobrancas', { query: { ...query, 'paginacao.itensPorPagina': ITENS_POR_PAGINA, 'paginacao.paginaAtual': pagina } });
			const j = r.json || {};
			const cobrancas = Array.isArray(j.cobrancas) ? j.cobrancas : [];
			lista.push(...cobrancas);
			if (!cobrancas.length || j.ultimaPagina !== false) break;
		}
		return lista;
	}

	return {
		banco: CODIGO,
		token,
		chamar,

		/**
		 * POST /cobrancas e, logo em seguida, a consulta pelo codigoSolicitacao (o boleto sai em poucos segundos). Se o
		 * banco ainda não terminou, devolve { pendente: true, idBanco } e a fila completa depois.
		 */
		async registrar(boleto) {
			const r = await chamar('POST', '/cobrancas', { corpo: montarInclusao({ diasBaixa: conf.diasBaixa, pix: conf.pix !== false }, boleto) });
			const id = texto(r.json && r.json.codigoSolicitacao);
			if (!id) throw new ErroCobranca(502, 'O Inter não devolveu o código da solicitação da cobrança.', { transitorio: true });
			for (let i = 0; i < TENTATIVAS_EMISSAO; i++) {
				await dormir(ESPERA_EMISSAO_MS);
				const x = await consultar(null, { idBanco: id }).catch((e) => (e.transitorio ? null : Promise.reject(e)));
				if (x && x.falha) throw new ErroCobranca(422, x.falha, { transitorio: false });
				if (x && !x.pendente && x.linhaDigitavel) {
					return { idBanco: id, nossoNumero: x.nossoNumero, linhaDigitavel: x.linhaDigitavel, codigoBarras: x.codigoBarras, pixCopiaCola: x.pixCopiaCola,
						avisoPix: conf.pix !== false && !x.pixCopiaCola ? 'a conta não tem chave Pix cadastrada no Inter' : '' };
				}
			}
			return { pendente: true, idBanco: id };
		},

		consultar,

		/** PATCH /cobrancas/{id} (vencimento e valor) e a situação da edição, que o Inter processa em seguida. */
		async alterar(nossoNumero, alteracao, { idBanco = '' } = {}) {
			if (!idBanco) throw new ErroCobranca(422, 'O boleto não tem o código da solicitação do Inter: não dá para alterar pela API.', { transitorio: false });
			const corpo = {};
			if (alteracao.vencimento) corpo.dataVencimento = alteracao.vencimento;
			if (alteracao.valor !== undefined) corpo.valorNominal = r2(alteracao.valor);
			if (!Object.keys(corpo).length) throw new ErroCobranca(422, 'Nada a alterar no boleto.', { transitorio: false });
			const r = await chamar('PATCH', `/cobrancas/${encodeURIComponent(idBanco)}`, { corpo, porSegundo: 0.15 });
			let j = r.json || {};
			for (let i = 0; i < TENTATIVAS_EMISSAO && texto(j.status).toUpperCase() === 'PROCESSANDO' && j.codigoEdicao; i++) {
				await dormir(ESPERA_EMISSAO_MS * 2);
				const s = await chamar('GET', `/cobrancas/edicao/${encodeURIComponent(j.codigoEdicao)}`, { porSegundo: 0.15 }).catch(() => null);
				if (s && s.json) j = { ...j, status: s.json.status };
			}
			if (texto(j.status).toUpperCase() === 'FALHA') throw new ErroCobranca(422, `O Inter recusou a alteração${j.mensagem ? `: ${texto(j.mensagem)}` : ''}.`, { transitorio: false });
		},

		/** POST /cobrancas/{id}/cancelar */
		async baixar(nossoNumero, { idBanco = '' } = {}) {
			if (!idBanco) throw new ErroCobranca(422, 'O boleto não tem o código da solicitação do Inter: não dá para cancelar pela API.', { transitorio: false });
			await chamar('POST', `/cobrancas/${encodeURIComponent(idBanco)}/cancelar`, { corpo: { motivoCancelamento: 'Baixa solicitada pela empresa' } });
		},

		/** GET /cobrancas/{id}/pdf → { pdf (base64) } */
		async segundaVia(nossoNumero, { idBanco = '' } = {}) {
			if (!idBanco) throw new ErroCobranca(422, 'O boleto não tem o código da solicitação do Inter.');
			const r = await chamar('GET', `/cobrancas/${encodeURIComponent(idBanco)}/pdf`);
			return { pdf: texto(r.json && r.json.pdf) };
		},

		/** Cobranças recebidas, marcadas como recebidas, canceladas e expiradas com data no período (conferência). */
		async listarMovimentos(dataInicial, dataFinal) {
			const registros = [];
			for (const situacao of SITUACOES_MOVIMENTO) {
				const lista = await listar({ dataInicial, dataFinal, filtrarDataPor: 'PAGAMENTO', situacao });
				registros.push(...lista);
			}
			return registros;
		},

		// Webhook: o Inter tem um por conta (PUT /cobrancas/webhook); a interface é a mesma dos outros bancos
		async cadastrarWebhook(url) { await chamar('PUT', '/cobrancas/webhook', { corpo: { webhookUrl: url }, porSegundo: 0.08 }); return 'inter'; },
		async alterarWebhook(id, url) { await chamar('PUT', '/cobrancas/webhook', { corpo: { webhookUrl: url }, porSegundo: 0.08 }); },
		async reativarWebhook() {},
		async consultarWebhooks() {
			try {
				const r = await chamar('GET', '/cobrancas/webhook', { porSegundo: 0.08 });
				const url = texto(r.json && r.json.webhookUrl);
				return url ? [{ idWebhook: 'inter', url, descricaoSituacao: 'Cadastrado', codigoSituacao: 1 }] : [];
			} catch (e) {
				if (e.statusBanco === 404) return [];
				throw e;
			}
		},

		/** Teste de conexão: token, uma consulta e o webhook. */
		async testar() {
			const etapas = [];
			await token(true);
			etapas.push({ nome: 'Autenticação', ok: true, mensagem: 'Token obtido com o client_id, o client_secret e o certificado.' });
			try {
				const hoje = data(new Date());
				const r = await chamar('GET', '/cobrancas/sumario', { query: { dataInicial: hoje.slice(0, 8) + '01', dataFinal: hoje } });
				const itens = Array.isArray(r.json) ? r.json : [];
				const qtd = itens.reduce((s, x) => s + n(x.quantidade), 0);
				etapas.push({ nome: 'Consulta de cobranças', ok: true, mensagem: `O Inter respondeu${contaCorrente ? ` para a conta ${contaCorrente}` : ''} (${qtd} cobrança(s) com vencimento neste mês).` });
			} catch (e) {
				etapas.push({ nome: 'Consulta de cobranças', ok: false, mensagem: e.message });
			}
			return etapas;
		},
	};
}

/** Erro do Inter (formato "Problema"): { title, detail, violacoes: [{ razao, propriedade, valor }] }. */
function erroDaResposta(r) {
	const j = r.json || {};
	const lista = [];
	const titulo = texto(j.title || j.message || j.error_description || j.error);
	if (titulo) lista.push(titulo);
	if (texto(j.detail) && texto(j.detail) !== titulo) lista.push(texto(j.detail));
	for (const v of Array.isArray(j.violacoes) ? j.violacoes : []) {
		const m = texto(v.razao);
		if (m) lista.push(`${m}${v.propriedade ? ` (${texto(v.propriedade)}${v.valor ? `: ${texto(v.valor)}` : ''})` : ''}`);
	}
	const msg = lista.length ? lista.join(' ') : `HTTP ${r.status}${r.corpo ? `: ${String(r.corpo).slice(0, 200)}` : ''}`;
	const transitorio = r.status === 429 || r.status >= 500;
	return new ErroCobranca(transitorio ? 502 : 422, `Inter: ${msg}`, { transitorio, statusBanco: r.status, mensagensBanco: lista });
}

/**
 * Boleto normalizado (montagem.js) → corpo do POST /cobrancas. numDiasAgenda (0 a 60) = dias depois do vencimento até o
 * cancelamento automático: o prazo de baixa do tipo de recebimento, ou 60 quando o tipo não tem prazo.
 */
function montarInclusao({ diasBaixa = 0, pix = true } = {}, bol) {
	const p = bol.pagador || {};
	const doc = digitos(p.documento).slice(0, 14);
	const tel = digitos(p.telefone);
	const corpo = {
		seuNumero: cortar(bol.seuNumero, 15),
		valorNominal: r2(bol.valor),
		dataVencimento: bol.vencimento,
		numDiasAgenda: Math.min(60, Math.max(0, n(diasBaixa) > 0 ? n(diasBaixa) : 60)),
		pagador: {
			cpfCnpj: doc,
			tipoPessoa: doc.length === 11 ? 'FISICA' : 'JURIDICA',
			nome: cortar(semAcento(p.nome), 100),
			endereco: cortar(semAcento(p.logradouro || p.endereco), 100),
			numero: cortar(semAcento(p.numero), 10),
			bairro: cortar(semAcento(p.bairro), 60),
			cidade: cortar(semAcento(p.cidade), 60),
			uf: cortar(p.uf, 2).toUpperCase(),
			cep: digitos(p.cep).slice(0, 8),
			...(texto(p.email) ? { email: cortar(texto(p.email).split(/[;,\s]+/)[0], 50) } : {}),
			...(tel.length >= 10 ? { ddd: tel.slice(0, 2), telefone: tel.slice(2, 11) } : {}),
		},
	};
	if (!corpo.pagador.numero) delete corpo.pagador.numero;
	if (bol.desconto && bol.desconto.valor > 0) {
		// Dias antes do vencimento em que o desconto ainda vale (desconto até depois do vencimento não existe no Inter: 0)
		corpo.desconto = { codigo: 'VALORFIXODATAINFORMADA', valor: r2(bol.desconto.valor), quantidadeDias: Math.max(0, bol.desconto.data ? diasEntre(bol.desconto.data, bol.vencimento) : 0) };
	}
	if (bol.multa && bol.multa.percentual > 0) corpo.multa = { codigo: 'PERCENTUAL', taxa: r2(bol.multa.percentual) };
	if (bol.juros && bol.juros.valorDia >= 0.01) corpo.mora = { codigo: 'VALORDIA', valor: r2(bol.juros.valorDia) };
	const mensagens = (bol.mensagens || []).map((m) => cortar(semAcento(m), 78)).filter(Boolean).slice(0, 5);
	if (mensagens.length) corpo.mensagem = Object.fromEntries(mensagens.map((m, i) => [`linha${i + 1}`, m]));
	if (!pix) corpo.formasRecebimento = ['BOLETO'];
	return corpo;
}

/**
 * Cobrança da listagem → evento normalizado (null quando não interessa). Recebido: valor recebido e data da situação,
 * juros/desconto pela diferença; o Inter não informa tarifa por cobrança. Marcado como recebido, cancelado e expirado:
 * baixa.
 */
function traduzirMovimento(reg) {
	const cob = (reg && reg.cobranca) || {};
	const bol = (reg && reg.boleto) || {};
	const situacao = texto(cob.situacao).toUpperCase();
	const nossoNumero = numeroDaApi(bol.nossoNumero);
	if (!nossoNumero) return null;
	const id = texto(cob.codigoSolicitacao);
	const valorTitulo = r2(cob.valorNominal);
	const dataOcorrencia = data(cob.dataSituacao) || data(new Date());
	if (situacao === 'RECEBIDO') {
		const valorPago = r2(cob.valorTotalRecebido);
		if (!(valorPago > 0)) return null;
		const dif = r2(valorPago - valorTitulo);
		return {
			tipo: 'LIQUIDACAO', chave: `LIQ:${id || nossoNumero}:${valorPago.toFixed(2)}`, nossoNumero, seuNumero: texto(cob.seuNumero),
			dataOcorrencia, dataCredito: dataOcorrencia, valorTitulo, valorPago, juros: dif > 0 ? dif : 0, desconto: dif < 0 ? -dif : 0, abatimento: 0, tarifa: 0,
			canal: texto(cob.origemRecebimento).toUpperCase() === 'PIX' ? 'Pix' : 'Inter',
		};
	}
	if (MOTIVOS_BAIXA[situacao]) {
		return { tipo: 'BAIXA', chave: `BX:${id || nossoNumero}:${situacao}`, nossoNumero, seuNumero: texto(cob.seuNumero), dataOcorrencia, dataCredito: dataOcorrencia,
			valorTitulo, valorPago: 0, juros: 0, desconto: 0, abatimento: 0, tarifa: 0, canal: MOTIVOS_BAIXA[situacao] };
	}
	return null;
}

/** Callback do webhook (lista de cobranças): o nosso número para marcar "pagamento avisado". */
function lerWebhook(corpo) {
	const lista = Array.isArray(corpo) ? corpo : (corpo ? [corpo] : []);
	const recebido = lista.find((x) => ['RECEBIDO', 'MARCADO_RECEBIDO'].includes(texto(x && x.situacao).toUpperCase())) || lista[0] || {};
	return { nossoNumero: numeroDaApi(recebido.nossoNumero), situacao: texto(recebido.situacao), codigoSolicitacao: texto(recebido.codigoSolicitacao) };
}

module.exports = {
	codigo: CODIGO, nome: NOME,
	capacidades: { api: true, webhook: true, pix: true, chavePix: false, pdf: true, cnab240: false, credenciais: 'cliente_secreto', alterarValor: true, nossoNumeroBanco: true, numeroCliente: false },
	// Credenciais que o desktop guarda no tipo de recebimento (copiadas ao ligar a cobrança pelo SAX Web)
	credenciaisDesktop: { clientId: 'CLIENT_ID_INTER', clientSecret: 'CLIENT_SECRET_INTER', crt: 'CERTIFICADO_CRT_INTER', key: 'CERTIFICADO_KEY_INTER' },
	MAX_NOSSO_NUMERO, formatarNossoNumero, lerNossoNumero, numeroDaApi,
	criarCliente, montarInclusao, traduzirMovimento, lerWebhook, erroDaResposta, SITUACOES_MOVIMENTO, URLS, ESCOPOS,
};
