const crypto = require('crypto');
const { requisicao } = require('../http');
const { ErroCobranca, texto, digitos, n, cortar, semAcento, data, somarDias } = require('../comum');

/*
 * Itaú (341): perfil do banco + adaptador da API de boletos do Itaú (Cash Management v2 e Pix Recebimentos/Conciliações
 * v2 para o boleto com QR Code). Manual: docs/manuais/bancos/itau/api_cobranca.md, levantado do SAX desktop
 * (u_dm_boleto.pas) e do ACBr público (ACBrBoletoW_Itau_API.pas / ACBrBoletoRet_Itau_API.pas / ACBrBancoItau.pas,
 * commit 201e3289); a documentação oficial (devportal.itau.com.br) é conferida na homologação com o cliente.
 *
 * Autenticação: OAuth2 client_credentials no STS do Itaú com TLS mútuo (certificado dinâmico do Itaú em .crt + .key),
 * client_id e client_secret da credencial. Todas as chamadas levam x-itau-apikey (client_id) e x-itau-correlationID.
 *
 * Operações:
 *   registrar   POST {boletos}/boletos (corpo em "data") ou, com Pix, POST {pix}/boletos_pix (corpo sem "data", com
 *               dados_qrcode.chave). Valores em centavos com 17 dígitos; percentuais com 12 dígitos (5 casas).
 *   alterar     PATCH {boletos}/boletos/{id_beneficiario}{carteira}{nosso número}/data_vencimento | /valor_nominal
 *   baixar      PATCH {boletos}/boletos/{id_beneficiario}{carteira}{nosso número}/baixa
 *   consultar   GET {consulta}/boletos?id_beneficiario&codigo_carteira&nosso_numero&view=specific
 *   movimentos  GET {francesas}/{id_beneficiario}/movimentacoes?data&numero_carteira&tipo_movimentacao (francesinha:
 *               liquidações e baixas do dia, paginado) — a conferência de hora em hora lê os dias desde CONFERIDO_ATE.
 * Sem PDF pela API (a 2ª via é a do SAX Web, com a mesma linha digitável) e sem aviso de pagamento nesta etapa.
 *
 * id_beneficiario: agência (4) + conta (7) + dígito da conta (1) = 12 números (o "código do beneficiário" do convênio).
 * Nosso número: 8 dígitos, gerado pelo SAX Web (sequência PROX_NOSSO_NUM do desktop); DAC módulo 10 sobre agência +
 * conta (5) + carteira + nosso número (carteiras 126, 131, 146, 150 e 168: só carteira + nosso número). Gravado em
 * ct_receb.NUM_BLOQUETO como "NNNNNNNN-D", que o desktop lê do mesmo jeito (u_dm_boleto.pas, getNossoNumero).
 *
 * Endereços (sobrepostos por .env para o simulador do demo e dos testes): COBRANCA_ITAU_URL (servidor único com
 * /cash_management/v2, /pix_recebimentos_conciliacoes/v2, /boletoscash/v2, /francesas e /oauth/token).
 */

const CODIGO = '341';
const NOME = 'Itaú';
const CARTEIRA_PADRAO = '109';
const URLS = {
	P: {
		boletos: 'https://api.itau.com.br/cash_management/v2',
		pix: 'https://secure.api.itau/pix_recebimentos_conciliacoes/v2',
		consulta: 'https://secure.api.cloud.itau.com.br/boletoscash/v2',
		francesas: 'https://boletos.cloud.itau.com.br/boletos/v3/francesas',
		token: 'https://sts.itau.com.br/api/oauth/token',
	},
	T: {
		boletos: 'https://sandbox.devportal.itau.com.br/itau-ep9-gtw-cash-management-ext-v2/v2',
		pix: 'https://sandbox.devportal.itau.com.br/itau-ep9-gtw-pix-recebimentos-conciliacoes-v2-ext/v2',
		consulta: 'https://sandbox.devportal.itau.com.br/itau-ep9-gtw-cash-management-ext-v2/v2',
		francesas: 'https://sandbox.devportal.itau.com.br/itau-ep9-gtw-boletos-boletos-v3-ext-aws/v1/francesas',
		token: 'https://devportal.itau.com.br/api/jwt',
	},
};
// Carteiras em que o DAC do nosso número não leva agência e conta (ACBrBancoItau.pas)
const CARTEIRAS_SEM_CONTA = ['126', '131', '146', '150', '168'];
const MAX_NOSSO_NUMERO = 99999999;
const MAX_DIAS_MOVIMENTO = 31;
const MAX_PAGINAS = 30;

