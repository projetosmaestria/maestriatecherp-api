const { requisicao } = require('../http');
const { ErroCobranca, texto, digitos, n, cortar, semAcento, data } = require('../comum');

/*
 * Cresol (133): perfil do banco + adaptador da API de cobrança da Cresol, operada pela Governar TI
 * (docs/manuais/bancos/cresol/api_cobranca.md). Levantado do SAX desktop (u_dm_boleto.pas, ImprimeDuplicatas.pas) e do
 * ACBr público (ACBrBoletoW_Cresol.pas / ACBrBoletoRet_Cresol.pas); a documentação oficial é pedida à Cresol.
 *
 * Autenticação: OAuth2 "password" no servidor da Governar TI, com o usuário e a senha do cooperado (um par por tipo de
 * recebimento, como no desktop) e a identificação do aplicativo (client_id/client_secret iguais para todos os
 * integradores, publicados no ACBr: COBRANCA_CRESOL_APP_ID e COBRANCA_CRESOL_APP_SECRET no .env). Sem certificado.
 *
 * Operações: POST /titulos/ (lista com um título; o banco devolve o id), PUT /titulos/{id} (só o vencimento),
 * PUT /titulos/{id}/operacao/baixar, GET /titulos/{id} e GET /titulos?status&dt_*&page&size (paginado). Sem Pix e
 * sem aviso de pagamento: os pagamentos vêm da consulta de cada boleto em aberto pelo id (conferência de hora em hora;
 * o filtro dt_processamento da listagem é a data de registro, não a do pagamento — ver conferencia.js).
 *
 * Endereços (sobrepostos por .env para o simulador do demo e dos testes):
 *   COBRANCA_CRESOL_URL, COBRANCA_CRESOL_TOKEN_URL
 *
 * Nosso número: carteira (09) + 11 dígitos + DV módulo 11 com pesos 2 a 7 da direita para a esquerda sobre carteira +
 * número; resto 0 dá "0" e resto 1 dá "P" (conferido com os 3.502 boletos da estefani, ex.: 0900000000738-5). O texto
 * completo vai para ct_receb.NUM_BLOQUETO como o desktop grava; para o banco vão os 11 dígitos.
 */

const CODIGO = '133';
const NOME = 'Cresol';
const CARTEIRA = '09';
const PRODUCAO = 'https://cresolapi.governarti.com.br';
const HOMOLOGACAO = 'https://api-dev.governarti.com.br';
const TOKEN_PRODUCAO = 'https://cresolauth.governarti.com.br/auth/realms/cresol/protocol/openid-connect/token';
const TOKEN_HOMOLOGACAO = 'https://auth-dev.governarti.com.br/auth/realms/cresol/protocol/openid-connect/token';
const TAMANHO_PAGINA = 100;
const MAX_PAGINAS = 50;
// Situações da consulta que viram evento (as demais: EM_ABERTO, EM_PROCESSAMENTO, LIQUIDACAO_EM_PROCESSAMENTO, REJEITADO)
const SITUACOES_MOVIMENTO = ['LIQUIDADO', 'BAIXADO_MANUALMENTE', 'BAIXADO_DECURSO_DE_PRAZO', 'BAIXADO_PROTESTADO'];

// ------------------------------------------------------------------------------------------- nosso número

function dv(numero, carteira = CARTEIRA) {
	const s = `${String(carteira).padStart(2, '0')}${String(numero).padStart(11, '0')}`;
	let soma = 0;
	let peso = 2;
	for (let i = s.length - 1; i >= 0; i--) {
		soma += Number(s[i]) * peso;
		peso = peso === 7 ? 2 : peso + 1;
	}
	const resto = soma % 11;
	if (resto === 0) return '0';
	if (resto === 1) return 'P';
	return String(11 - resto);
}

/** Texto gravado em ct_receb.NUM_BLOQUETO (ex.: 0900000000738-5). */
function formatarNossoNumero(numero) {
	return `${CARTEIRA}${String(numero).padStart(11, '0')}-${dv(numero)}`;
}

