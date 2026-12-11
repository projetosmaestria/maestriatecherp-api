const { requisicao } = require('../http');
const zip = require('../zip');
const cnab240 = require('../cnab240');
const { ErroCobranca, texto, digitos, n, cortar, semAcento, data } = require('../comum');

/*
 * Sicoob (756): perfil do banco + adaptador da API Cobrança Bancária v3 (docs/manuais/bancos/sicoob/cobranca_bancaria_v3.md).
 *
 * Autenticação: OAuth2 client_credentials com TLS mútuo (certificado A1 do beneficiário) no servidor de autenticação
 * do Sicoob; o token vale 300 s e não tem renovação (pede outro). Toda chamada leva Authorization: Bearer e o
 * cabeçalho client_id (obrigatório desde 13/12/2024). Limites: inclusão 2/s, consultas e movimentações 10/s, demais 20/s.
 *
 * Endereços (sobrepostos por .env para o simulador do demo e dos testes):
 *   COBRANCA_SICOOB_URL        base da API (padrão: produção ou o sandbox do Sicoob, conforme o ambiente do convênio)
 *   COBRANCA_SICOOB_TOKEN_URL  servidor do token (padrão: o realm "cooperado" do Sicoob)
 *   COBRANCA_SICOOB_SANDBOX_TOKEN  token fixo do sandbox (portal > Meus aplicativos > Sandbox), só no ambiente T
 *
 * Nosso número (modalidade 1): 7 dígitos + dígito verificador módulo 11 com pesos 3197 sobre agência (4) + código do
 * beneficiário (10) + nosso número (7); resto 0 ou 1 dá 0 (conferido com os boletos da Ingá, ex.: 0063296-6). O DV é
 * gravado em ct_receb.NUM_BLOQUETO como o desktop grava; para o banco vai só o número (o DV é opcional desde 10/2024).
 */

const CODIGO = '756';
const NOME = 'Sicoob';
const ESCOPOS = 'boletos_inclusao boletos_consulta boletos_alteracao webhooks_inclusao webhooks_consulta webhooks_alteracao';
const PRODUCAO = 'https://api.sicoob.com.br/cobranca-bancaria/v3';
const SANDBOX = 'https://sandbox.sicoob.com.br/sicoob/sandbox/cobranca-bancaria/v3';
const TOKEN_PRODUCAO = 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token';
const LIMITES = { incluir: 2, consultar: 10, outros: 20 };

// ------------------------------------------------------------------------------------------- nosso número

function dv(agencia, cliente, numero) {
	const s = `${digitos(agencia).slice(-4).padStart(4, '0')}${digitos(cliente).slice(-10).padStart(10, '0')}${String(numero).padStart(7, '0')}`;
	const pesos = [3, 1, 9, 7];
	let soma = 0;
	for (let i = 0; i < s.length; i++) soma += Number(s[i]) * pesos[i % 4];
	const resto = soma % 11;
	return resto <= 1 ? 0 : 11 - resto;
}

/** Texto gravado em ct_receb.NUM_BLOQUETO (ex.: 0063296-6). */
function formatarNossoNumero(numero, { agencia, numeroCliente }) {
	return `${String(numero).padStart(7, '0')}-${dv(agencia, numeroCliente, numero)}`;
}

/** Número (sem DV) de um NUM_BLOQUETO gravado pelo desktop ou pelo SAX Web; null se não reconhece. */
function lerNossoNumero(textoGravado) {
	const t = texto(textoGravado);
	if (!t) return null;
	const m = t.match(/^(\d+)-\d$/) || t.match(/^(\d+)$/);
	return m ? Number(m[1]) : null;
}

const MAX_NOSSO_NUMERO = 9999999;

// ------------------------------------------------------------------------------------------- cliente da API

const tokens = new Map();