// ------------------------------------------------------------------------------------------- nosso número

/** Módulo 10 (pesos 2 e 1 da direita para a esquerda, somando os dígitos do produto). */
function modulo10(s) {
	let soma = 0;
	let peso = 2;
	for (let i = s.length - 1; i >= 0; i--) {
		let p = Number(s[i]) * peso;
		if (p > 9) p = Math.floor(p / 10) + (p % 10);
		soma += p;
		peso = peso === 2 ? 1 : 2;
	}
	return (10 - (soma % 10)) % 10;
}

/** Agência (4) e conta (5, sem o dígito) a partir do id_beneficiario (agência 4 + conta 7 + dígito 1). */
function contaDoBeneficiario(numeroCliente) {
	const d = digitos(numeroCliente).padStart(12, '0');
	return { agencia: d.slice(0, 4), conta: d.slice(4, 11).slice(-5), dv: d.slice(11) };
}

function dac(numero, { numeroCliente = '', agencia = '', carteira = CARTEIRA_PADRAO } = {}) {
	const cart = digitos(carteira) || CARTEIRA_PADRAO;
	const nn = String(numero).padStart(8, '0');
	if (CARTEIRAS_SEM_CONTA.includes(cart)) return modulo10(`${cart}${nn}`);
	const b = contaDoBeneficiario(numeroCliente);
	const ag = digitos(agencia).slice(-4).padStart(4, '0') || b.agencia;
	return modulo10(`${b.agencia !== '0000' ? b.agencia : ag}${b.conta}${cart}${nn}`);
}

/** Texto gravado em ct_receb.NUM_BLOQUETO (ex.: 00012345-6). */
function formatarNossoNumero(numero, opcoes = {}) {
	return `${String(numero).padStart(8, '0')}-${dac(numero, opcoes)}`;
}

/** Número (8 dígitos) de um NUM_BLOQUETO do desktop ou do SAX Web ("109/12345678-9", "12345678-9", "12345678"). */
function lerNossoNumero(textoGravado) {
	const t = texto(textoGravado);
	const m = t.match(/^(?:\d{3}\/)?(\d{8})(?:-?\d)?$/);
	return m ? Number(m[1]) : null;
}

/** Nosso número como a API devolve (8 dígitos, com DAC ou com carteira na frente) → número. */
function numeroDaApi(v) {
	const d = digitos(v);
	if (!d) return null;
	if (d.length === 12) return Number(d.slice(3, 11)); // carteira + nosso número + DAC
	if (d.length === 11) return Number(d.slice(3)); // carteira + nosso número
	if (d.length === 9) return Number(d.slice(0, 8)); // nosso número + DAC
	return Number(d.slice(-8)) || null;
}

/** id_beneficiario sugerido a partir da conta movimento do tipo de recebimento (agência + conta com o dígito). */
function sugerirNumeroCliente(conta) {
	const ag = digitos(conta && conta.agencia).slice(0, 4).padStart(4, '0');
	const c = digitos(conta && conta.numero);
	if (!c || c.length < 2) return '';
	return `${ag}${c.slice(0, -1).slice(-7).padStart(7, '0')}${c.slice(-1)}`;
}

function conferirNumeroCliente(v) {
	return digitos(v).length === 12 ? '' : 'O código do beneficiário no Itaú tem 12 números: agência (4) + conta (7) + dígito da conta (1).';
}