/** Número (11 dígitos, sem carteira e DV) de um NUM_BLOQUETO do desktop ou do SAX Web; null se não reconhece. */
function lerNossoNumero(textoGravado) {
	const t = texto(textoGravado).toUpperCase();
	const m = t.match(/^\d{2}(\d{11})-?[0-9P]$/) || t.match(/^(\d{11})$/);
	return m ? Number(m[1]) : null;
}

/** Nosso número como a API devolve (com ou sem carteira/DV) → número de 11 dígitos. */
function numeroDaApi(v) {
	const t = texto(v).toUpperCase().replace(/[^0-9P]/g, '');
	if (!t) return null;
	if (/^\d{2}\d{11}[0-9P]$/.test(t)) return Number(t.slice(2, 13));
	if (/^\d{13}$/.test(t) && t.startsWith(CARTEIRA)) return Number(t.slice(2));
	if (/^\d{11}[0-9P]$/.test(t) && t.length === 12) return Number(t.slice(0, 11));
	return Number(digitos(t)) || null;
}

const MAX_NOSSO_NUMERO = 99999999999;

// ------------------------------------------------------------------------------------------- cliente da API

const tokens = new Map();
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

function criarCliente(conf) {
	const ambiente = conf.ambiente === 'T' ? 'T' : 'P';
	const base = (process.env.COBRANCA_CRESOL_URL || (ambiente === 'T' ? HOMOLOGACAO : PRODUCAO)).replace(/\/+$/, '');
	const urlToken = process.env.COBRANCA_CRESOL_TOKEN_URL || (ambiente === 'T' ? TOKEN_HOMOLOGACAO : TOKEN_PRODUCAO);
	const chaveToken = `${conf.chave || conf.tipo}|${ambiente}|${conf.usuario}`;

	async function token(forcar = false) {
		const guardado = tokens.get(chaveToken);
		if (!forcar && guardado && guardado.validade > Date.now()) return guardado.token;
		if (!conf.usuario || !conf.senha) throw new ErroCobranca(422, 'Informe o usuário e a senha da API da Cresol no convênio.');
		const appId = process.env.COBRANCA_CRESOL_APP_ID || 'cresolApi';
		const appSecret = process.env.COBRANCA_CRESOL_APP_SECRET || '';
		if (!appSecret) throw new ErroCobranca(503, 'A identificação do aplicativo da Cresol não está configurada no servidor da API (COBRANCA_CRESOL_APP_SECRET). Fale com o suporte da MaestriaTech.');
		const r = await requisicao({
			url: urlToken, metodo: 'POST',
			form: { client_id: appId, client_secret: appSecret, scope: 'read', username: conf.usuario, password: conf.senha, grant_type: 'password' },
		});
		const j = r.json || {};
		if (r.status !== 200 || !j.access_token) {
			const motivo = j.error_description || j.error || (r.corpo || '').slice(0, 200);
			throw new ErroCobranca(r.status >= 500 ? 502 : 422, `A Cresol recusou a autenticação (HTTP ${r.status}${motivo ? `: ${motivo}` : ''}). Confira o usuário e a senha da API no convênio.`,
				{ transitorio: r.status >= 500 || r.status === 429 });
		}
		tokens.set(chaveToken, { token: j.access_token, validade: Date.now() + (Math.max(Number(j.expires_in) || 300, 60) - 30) * 1000 });
		return j.access_token;
	}

	async function chamar(metodo, caminho, { query = null, corpo = null } = {}) {
		const qs = query ? `?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString()}` : '';
		for (let tentativa = 1; tentativa <= 2; tentativa++) {
			const r = await requisicao({
				url: `${base}${caminho}${qs}`, metodo, corpo,
				cabecalhos: { Authorization: `Bearer ${await token(tentativa === 2)}` },
				limite: { chave: `${CODIGO}|${conf.chave || conf.tipo}`, porSegundo: 5 },
			});
			if (r.status === 401 && tentativa === 1) continue;
			if (r.status >= 200 && r.status < 300) return r;
			throw erroDaResposta(r);
		}
		return null;
	}

	/** Título da API → { id, nossoNumero, linhaDigitavel, codigoBarras, situacao, vencimento, valor } */
	const normalizar = (x) => (x ? {
		...x, id: texto(x.id), nossoNumero: numeroDaApi(x.nossoNumero), linhaDigitavel: digitos(x.linhaDigitavel), codigoBarras: digitos(x.codigoBarras),
		situacao: texto(x.status).toUpperCase(), vencimento: data(x.dtVencimento), valor: r2(x.valorNominal),
	} : null);

	async function listar(query) {
		const lista = [];
		for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
			const r = await chamar('GET', '/titulos', { query: { ...query, page: pagina, size: TAMANHO_PAGINA } });
			const j = r.json || {};
			const conteudo = Array.isArray(j) ? j : (Array.isArray(j.content) ? j.content : []);
			lista.push(...conteudo);
			if (Array.isArray(j) || j.last !== false || !conteudo.length) break;
		}
		return lista;
	}

	return {
		banco: CODIGO,
		token,
		chamar,

		/** POST /titulos/ (lista com um título): devolve o id da Cresol, a linha digitável e o código de barras. */
		async registrar(boleto) {
			const r = await chamar('POST', '/titulos/', { corpo: [montarInclusao(boleto)] });
			const lista = Array.isArray(r.json) ? r.json : [r.json || {}];
			const x = normalizar(lista[0] || {});
			if (!x.id) throw new ErroCobranca(502, 'A Cresol não devolveu a identificação do boleto registrado.', { transitorio: true });
			return { idBanco: x.id, nossoNumero: x.nossoNumero || boleto.nossoNumero || null, linhaDigitavel: x.linhaDigitavel, codigoBarras: x.codigoBarras, resposta: lista[0] };
		},

		/**
		 * Boleto no banco: pelo id (GET /titulos/{id}) ou, sem ele (registro interrompido antes de gravar o id), procurando
		 * o nosso número entre os títulos do vencimento. null quando não acha.
		 */
		async consultar(nossoNumero, { idBanco = '', vencimento = '' } = {}) {
			if (idBanco) {
				try {
					return normalizar((await chamar('GET', `/titulos/${encodeURIComponent(idBanco)}`)).json);
				} catch (e) {
					if (e.statusBanco === 404) return null;
					throw e;
				}
			}
			if (!vencimento) return null;
			const lista = await listar({ dt_vencimento_ini: vencimento, dt_vencimento_fim: vencimento });
			return normalizar(lista.find((x) => numeroDaApi(x.nossoNumero) === n(nossoNumero)) || null);
		},

		/** PUT /titulos/{id}: a API da Cresol só altera o vencimento. */
		async alterar(nossoNumero, alteracao, { idBanco = '' } = {}) {
			const outros = Object.keys(alteracao || {}).filter((k) => k !== 'vencimento');
			if (outros.length) throw new ErroCobranca(422, `A API da Cresol só altera o vencimento do boleto (pedido: ${outros.join(', ')}).`, { transitorio: false });
			if (!alteracao.vencimento) throw new ErroCobranca(422, 'Nada a alterar no boleto.', { transitorio: false });
			if (!idBanco) throw new ErroCobranca(422, 'O boleto não tem a identificação da Cresol: não dá para alterar pela API.', { transitorio: false });
			await chamar('PUT', `/titulos/${encodeURIComponent(idBanco)}`, { corpo: { dtVencimento: alteracao.vencimento } });
		},

		/** PUT /titulos/{id}/operacao/baixar */
		async baixar(nossoNumero, { idBanco = '' } = {}) {
			if (!idBanco) throw new ErroCobranca(422, 'O boleto não tem a identificação da Cresol: não dá para baixar pela API.', { transitorio: false });
			await chamar('PUT', `/titulos/${encodeURIComponent(idBanco)}/operacao/baixar`);
		},

		/** Títulos liquidados e baixados com processamento no período (para a conferência). */
		async listarMovimentos(dataInicial, dataFinal) {
			const registros = [];
			for (const status of SITUACOES_MOVIMENTO) {
				const lista = await listar({ status, dt_processamento_ini: dataInicial, dt_processamento_fim: dataFinal });
				registros.push(...lista.map((x) => ({ ...x, status: texto(x.status) || status })));
			}
			return registros;
		},

		/** Teste de conexão: token e uma consulta de uma página. */
		async testar() {
			const etapas = [];
			await token(true);
			etapas.push({ nome: 'Autenticação', ok: true, mensagem: 'Token obtido com o usuário e a senha da API.' });
			try {
				const r = await chamar('GET', '/titulos', { query: { page: 0, size: 1 } });
				const total = r.json && (r.json.totalElements ?? (Array.isArray(r.json.content) ? r.json.content.length : null));
				etapas.push({ nome: 'Consulta de boletos', ok: true, mensagem: total !== null && total !== undefined ? `A Cresol respondeu (${total} boleto(s) no cadastro).` : 'A Cresol respondeu à consulta.' });
			} catch (e) {
				etapas.push({ nome: 'Consulta de boletos', ok: false, mensagem: e.message });
			}
			return etapas;
		},
	};
}