function criarCliente(conf) {
	const ambiente = conf.ambiente === 'T' ? 'T' : 'P';
	const base = (process.env.COBRANCA_SICOOB_URL || (ambiente === 'T' ? SANDBOX : PRODUCAO)).replace(/\/+$/, '');
	const urlToken = process.env.COBRANCA_SICOOB_TOKEN_URL || TOKEN_PRODUCAO;
	const chaveToken = `${conf.chave || conf.tipo}|${ambiente}|${conf.clientId}`;

	async function token(forcar = false) {
		if (ambiente === 'T' && process.env.COBRANCA_SICOOB_SANDBOX_TOKEN) return process.env.COBRANCA_SICOOB_SANDBOX_TOKEN;
		const guardado = tokens.get(chaveToken);
		if (!forcar && guardado && guardado.validade > Date.now()) return guardado.token;
		if (!conf.clientId) throw new ErroCobranca(422, 'Informe o client_id do aplicativo do Sicoob no convênio.');
		if (!conf.certPem || !conf.chavePem) throw new ErroCobranca(422, 'Envie o certificado digital A1 do beneficiário no convênio.');
		const r = await requisicao({
			url: urlToken, metodo: 'POST', form: { grant_type: 'client_credentials', client_id: conf.clientId, scope: ESCOPOS },
			cert: conf.certPem, key: conf.chavePem,
		});
		const j = r.json || {};
		if (r.status !== 200 || !j.access_token) {
			const motivo = j.error_description || j.error || (r.corpo || '').slice(0, 200);
			throw new ErroCobranca(r.status >= 500 ? 502 : 422, `O Sicoob recusou a autenticação (HTTP ${r.status}${motivo ? `: ${motivo}` : ''}). Confira o client_id, o certificado e os escopos do aplicativo no Portal Developers.`,
				{ transitorio: r.status >= 500 || r.status === 429 });
		}
		tokens.set(chaveToken, { token: j.access_token, validade: Date.now() + (Math.max(Number(j.expires_in) || 300, 60) - 30) * 1000 });
		return j.access_token;
	}

	/** Chamada à API com uma nova tentativa quando o token expira. Erro do banco vira ErroCobranca com as mensagens. */
	async function chamar(metodo, caminho, { query = null, corpo = null, limite = 'outros' } = {}) {
		const qs = query ? `?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString()}` : '';
		for (let tentativa = 1; tentativa <= 2; tentativa++) {
			const r = await requisicao({
				url: `${base}${caminho}${qs}`, metodo, corpo,
				cabecalhos: { Authorization: `Bearer ${await token(tentativa === 2)}`, client_id: conf.clientId || '' },
				cert: conf.certPem, key: conf.chavePem,
				limite: { chave: `${CODIGO}|${limite}|${conf.chave || conf.tipo}`, porSegundo: LIMITES[limite] || LIMITES.outros },
			});
			if (r.status === 401 && tentativa === 1) continue;
			if (r.status >= 200 && r.status < 300) return r;
			throw erroDaResposta(r);
		}
		return null;
	}

	return {
		banco: CODIGO,
		token,
		chamar,

		/** POST /boletos: devolve o que o banco gerou (nosso número, linha digitável, código de barras, Pix, PDF). */
		async registrar(boleto) {
			const r = await chamar('POST', '/boletos', { corpo: montarInclusao(conf, boleto), limite: 'incluir' });
			const x = (r.json && r.json.resultado) || {};
			return {
				nossoNumero: Number(x.nossoNumero) || boleto.nossoNumero || null,
				linhaDigitavel: digitos(x.linhaDigitavel), codigoBarras: digitos(x.codigoBarras),
				pixCopiaCola: texto(x.qrCode), pdf: texto(x.pdfBoleto) || null,
				avisoPix: texto(x.descricaoRejeicaoPix), resposta: semPdf(x),
			};
		},

		/** GET /boletos (por nosso número ou seu número não existe: o banco consulta pelo nosso número). null quando não acha. */
		async consultar(nossoNumero) {
			const r = await chamar('GET', '/boletos', { query: { numeroCliente: conf.numeroCliente, codigoModalidade: conf.modalidade, nossoNumero }, limite: 'consultar' });
			if (r.status === 204) return null;
			return (r.json && r.json.resultado) || null;
		},

		/** PATCH /boletos/{nossoNumero}: uma alteração por chamada ({ vencimento } | { valor } | { desconto } | ...). */
		async alterar(nossoNumero, alteracao) {
			for (const corpo of montarAlteracoes(conf, alteracao)) await chamar('PATCH', `/boletos/${nossoNumero}`, { corpo });
		},

		/** POST /boletos/{nossoNumero}/baixar */
		async baixar(nossoNumero) {
			await chamar('POST', `/boletos/${nossoNumero}/baixar`, { corpo: { numeroCliente: n(conf.numeroCliente), codigoModalidade: n(conf.modalidade) || 1 } });
		},

		/** GET /boletos/segunda-via com o PDF do banco (Base64). */
		async segundaVia(nossoNumero) {
			const r = await chamar('GET', '/boletos/segunda-via', { query: { numeroCliente: conf.numeroCliente, codigoModalidade: conf.modalidade, nossoNumero, gerarPdf: true }, limite: 'consultar' });
			const x = (r.json && r.json.resultado) || {};
			return { pdf: texto(x.pdfBoleto) || null, linhaDigitavel: digitos(x.linhaDigitavel) };
		},

		async faixasNossoNumero(quantidade = 1) {
			const r = await chamar('GET', '/boletos/faixas-nosso-numero', { query: { numeroCliente: conf.numeroCliente, codigoModalidade: conf.modalidade, quantidade }, limite: 'consultar' });
			return r.status === 204 ? [] : ((r.json && r.json.resultado) || []);
		},

		/** Movimentações: pede (tipo 5 liquidação, 6 baixa), confere se ficou pronto e baixa os arquivos (ZIP em Base64 com JSON). */
		async solicitarMovimentacao(tipoMovimento, dataInicial, dataFinal) {
			const r = await chamar('POST', '/boletos/movimentacoes', { corpo: { numeroCliente: n(conf.numeroCliente), tipoMovimento, dataInicial, dataFinal }, limite: 'consultar' });
			const cod = r.json && r.json.resultado && r.json.resultado.codigoSolicitacao;
			if (!cod) throw new ErroCobranca(502, 'O Sicoob não devolveu o código da solicitação de movimentação.', { transitorio: true });
			return Number(cod);
		},
		async situacaoMovimentacao(codigoSolicitacao) {
			const r = await chamar('GET', '/boletos/movimentacoes', { query: { numeroCliente: conf.numeroCliente, codigoSolicitacao }, limite: 'consultar' });
			if (r.status === 204) return { pronto: false, arquivos: [] };
			const x = (r.json && r.json.resultado) || {};
			return { pronto: true, arquivos: Array.isArray(x.idArquivos) ? x.idArquivos : [], total: Number(x.quantidadeTotalRegistros) || 0 };
		},
		async arquivoMovimentacao(codigoSolicitacao, idArquivo) {
			const r = await chamar('GET', '/boletos/movimentacoes/download', { query: { numeroCliente: conf.numeroCliente, codigoSolicitacao, idArquivo }, limite: 'consultar' });
			const x = (r.json && r.json.resultado) || {};
			return lerArquivoMovimentacao(x.arquivo);
		},

		/** Webhook de pagamento (tipo 7, D0). */
		async cadastrarWebhook(url, email) {
			const r = await chamar('POST', '/webhooks', { corpo: { url, codigoTipoMovimento: 7, codigoPeriodoMovimento: 1, ...(email ? { email } : {}) } });
			return String((r.json && r.json.resultado && r.json.resultado.idWebhook) || '');
		},
		async consultarWebhooks() {
			const r = await chamar('GET', '/webhooks', { query: { codigoTipoMovimento: 7 }, limite: 'consultar' });
			return r.status === 204 ? [] : ((r.json && r.json.resultado) || []);
		},
		async alterarWebhook(id, url) { await chamar('PATCH', `/webhooks/${id}`, { corpo: { url } }); },
		async reativarWebhook(id) { await chamar('PATCH', `/webhooks/${id}/reativar`); },
		async excluirWebhook(id) { await chamar('DELETE', `/webhooks/${id}`); },

		async saude() {
			const r = await requisicao({ url: `${base}/health`, cert: conf.certPem, key: conf.chavePem, cabecalhos: { client_id: conf.clientId || '' } });
			return r.status;
		},
	};
}