// ------------------------------------------------------------------------------------------- cliente da API

const tokens = new Map();
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const centavos = (v) => String(Math.round((Number(v) || 0) * 100)).padStart(17, '0');
const percentual = (v) => String(Math.round((Number(v) || 0) * 100000)).padStart(12, '0');
const decimal = (v) => r2(v).toFixed(2);
const numeroValor = (v) => r2(String(v ?? '').replace(',', '.'));
const diasEntre = (de, ate) => Math.max(0, Math.round((new Date(`${ate}T12:00:00`) - new Date(`${de}T12:00:00`)) / 86400000));

function urls(ambiente) {
	const base = texto(process.env.COBRANCA_ITAU_URL).replace(/\/+$/, '');
	if (base) {
		return {
			boletos: `${base}/cash_management/v2`, pix: `${base}/pix_recebimentos_conciliacoes/v2`, consulta: `${base}/boletoscash/v2`,
			francesas: `${base}/francesas`, token: `${base}/oauth/token`,
		};
	}
	return URLS[ambiente === 'T' ? 'T' : 'P'];
}

function criarCliente(conf) {
	const ambiente = conf.ambiente === 'T' ? 'T' : 'P';
	const u = urls(ambiente);
	const idBeneficiario = digitos(conf.numeroCliente).padStart(12, '0');
	const carteira = digitos(conf.carteira) || CARTEIRA_PADRAO;
	const chaveToken = `${conf.chave || conf.tipo}|${ambiente}|${conf.clientId}`;
	const nn8 = (nn) => String(n(nn)).padStart(8, '0');

	async function token(forcar = false) {
		const guardado = tokens.get(chaveToken);
		if (!forcar && guardado && guardado.validade > Date.now()) return guardado.token;
		if (!conf.clientId || !conf.clientSecret) throw new ErroCobranca(422, 'Informe o client_id e o client_secret da credencial do Itaú no convênio.');
		if (!conf.certPem || !conf.chavePem) throw new ErroCobranca(422, 'Envie o certificado (.crt) e a chave (.key) do Itaú no convênio.');
		const r = await requisicao({
			url: u.token, metodo: 'POST',
			form: { grant_type: 'client_credentials', client_id: conf.clientId, client_secret: conf.clientSecret },
			cabecalhos: { 'x-itau-apikey': conf.clientId, 'x-itau-correlationID': crypto.randomUUID() },
			cert: conf.certPem, key: conf.chavePem,
		});
		const j = r.json || {};
		if (r.status !== 200 || !j.access_token) {
			const motivo = j.error_description || j.error || j.mensagem || (r.corpo || '').slice(0, 200);
			throw new ErroCobranca(r.status >= 500 ? 502 : 422, `O Itaú recusou a autenticação (HTTP ${r.status}${motivo ? `: ${motivo}` : ''}). Confira o client_id, o client_secret e o certificado da credencial no convênio.`,
				{ transitorio: r.status >= 500 || r.status === 429 });
		}
		tokens.set(chaveToken, { token: j.access_token, validade: Date.now() + (Math.max(Number(j.expires_in) || 300, 60) - 30) * 1000 });
		return j.access_token;
	}

	async function chamar(metodo, url, { query = null, corpo = null } = {}) {
		const qs = query ? `?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString()}` : '';
		for (let tentativa = 1; tentativa <= 2; tentativa++) {
			const r = await requisicao({
				url: `${url}${qs}`, metodo, corpo,
				cabecalhos: { Authorization: `Bearer ${await token(tentativa === 2)}`, 'x-itau-apikey': conf.clientId, 'x-itau-correlationID': crypto.randomUUID() },
				cert: conf.certPem, key: conf.chavePem,
				limite: { chave: `${CODIGO}|${conf.chave || conf.tipo}`, porSegundo: 5 },
			});
			if (r.status === 401 && tentativa === 1) continue;
			if (r.status >= 200 && r.status < 300) return r;
			throw erroDaResposta(r);
		}
		return null;
	}

	/** Boleto (registro ou consulta) → { id, nossoNumero, linhaDigitavel, codigoBarras, pixCopiaCola, situacao, ... } */
	function lerBoleto(j, item = null) {
		const raiz = (j && j.data && !Array.isArray(j.data)) ? j.data : (j || {});
		const dado = item ? (item.dado_boleto || {}) : (raiz.dado_boleto || {});
		const ind = (Array.isArray(dado.dados_individuais_boleto) ? dado.dados_individuais_boleto[0] : null) || {};
		const qr = raiz.dados_qrcode || dado.qrcode_pix || {};
		return {
			id: texto(ind.id_boleto_individual || (item && item.id_boleto) || raiz.id_boleto),
			nossoNumero: numeroDaApi(ind.numero_nosso_numero),
			linhaDigitavel: digitos(ind.numero_linha_digitavel), codigoBarras: digitos(ind.codigo_barras),
			pixCopiaCola: texto(qr.emv), situacao: texto(ind.situacao_geral_boleto).toUpperCase(),
			vencimento: data(ind.data_vencimento), valor: numeroValor(ind.valor_titulo),
		};
	}

	async function consultar(nossoNumero) {
		if (!nossoNumero) return null;
		try {
			const r = await chamar('GET', `${u.consulta}/boletos`, { query: { id_beneficiario: idBeneficiario, codigo_carteira: carteira, nosso_numero: nn8(nossoNumero), view: 'specific' } });
			const lista = Array.isArray(r.json && r.json.data) ? r.json.data : [];
			return lista.length ? lerBoleto(null, lista[0]) : null;
		} catch (e) {
			if (e.statusBanco === 404) return null;
			throw e;
		}
	}

	async function movimentosDoDia(dia, tipo, extra = {}) {
		const lista = [];
		for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
			let r;
			try {
				r = await chamar('GET', `${u.francesas}/${idBeneficiario}/movimentacoes`, { query: { data: dia, numero_carteira: carteira, tipo_movimentacao: tipo, ...extra, ...(pagina > 1 ? { page: pagina } : {}) } });
			} catch (e) {
				if (e.statusBanco === 404) break; // dia sem movimento
				throw e;
			}
			const j = r.json || {};
			const dados = Array.isArray(j.data) ? j.data : [];
			lista.push(...dados.map((x) => ({ ...x, tipo_movimentacao: tipo, tipo_cobranca: extra.tipo_cobranca || x.tipo_cobranca || '', data_consulta: dia })));
			const pg = j.pagination || j.page || {};
			if (!dados.length || !(n(pg.total_pages) > n(pg.page || pagina))) break;
		}
		return lista;
	}

	return {
		banco: CODIGO,
		token,
		chamar,

		/** Registro (boleto comum ou com Pix). Devolve o id do boleto, a linha digitável, o código de barras e o Pix. */
		async registrar(boleto) {
			const comPix = !!(conf.pix && boleto.pix !== false && texto(conf.chavePix));
			const corpo = montarInclusao({ idBeneficiario, carteira, chavePix: comPix ? conf.chavePix : '' }, boleto);
			let r;
			try {
				r = comPix ? await chamar('POST', `${u.pix}/boletos_pix`, { corpo }) : await chamar('POST', `${u.boletos}/boletos`, { corpo: { data: corpo } });
			} catch (e) {
				// Boleto com este nosso número já registrado (tentativa anterior chegou ao banco): recupera pela consulta
				if (e.statusBanco === 422 && /exist|duplic|cadastrad/i.test(e.message)) {
					const achado = await consultar(boleto.nossoNumero);
					if (achado && achado.linhaDigitavel && Math.abs(achado.valor - r2(boleto.valor)) < 0.005) return { ...achado, idBanco: achado.id, recuperado: true };
				}
				throw e;
			}
			const x = lerBoleto(r.json);
			if (!x.linhaDigitavel) throw new ErroCobranca(502, 'O Itaú não devolveu a linha digitável do boleto registrado.', { transitorio: true });
			return { idBanco: x.id, nossoNumero: x.nossoNumero || boleto.nossoNumero, linhaDigitavel: x.linhaDigitavel, codigoBarras: x.codigoBarras, pixCopiaCola: x.pixCopiaCola,
				avisoPix: comPix && !x.pixCopiaCola ? 'o Itaú não devolveu o QR Code' : '' };
		},

		consultar,

		/** Vencimento (data_vencimento) e valor (valor_nominal), uma chamada por campo. */
		async alterar(nossoNumero, alteracao) {
			const caminho = `${u.boletos}/boletos/${idBeneficiario}${carteira}${nn8(nossoNumero)}`;
			const feitos = [];
			if (alteracao.vencimento) { await chamar('PATCH', `${caminho}/data_vencimento`, { corpo: { data_vencimento: alteracao.vencimento } }); feitos.push('vencimento'); }
			if (alteracao.valor !== undefined) { await chamar('PATCH', `${caminho}/valor_nominal`, { corpo: { valor_titulo: decimal(alteracao.valor) } }); feitos.push('valor'); }
			if (!feitos.length) throw new ErroCobranca(422, 'Nada a alterar no boleto.', { transitorio: false });
		},

		async baixar(nossoNumero) {
			await chamar('PATCH', `${u.boletos}/boletos/${idBeneficiario}${carteira}${nn8(nossoNumero)}/baixa`, { corpo: {} });
		},

		/** Liquidações e baixas (francesinha) de cada dia do período. */
		async listarMovimentos(dataInicial, dataFinal) {
			const registros = [];
			let dia = dataInicial;
			for (let i = 0; i < MAX_DIAS_MOVIMENTO && dia <= dataFinal; i++) {
				registros.push(...await movimentosDoDia(dia, 'liquidacoes'));
				if (conf.pix) registros.push(...await movimentosDoDia(dia, 'liquidacoes', { tipo_cobranca: 'bolecode' }));
				registros.push(...await movimentosDoDia(dia, 'baixas'));
				dia = somarDias(dia, 1);
			}
			return registros;
		},

		/** Teste de conexão: token e uma consulta dos boletos incluídos hoje. */
		async testar() {
			const etapas = [];
			await token(true);
			etapas.push({ nome: 'Autenticação', ok: true, mensagem: 'Token obtido com o client_id, o client_secret e o certificado.' });
			try {
				const hoje = data(new Date());
				const r = await chamar('GET', `${u.consulta}/boletos`, { query: { id_beneficiario: idBeneficiario, data_inclusao: hoje, view: 'full' } });
				const qtd = Array.isArray(r.json && r.json.data) ? r.json.data.length : 0;
				etapas.push({ nome: 'Consulta de boletos', ok: true, mensagem: `O Itaú respondeu para o beneficiário ${idBeneficiario} (${qtd} boleto(s) incluído(s) hoje).` });
			} catch (e) {
				etapas.push({ nome: 'Consulta de boletos', ok: e.statusBanco === 404, mensagem: e.statusBanco === 404 ? `O Itaú respondeu para o beneficiário ${idBeneficiario} (nenhum boleto incluído hoje).` : e.message });
			}
			return etapas;
		},
	};
}