/** Erro da resposta da Cresol: {code, message}, [{code, message}] ou {errors: [...]}. 429 e 5xx são transitórios. */
function erroDaResposta(r) {
	const j = r.json;
	const itens = Array.isArray(j) ? j : (j && Array.isArray(j.errors) ? j.errors : (j && typeof j === 'object' ? [j] : []));
	const lista = itens.map((m) => {
		const msg = texto(m && (m.message || m.mensagem || m.error_description || m.error || m.detail));
		const cod = texto(m && (m.code || m.codigo));
		return msg ? `${msg}${cod ? ` (${cod})` : ''}` : '';
	}).filter(Boolean);
	const msg = lista.length ? lista.join(' ') : `HTTP ${r.status}${r.corpo ? `: ${String(r.corpo).slice(0, 200)}` : ''}`;
	const transitorio = r.status === 429 || r.status >= 500;
	return new ErroCobranca(transitorio ? 502 : 422, `Cresol: ${msg}`, { transitorio, statusBanco: r.status, mensagensBanco: lista });
}

/** Boleto normalizado (montagem.js) → título da API da Cresol (campos do ACBrBoletoW_Cresol). */
function montarInclusao(bol) {
	const p = bol.pagador || {};
	const doc = digitos(p.documento).slice(0, 14);
	const corpo = {
		idEmissao: 2, // emitido pelo beneficiário (o SAX Web gera o nosso número)
		idEspecie: 2, // duplicata mercantil
		tipoPagador: doc.length === 11 ? '0' : '1',
		docPagador: doc,
		pagadorNome: cortar(semAcento(p.nome), 50),
		pagadorEndereco: cortar(semAcento(p.logradouro || p.endereco), 40),
		pagadorEnderecoNumero: cortar(semAcento(p.numero || 'S/N'), 10),
		pagadorBairro: cortar(semAcento(p.bairro), 30),
		pagadorCep: Number(digitos(p.cep)) || 0,
		pagadorCidade: cortar(semAcento(p.cidade), 40),
		pagadorUf: cortar(p.uf, 2).toUpperCase(),
		numeroDocumento: cortar(bol.seuNumero, 15),
		dtVencimento: bol.vencimento,
		dtDocumento: bol.emissao,
		valorNominal: r2(bol.valor),
		cdTipoJuros: 'ISENTO',
		valorJuros: 0,
		cdTipoMulta: 'ISENTO',
		valorMulta: 0,
	};
	if (bol.nossoNumero) corpo.nossoNumero = String(bol.nossoNumero).padStart(11, '0');
	if (bol.desconto && bol.desconto.valor > 0) corpo.valorDesconto = r2(bol.desconto.valor);
	// Juros: valor por dia (como o desktop manda: VALOR_FIXO com o valor diário); multa: percentual
	if (bol.juros && bol.juros.valorDia >= 0.01) Object.assign(corpo, { cdTipoJuros: 'VALOR_FIXO', valorJuros: r2(bol.juros.valorDia) });
	if (bol.multa && bol.multa.percentual > 0) Object.assign(corpo, { cdTipoMulta: 'VALOR_PERCENTUAL', valorMulta: r2(bol.multa.percentual) });
	if (bol.protesto && bol.protesto.dias > 0) corpo.nrProtestoDias = Math.min(99, bol.protesto.dias);
	return corpo;
}