/** Erro da resposta do Sicoob: {mensagens:[{mensagem,codigo}]}. 429 e 5xx são transitórios (a fila tenta de novo). */
function erroDaResposta(r) {
	const lista = (r.json && Array.isArray(r.json.mensagens) ? r.json.mensagens : [])
		.map((m) => `${texto(m.mensagem)}${m.codigo ? ` (${m.codigo})` : ''}`).filter(Boolean);
	const msg = lista.length ? lista.join(' ') : `HTTP ${r.status}${r.corpo ? `: ${String(r.corpo).slice(0, 200)}` : ''}`;
	const transitorio = r.status === 429 || r.status >= 500;
	return new ErroCobranca(transitorio ? 502 : 422, `Sicoob: ${msg}`, { transitorio, statusBanco: r.status, mensagensBanco: lista });
}

const semPdf = (x) => { const c = { ...x }; delete c.pdfBoleto; return c; };
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** Boleto normalizado (montagem.js) → corpo do POST /boletos. */
function montarInclusao(conf, bol) {
	const corpo = {
		numeroCliente: n(conf.numeroCliente),
		codigoModalidade: n(conf.modalidade) || 1,
		numeroContaCorrente: n(conf.contaCorrente),
		codigoEspecieDocumento: bol.especie || 'DM',
		dataEmissao: bol.emissao,
		seuNumero: cortar(bol.seuNumero, 18),
		identificacaoBoletoEmpresa: cortar(bol.identificacao, 25),
		identificacaoEmissaoBoleto: bol.bancoEmite ? 1 : 2,
		identificacaoDistribuicaoBoleto: bol.bancoDistribui ? 1 : 2,
		valor: r2(bol.valor),
		dataVencimento: bol.vencimento,
		tipoDesconto: 0,
		tipoMulta: 0,
		tipoJurosMora: 3,
		numeroParcela: Math.min(99, Math.max(1, n(bol.parcela) || 1)),
		aceite: !!bol.aceite,
		pagador: {
			numeroCpfCnpj: digitos(bol.pagador.documento).slice(0, 14),
			nome: cortar(semAcento(bol.pagador.nome), 50),
			endereco: cortar(semAcento(bol.pagador.endereco), 40),
			bairro: cortar(semAcento(bol.pagador.bairro), 30),
			cidade: cortar(semAcento(bol.pagador.cidade), 40),
			cep: digitos(bol.pagador.cep).slice(0, 8),
			uf: cortar(bol.pagador.uf, 2).toUpperCase(),
			...(texto(bol.pagador.email) ? { email: texto(bol.pagador.email).split(/[;,\s]+/)[0] } : {}),
		},
		gerarPdf: !!bol.pdf,
		codigoCadastrarPIX: bol.pix ? 1 : 2,
	};
	if (bol.nossoNumero) corpo.nossoNumero = n(bol.nossoNumero);
	if (bol.desconto && bol.desconto.valor > 0) Object.assign(corpo, { tipoDesconto: 1, dataPrimeiroDesconto: bol.desconto.data, valorPrimeiroDesconto: r2(bol.desconto.valor) });
	if (bol.abatimento > 0) corpo.valorAbatimento = r2(bol.abatimento);
	if (bol.multa && bol.multa.percentual > 0) Object.assign(corpo, { tipoMulta: 2, dataMulta: bol.multa.data, valorMulta: r2(bol.multa.percentual) });
	if (bol.juros && bol.juros.valorDia >= 0.01) Object.assign(corpo, { tipoJurosMora: 1, dataJurosMora: bol.juros.data, valorJurosMora: r2(bol.juros.valorDia) });
	if (bol.protesto && bol.protesto.dias > 0) Object.assign(corpo, { codigoProtesto: bol.protesto.uteis ? 2 : 1, numeroDiasProtesto: Math.min(99, bol.protesto.dias) });
	else corpo.codigoProtesto = 3;
	if (bol.negativacao && bol.negativacao.dias > 0) Object.assign(corpo, { codigoNegativacao: 2, numeroDiasNegativacao: Math.min(99, bol.negativacao.dias) });
	else corpo.codigoNegativacao = 3;
	const mensagens = (bol.mensagens || []).map((m) => cortar(semAcento(m), 40)).filter(Boolean).slice(0, 5);
	if (mensagens.length) corpo.mensagensInstrucao = mensagens;
	if (bol.beneficiarioFinal && digitos(bol.beneficiarioFinal.documento)) {
		corpo.beneficiarioFinal = { numeroCpfCnpj: digitos(bol.beneficiarioFinal.documento).slice(0, 14), nome: cortar(semAcento(bol.beneficiarioFinal.nome), 40) };
	}
	if (bol.rateio) corpo.rateioCreditos = montarRateio(bol.rateio);
	return corpo;
}