/** Erro do Itaú: {error:{codigo,mensagem}}, {codigo,mensagem,campos:[...]}, {codigo_erro,mensagem_erro} ou {messages:[...]}. */
function erroDaResposta(r) {
	const j = r.json || {};
	const lista = [];
	const add = (msg, extra) => { const m = texto(msg); if (m) lista.push(`${m}${extra ? ` (${extra})` : ''}`); };
	if (j.error && typeof j.error === 'object') add(j.error.mensagem || j.error.message, j.error.codigo);
	add(j.mensagem || j.message, '');
	add(j.mensagem_erro, j.codigo_erro);
	for (const c of Array.isArray(j.campos) ? j.campos : []) add(c.mensagem, [c.campo || c.codigo, c.valor].filter(Boolean).join(': '));
	for (const m of Array.isArray(j.messages) ? j.messages : []) add(typeof m === 'string' ? m : (m.mensagem || m.message), m && m.codigo);
	const msg = lista.length ? [...new Set(lista)].join(' ') : `HTTP ${r.status}${r.corpo ? `: ${String(r.corpo).slice(0, 200)}` : ''}`;
	const transitorio = r.status === 429 || r.status >= 500;
	return new ErroCobranca(transitorio ? 502 : 422, `Itaú: ${msg}`, { transitorio, statusBanco: r.status, mensagensBanco: lista });
}