const MOTIVOS_BAIXA = { BAIXADO_MANUALMENTE: 'A pedido do beneficiário', BAIXADO_DECURSO_DE_PRAZO: 'Decurso de prazo', BAIXADO_PROTESTADO: 'Por protesto' };

/**
 * Título da consulta → evento normalizado (null quando não interessa). Liquidação: ocorrência "C" (data, crédito e
 * valor pago); tarifa: ocorrências "D". Juros/desconto = diferença entre o pago e o valor do boleto.
 */
function traduzirMovimento(reg) {
	const situacao = texto(reg.status).toUpperCase();
	const nossoNumero = numeroDaApi(reg.nossoNumero);
	if (!nossoNumero) return null;
	const id = texto(reg.id);
	const ocorrencias = Array.isArray(reg.ocorrencias) ? reg.ocorrencias : [];
	const valorTitulo = r2(reg.valorNominal);
	if (situacao === 'LIQUIDADO') {
		const c = ocorrencias.find((o) => texto(o.tipo).toUpperCase() === 'C') || {};
		const dataOcorrencia = data(c.dtOcorrencia) || data(reg.dtPagamento) || data(reg.dtLiquidacao);
		const valorPago = r2(c.valor ?? reg.valorPago);
		if (!dataOcorrencia || !(valorPago > 0)) return null;
		const tarifa = r2(ocorrencias.filter((o) => texto(o.tipo).toUpperCase() === 'D').reduce((s, o) => s + Math.abs(Number(o.valor) || 0), 0));
		const dif = r2(valorPago - valorTitulo);
		return {
			tipo: 'LIQUIDACAO', chave: `LIQ:${id || nossoNumero}:${valorPago.toFixed(2)}`, nossoNumero, seuNumero: texto(reg.numeroDocumento),
			dataOcorrencia, dataCredito: data(c.dtCredito) || dataOcorrencia, valorTitulo, valorPago,
			juros: dif > 0 ? dif : 0, desconto: dif < 0 ? -dif : 0, abatimento: 0, tarifa, canal: 'Cresol',
		};
	}
	if (MOTIVOS_BAIXA[situacao]) {
		const dataOcorrencia = data(reg.dtBaixa) || data(reg.dtProcessamento) || data(reg.dtUltimaAlteracao) || data(new Date());
		return { tipo: 'BAIXA', chave: `BX:${id || nossoNumero}:${situacao}`, nossoNumero, seuNumero: texto(reg.numeroDocumento), dataOcorrencia, dataCredito: dataOcorrencia,
			valorTitulo, valorPago: 0, juros: 0, desconto: 0, abatimento: 0, tarifa: 0, canal: MOTIVOS_BAIXA[situacao] };
	}
	return null;
}

module.exports = {
	codigo: CODIGO, nome: NOME,
	capacidades: { api: true, webhook: false, pix: false, pdf: false, cnab240: false, credenciais: 'usuario_senha', alterarValor: false, nossoNumeroBanco: false, conferenciaPorTitulo: true },
	// Coluna do desktop em ct_receb que guarda o id do boleto no banco (2ª via e consultas do SAX desktop)
	colunaIdReceber: 'CRESOL_ID',
	// Usuário e senha que o desktop guarda no tipo de recebimento (copiados ao ligar a cobrança pelo SAX Web)
	loginDesktop: { usuario: 'USUARIO_CRESOL', senha: 'SENHA_CRESOL' },
	CARTEIRA, MAX_NOSSO_NUMERO, dv, formatarNossoNumero, lerNossoNumero, numeroDaApi,
	criarCliente, montarInclusao, traduzirMovimento, erroDaResposta, SITUACOES_MOVIMENTO,
	PRODUCAO, HOMOLOGACAO, TOKEN_PRODUCAO, TOKEN_HOMOLOGACAO,
};