/**
 * Rateio de crédito (cobranca_bancaria/rateio.js) → rateioCreditos do POST /boletos: a conta do convênio como principal
 * (com o restante) e as dos fornecedores, por percentual (1) sobre o valor cobrado (1), crédito no mesmo dia (float 0).
 */
function montarRateio(rateio) {
	const linha = (d) => ({
		numeroBanco: n(d.banco),
		numeroAgencia: n(d.agencia),
		numeroContaCorrente: `${digitos(d.conta).replace(/^0+/, '')}${texto(d.contaDv)}`,
		contaPrincipal: !!d.principal,
		codigoTipoValorRateio: 1,
		valorRateio: String(Math.round(Number(d.percentual) * 1000) / 1000),
		codigoTipoCalculoRateio: 1,
		numeroCpfCnpjTitular: digitos(d.documento).slice(0, 14),
		nomeTitular: cortar(semAcento(d.titular), 50),
		codigoTipoContaDestinoTed: 'CC',
		quantidadeDiasFloat: 0,
	});
	return [rateio.principal, ...rateio.destinatarios].map(linha);
}

/** Alteração → lista de corpos do PATCH (o Sicoob aceita um objeto por requisição). */
function montarAlteracoes(conf, alt) {
	const base = { numeroCliente: n(conf.numeroCliente), codigoModalidade: n(conf.modalidade) || 1 };
	const lista = [];
	if (alt.valor !== undefined) lista.push({ ...base, valorNominal: { valor: r2(alt.valor) } });
	if (alt.vencimento) lista.push({ ...base, prorrogacaoVencimento: { dataVencimento: alt.vencimento } });
	if (alt.desconto !== undefined) {
		lista.push({ ...base, desconto: alt.desconto && alt.desconto.valor > 0
			? { tipoDesconto: 1, dataPrimeiroDesconto: alt.desconto.data, valorPrimeiroDesconto: r2(alt.desconto.valor) } : { tipoDesconto: 0 } });
	}
	if (alt.abatimento !== undefined) lista.push({ ...base, abatimento: { valorAbatimento: r2(alt.abatimento) } });
	if (alt.multa !== undefined) lista.push({ ...base, multa: alt.multa && alt.multa.percentual > 0 ? { tipoMulta: 2, dataMulta: alt.multa.data, valorMulta: r2(alt.multa.percentual) } : { tipoMulta: 0 } });
	if (alt.juros !== undefined) lista.push({ ...base, jurosMora: alt.juros && alt.juros.valorDia >= 0.01 ? { tipoJurosMora: 1, dataJurosMora: alt.juros.data, valorJurosMora: r2(alt.juros.valorDia) } : { tipoJurosMora: 3 } });
	if (alt.pix !== undefined) lista.push({ ...base, pix: { utilizarPix: !!alt.pix } });
	if (!lista.length) throw new ErroCobranca(422, 'Nada a alterar no boleto.');
	return lista;
}