/** Boleto normalizado (montagem.js) → dados do registro (campos do ACBrBoletoW_Itau_API). */
function montarInclusao({ idBeneficiario, carteira, chavePix = '' }, bol) {
	const p = bol.pagador || {};
	const doc = digitos(p.documento).slice(0, 14);
	const dado = {
		descricao_instrumento_cobranca: chavePix ? 'boleto_pix' : 'boleto',
		tipo_boleto: 'a vista',
		codigo_carteira: String(carteira),
		valor_total_titulo: centavos(bol.valor),
		codigo_especie: '01', // duplicata mercantil
		valor_abatimento: centavos(bol.abatimento || 0),
		data_emissao: bol.emissao,
		indicador_pagamento_parcial: false,
		desconto_expresso: false,
		pagador: {
			pessoa: {
				nome_pessoa: cortar(semAcento(p.nome), 50),
				tipo_pessoa: doc.length === 11
					? { codigo_tipo_pessoa: 'F', numero_cadastro_pessoa_fisica: doc }
					: { codigo_tipo_pessoa: 'J', numero_cadastro_nacional_pessoa_juridica: doc },
			},
			endereco: {
				nome_logradouro: cortar(semAcento(p.endereco || [p.logradouro, p.numero].filter(Boolean).join(' ')), 45),
				nome_bairro: cortar(semAcento(p.bairro), 15),
				nome_cidade: cortar(semAcento(p.cidade), 20),
				sigla_UF: cortar(p.uf, 2).toUpperCase(),
				numero_CEP: digitos(p.cep).slice(0, 8),
			},
		},
		dados_individuais_boleto: [{
			numero_nosso_numero: String(n(bol.nossoNumero)).padStart(8, '0'),
			data_vencimento: bol.vencimento,
			valor_titulo: centavos(bol.valor),
			texto_uso_beneficiario: cortar(bol.identificacao, 25),
			texto_seu_numero: cortar(bol.seuNumero, 10),
		}],
		multa: { codigo_tipo_multa: '03' },
		juros: { codigo_tipo_juros: '05' },
		desconto: { codigo_tipo_desconto: '00' },
	};
	if (bol.multa && bol.multa.percentual > 0) {
		dado.multa = { codigo_tipo_multa: '02', percentual_multa: percentual(bol.multa.percentual), quantidade_dias_multa: diasEntre(bol.vencimento, bol.multa.data) };
	}
	if (bol.juros && bol.juros.valorDia >= 0.01) {
		dado.juros = { codigo_tipo_juros: '93', valor_juros: centavos(bol.juros.valorDia), quantidade_dias_juros: diasEntre(bol.vencimento, bol.juros.data) };
	}
	// Desconto de pontualidade: valor fixo até a data (o Itaú não aceita data depois do vencimento)
	if (bol.desconto && bol.desconto.valor > 0) {
		const ate = bol.desconto.data && bol.desconto.data <= bol.vencimento ? bol.desconto.data : bol.vencimento;
		dado.desconto = { codigo_tipo_desconto: '01', descontos: [{ data_desconto: ate, valor_desconto: centavos(bol.desconto.valor) }] };
	}
	if (bol.protesto && bol.protesto.dias > 0) dado.protesto = { protesto: true, quantidade_dias_protesto: Math.min(99, bol.protesto.dias) };
	if (bol.negativacao && bol.negativacao.dias > 0) dado.negativacao = { negativacao: true, quantidade_dias_negativacao: Math.min(99, bol.negativacao.dias) };
	const corpo = { etapa_processo_boleto: 'efetivacao', beneficiario: { id_beneficiario: idBeneficiario }, dado_boleto: dado };
	if (chavePix) corpo.dados_qrcode = { chave: texto(chavePix) };
	else corpo.codigo_canal_operacao = 'API';
	return corpo;
}