/** Conteúdo do arquivo de movimentação (ZIP em Base64 com JSON) → lista de registros. */
function lerArquivoMovimentacao(base64) {
	if (!base64) return [];
	const buf = Buffer.from(String(base64), 'base64');
	const partes = buf.slice(0, 2).toString() === 'PK' ? zip.ler(buf).map((a) => a.conteudo.toString('utf8')) : [buf.toString('utf8')];
	const registros = [];
	for (const p of partes) {
		const t = p.replace(/^﻿/, '').trim();
		if (!t) continue;
		const j = JSON.parse(t);
		registros.push(...(Array.isArray(j) ? j : (j && Array.isArray(j.movimentacoes) ? j.movimentacoes : [j])));
	}
	return registros;
}

const CANAIS_LIQUIDACAO = { 2: 'Caixa', 51: 'Caixa', 74: 'Correspondente bancário', 75: 'Correspondente bancário', 57: 'Cartório', 58: 'Compensação', 68: 'Agendamento', 212: 'Pix', 213: 'Poupança', 215: 'Intercredis' };
const MOTIVOS_BAIXA = { 11: 'Decurso de prazo', 82: 'A pedido do beneficiário', 80: 'Para acerto', 196: 'Por protesto' };

/**
 * Registro do arquivo de movimentação → evento normalizado (null quando não interessa).
 * { tipo: LIQUIDACAO|BAIXA|ENTRADA|ALTERACAO, chave, nossoNumero, seuNumero, dataOcorrencia, dataCredito, valorPago, juros,
 *   desconto, abatimento, tarifa, canal }
 */
function traduzirMovimento(reg) {
	const sigla = texto(reg.siglaMovimento).toUpperCase();
	const tipo = { LIQUI: 'LIQUIDACAO', BAIX: 'BAIXA', ENTR: 'ENTRADA', PROR: 'ALTERACAO' }[sigla];
	if (!tipo) return null;
	const nossoNumero = Number(reg.numeroTitulo) || null;
	if (!nossoNumero) return null;
	const dataOcorrencia = data(reg.dataLiquidacao) || data(reg.dataMovimentoLiquidacao) || data(reg.dataMovimentoEntrada) || data(reg.dataMovimentoProrrogacao) || data(reg.dataInicioMovimento);
	const op = n(reg.idTipoOpFinanceira);
	const ev = {
		tipo, nossoNumero, seuNumero: texto(reg.seuNumero), dataOcorrencia,
		dataCredito: data(reg.dataPrevisaoCredito) || dataOcorrencia,
		valorTitulo: r2(reg.valorTitulo), valorPago: r2(reg.valorLiquido), juros: r2(reg.valorMora), desconto: r2(reg.valorDesconto),
		abatimento: r2(reg.valorAbatimento), tarifa: r2(reg.valorTarifaMovimento),
		canal: tipo === 'LIQUIDACAO' ? (CANAIS_LIQUIDACAO[op] || texto(reg.tipoOpFinanceira)) : tipo === 'BAIXA' ? (MOTIVOS_BAIXA[op] || texto(reg.tipoOpFinanceira)) : '',
		carteira: texto(reg.tipoCarteiraOpCredito),
	};
	if (tipo === 'ALTERACAO') ev.vencimento = data(reg.dataVencimentoTitulo);
	ev.chave = `${sigla}:${nossoNumero}:${ev.dataOcorrencia}:${tipo === 'LIQUIDACAO' ? ev.valorPago.toFixed(2) : op}`;
	return ev;
}