/**
 * Registro da francesinha → evento normalizado (null quando não interessa). Liquidação: valor pago = título + acréscimo
 * − decréscimo; tarifa = pago − líquido lançado (quando o líquido vem menor). Baixa: motivo genérico.
 */
function traduzirMovimento(reg) {
	const nossoNumero = numeroDaApi(reg.nosso_numero);
	if (!nossoNumero) return null;
	const dataOcorrencia = data(reg.data_movimentacao) || data(reg.data_consulta);
	const valorTitulo = numeroValor(reg.valor_titulo);
	const acrescimo = numeroValor(reg.valor_acrescimo);
	const decrescimo = numeroValor(reg.valor_decrescimo);
	if (reg.tipo_movimentacao === 'liquidacoes') {
		const valorPago = r2(valorTitulo + acrescimo - decrescimo);
		const liquido = numeroValor(reg.valor_liquido_lancado);
		if (!dataOcorrencia || !(valorPago > 0)) return null;
		const tarifa = liquido > 0 && liquido < valorPago ? r2(valorPago - liquido) : 0;
		return {
			tipo: 'LIQUIDACAO', chave: `LIQ:${nossoNumero}:${dataOcorrencia}:${valorPago.toFixed(2)}`, nossoNumero, seuNumero: texto(reg.seu_numero),
			dataOcorrencia, dataCredito: dataOcorrencia, valorTitulo, valorPago, juros: acrescimo, desconto: decrescimo, abatimento: 0, tarifa,
			canal: reg.tipo_cobranca === 'bolecode' ? 'Pix' : 'Itaú',
		};
	}
	if (reg.tipo_movimentacao === 'baixas') {
		return { tipo: 'BAIXA', chave: `BX:${nossoNumero}:${dataOcorrencia}`, nossoNumero, seuNumero: texto(reg.seu_numero), dataOcorrencia, dataCredito: dataOcorrencia,
			valorTitulo, valorPago: 0, juros: 0, desconto: 0, abatimento: 0, tarifa: 0, canal: 'Baixa no Itaú' };
	}
	return null;
}

module.exports = {
	codigo: CODIGO, nome: NOME,
	capacidades: { api: true, webhook: false, pix: true, chavePix: true, pdf: false, cnab240: false, credenciais: 'cliente_secreto', alterarValor: true, nossoNumeroBanco: false },
	rotuloNumeroCliente: 'o código do beneficiário no Itaú (agência + conta + dígito da conta, 12 números)',
	// Credenciais que o desktop guarda no tipo de recebimento (copiadas ao ligar a cobrança pelo SAX Web)
	credenciaisDesktop: { clientId: 'CLIENT_ID_ITAU', clientSecret: 'CLIENT_SECRET_ITAU', crt: 'CERTIFICADO_CRT_ITAU', key: 'CERTIFICADO_KEY_ITAU', chavePix: 'CHAVE_PIX_ITAU' },
	CARTEIRA_PADRAO, MAX_NOSSO_NUMERO, modulo10, dac, formatarNossoNumero, lerNossoNumero, numeroDaApi, sugerirNumeroCliente, conferirNumeroCliente, contaDoBeneficiario,
	criarCliente, montarInclusao, traduzirMovimento, erroDaResposta, URLS,
};