/**
 * Aviso do webhook (formato não documentado pelo Sicoob): procura o nosso número e o código de barras em qualquer
 * nível do corpo. Devolve { nossoNumero, codigoBarras } (o pagamento em si vem pelas movimentações).
 */
function lerWebhook(corpo) {
	const achados = { nossoNumero: null, codigoBarras: '' };
	const visitar = (x, nivel = 0) => {
		if (!x || typeof x !== 'object' || nivel > 5) return;
		for (const [k, v] of Object.entries(x)) {
			if (/^(nossoNumero|numeroTitulo)$/i.test(k) && Number(v)) achados.nossoNumero = achados.nossoNumero || Number(v);
			else if (/^codigoBarras$/i.test(k) && digitos(v).length === 44) achados.codigoBarras = achados.codigoBarras || digitos(v);
			else if (typeof v === 'object') visitar(v, nivel + 1);
		}
	};
	visitar(Array.isArray(corpo) ? { lista: corpo } : corpo);
	return achados;
}

// ------------------------------------------------------------------------------------------- código de barras

/**
 * Código de barras e linha digitável do boleto emitido pelo beneficiário (planilha CNAB 240, aba "02.Especificações do
 * Boleto"; docs/manuais/bancos/sicoob/cnab240_cobranca.md 5.1). Campo livre (posições 20–44, 25 dígitos):
 * carteira (1) + cooperativa (4) + modalidade (2) + código do cliente (7) + nosso número (7) + DV (1) + parcela (3).
 * convenio: { conta: { agencia }, numero_cliente, modalidade, carteira? } (aceita também agencia/numeroCliente).
 */
function codigoBarras({ convenio, nossoNumero, valor, vencimento, parcela = 1 }) {
	const cv = convenio || {};
	const agencia = digitos(String((cv.conta && cv.conta.agencia) || cv.agencia || '').split('-')[0]).slice(-4).padStart(4, '0');
	const cliente = digitos(cv.numero_cliente ?? cv.numeroCliente ?? '');
	const nn = n(nossoNumero);
	if (!cliente) throw new ErroCobranca(422, 'Informe o código do cliente (beneficiário) do Sicoob no convênio.');
	if (!(nn > 0) || nn > MAX_NOSSO_NUMERO) throw new ErroCobranca(422, `Nosso número inválido para o Sicoob: ${nossoNumero}.`);
	const carteira = cnab240.num((cv.opcoes_cnab && cv.opcoes_cnab.carteira) || cv.carteira || 1, 1);
	const livre = `${carteira}${agencia}${cnab240.num(cv.modalidade ?? cv.codigoModalidade ?? 1, 2)}${cnab240.num(cliente, 7)}`
		+ `${cnab240.num(nn, 7)}${dv(agencia, cliente, nn)}${cnab240.num(Math.min(999, Math.max(1, n(parcela) || 1)), 3)}`;
	return cnab240.codigoBarras({ banco: CODIGO, valor, vencimento, campoLivre: livre });
}

module.exports = {
	codigo: CODIGO, nome: NOME, capacidades: { api: true, webhook: true, pix: true, pdf: true, cnab240: true, credenciais: 'certificado', alterarValor: true, nossoNumeroBanco: true, rateio: true },
	MAX_NOSSO_NUMERO, dv, formatarNossoNumero, lerNossoNumero, codigoBarras,
	cnab240: require('./sicoob_cnab240'),
	criarCliente, montarInclusao, montarRateio, montarAlteracoes, lerArquivoMovimentacao, traduzirMovimento, lerWebhook, erroDaResposta,
	PRODUCAO, SANDBOX, TOKEN_PRODUCAO,
};
