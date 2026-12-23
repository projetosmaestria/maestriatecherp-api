const b = require('../baixa/banco');
const cofre = require('../cobranca_bancaria/cofre');
const { requisicao } = require('../cobranca_bancaria/http');
const { ErroLink, T, texto, n, temColuna, BB_SQL } = require('./comum');

/*
 * BB Pay (Banco do Brasil): criação e consulta da solicitação de pagamento, como TIntegracaoBBpay do desktop
 * (_Shared/integracoes/BBpay/uIntegracaoBBpay.pas). Configuração por empresa em principal.integracao_bbpay.
 *
 *   Token      POST {URL_OAUTH}  form grant_type=client_credentials&scope=...   Basic CLIENTID:CLIENTSECRET
 *   Criação    POST {URL}/solicitacoes?gw-dev-app-key={APPKEY}                  Bearer + TLS mútuo (certificado e-CNPJ) → 201
 *   Consulta   GET  {URL}/solicitacoes/{numero}?numeroConvenio=&gw-dev-app-key=
 *
 * Situação (codigoEstadoSolicitacao): 0 aguardando · 1 paga · 800 expirada, 850 abandonada, 900 excluída = CANCELED. Outro
 * código (não previsto no desktop) mantém a situação gravada e devolve um aviso.
 *
 * A especificação do banco não foi consultada (o portal não abre sem conta): os campos e códigos são os que o desktop usa.
 * Falta confirmar com as credenciais de homologação: o código BILLET do boleto, a hora do limite e o cancelamento no banco,
 * que o desktop também não faz (docs/bbpay/README.md).
 *
 * Diferenças em relação ao desktop (correções): telefone do cliente no lugar de um número fixo; validade do link do tipo de
 * recebimento no lugar do vencimento do título (título vencido também gera); valor com juros e desconto da janela; grava o
 * TIPO e o convênio usados e consulta com eles; atualiza só o link consultado, não todos os do título.
 *
 * A chamada ao banco de verdade exige COBRANCA_BANCARIA_LIBERADO=S no .env da API, como a cobrança registrada (http.js).
 */

const FORMAS = { PIX: 'PIX', BOLETO: 'BILLET' };
const SITUACAO = { 0: 'WAITING', 1: 'SUCCESS', 800: 'CANCELED', 850: 'CANCELED', 900: 'CANCELED' };
const ESCOPOS = [
	'checkout.solicitacoes-requisicao', 'checkout.solicitacoes-info', 'checkout.pagamentos-requisicao', 'checkout.pagamentos-info', 'checkout.devolucoes-requisicao',
	'checkout.devolucoes-info', 'checkout.participantes-requisicao', 'checkout.participantes-info', 'checkout.openfinance-requisicao', 'checkout.openfinance-info',
];
const ESCOPOS_OBRIGATORIOS = ESCOPOS.slice(0, 2);
const CAMPO_CRT = 'BBPAY_CERTIFICADO';
const CAMPO_KEY = 'BBPAY_CHAVE';
const ONDE = 'Parâmetros e Configurações > Integrações > BB Pay';
const digitos = (v) => String(v ?? '').replace(/\D/g, '');

/** Configuração da empresa (sem empresa: a primeira ligada). As credenciais ficam nesta camada. */
async function parametros(empresaId) {
	const empresa = n(empresaId);
	const [l] = await b.consultar(`SELECT * FROM ${b.PRI()}.integracao_bbpay ${empresa > 0 ? 'WHERE EMPRESA_ID = :empresa' : ''} ORDER BY (ATIVO = 'S') DESC, ID DESC LIMIT 1`, { empresa }).catch(() => []);
	if (!l || (empresa > 0 && n(l.EMPRESA_ID) !== empresa)) return null;
	const validade = l.CERTIFICADO_VALIDADE ? new Date(l.CERTIFICADO_VALIDADE) : null;
	return {
		id: n(l.ID), empresa: n(l.EMPRESA_ID), ativo: l.ATIVO === 'S' ? 'S' : 'N', url_token: texto(l.URL_OAUTH), url: texto(l.URL).replace(/\/+$/, ''), app_key: texto(l.APPKEY),
		client_id: texto(l.CLIENTID), client_secret: texto(l.CLIENTSECRET), escopos: texto(l.SCOPE).split(/[\s,;]+/).filter(Boolean), carta: n(l.CARTA_COBRANCA_ID),
		certificado_cifrado: l.CERTIFICADO_CIFRADO || null, chave_cifrada: l.CERTIFICADO_CHAVE_CIFRADA || null, titular: texto(l.CERTIFICADO_TITULAR), documento: texto(l.CERTIFICADO_DOCUMENTO),
		validade: validade && !Number.isNaN(validade.getTime()) ? validade : null,
	};
}

/** O que falta para usar a integração ('' quando está completa). */
function falta(p, agora = new Date()) {
	const campos = [['url_token', 'a URL do token'], ['url', 'a URL da API'], ['app_key', 'a App Key'], ['client_id', 'o Client ID'], ['client_secret', 'o Client Secret']].filter(([c]) => !p[c]).map(([, nome]) => nome);
	if (!p.certificado_cifrado || !p.chave_cifrada) campos.push('o certificado (.crt e .key)');
	if (campos.length) return `Falta informar ${campos.join(', ')} do BB Pay (${ONDE}).`;
	if (p.validade && p.validade < agora) return `O certificado do BB Pay venceu em ${p.validade.toLocaleDateString('pt-BR')}: envie o novo em ${ONDE}.`;
	return '';
}

/** Certificado e chave abertos (PEM). */
function certificado(p) {
	try {
		return { cert: cofre.decifrar(CAMPO_CRT, p.empresa, p.certificado_cifrado), key: cofre.decifrar(CAMPO_KEY, p.empresa, p.chave_cifrada) };
	} catch (e) {
		throw new ErroLink(e.status === 503 ? 503 : 409, e.status === 503 ? e.message : `O certificado do BB Pay não pôde ser aberto (chave de criptografia diferente): envie os arquivos de novo em ${ONDE}.`);
	}
}

/** Motivo do erro na resposta: { codigo, mensagem | memsagem } ou uma lista em erros/errors. */
function motivoDoErro(json, bruto = '') {
	const lista = json && (json.erros || json.errors);
	const d = (Array.isArray(lista) && lista[0]) || json || {};
	const m = d.mensagem || d.memsagem || d.textoMensagem || d.message || d.error_description || d.error || String(bruto || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
	const t = (typeof m === 'string' ? m : JSON.stringify(m)).slice(0, 250);
	const codigo = d.codigo || d.code || '';
	return t ? `: ${t}${codigo ? ` (código ${codigo})` : ''}` : '';
}

/** Nada das credenciais nem do endereço com a App Key chega à mensagem de erro. */
function limpar(mensagem, p) {
	return [p.client_secret, p.client_id, p.app_key].filter((s) => s && s.length > 3).reduce((m, s) => m.split(s).join('***'), String(mensagem));
}

async function chamar(p, opcoes) {
	try {
		return await requisicao(opcoes);
	} catch (e) {
		const erro = new ErroLink(e.status || 502, `BB Pay: ${limpar(e.message, p)}`);
		erro.demorou = !!(e.tempoEsgotado || (e.detalhes && e.detalhes.tempoEsgotado));
		throw erro;
	}
}

// Token por empresa e credencial, reaproveitado até um minuto antes de vencer
const tokens = new Map();
async function token(p, { forcar = false } = {}) {
	const chave = `${b.PRI()}|${p.empresa}|${p.url_token}|${p.client_id}|${p.escopos.join(' ')}`;
	const guardado = tokens.get(chave);
	if (!forcar && guardado && guardado.segredo === p.client_secret && guardado.ate > Date.now()) return guardado.token;
	const r = await chamar(p, {
		url: p.url_token, metodo: 'POST', form: { grant_type: 'client_credentials', scope: (p.escopos.length ? p.escopos : ESCOPOS_OBRIGATORIOS).join(' ') },
		cabecalhos: { Authorization: `Basic ${Buffer.from(`${p.client_id}:${p.client_secret}`).toString('base64')}` },
	});
	const acesso = r.json && texto(r.json.access_token);
	if (r.status < 200 || r.status > 299 || !acesso) {
		throw new ErroLink(502, `O Banco do Brasil recusou a autenticação do BB Pay (HTTP ${r.status})${limpar(motivoDoErro(r.json, r.corpo), p)}. Confira o Client ID, o Client Secret e os escopos em ${ONDE}.`);
	}
	tokens.set(chave, { token: acesso, segredo: p.client_secret, ate: Date.now() + (Math.max(n(r.json.expires_in), 60) - 60) * 1000 });
	return acesso;
}

/** Chamada à API com token e certificado; token recusado é renovado uma vez. */
async function api(p, metodo, caminho, { query = {}, corpo = null } = {}) {
	const pem = certificado(p);
	const busca = new URLSearchParams({ ...query, 'gw-dev-app-key': p.app_key }).toString();
	for (let tentativa = 1; ; tentativa++) {
		const r = await chamar(p, { url: `${p.url}${caminho}?${busca}`, metodo, corpo, cabecalhos: { Authorization: `Bearer ${await token(p, { forcar: tentativa > 1 })}` }, ...pem });
		if (r.status === 401 && tentativa === 1) continue;
		if (r.status < 200 || r.status > 299) {
			const erro = new ErroLink(502, `O BB Pay respondeu ${r.status}${limpar(motivoDoErro(r.json, r.corpo), p)}`);
			erro.statusBanco = r.status;
			throw erro;
		}
		if (!r.json) throw new ErroLink(502, 'O BB Pay respondeu sem os dados da solicitação.');
		return r.json;
	}
}

// -------------------------------------------------------------------------------------------------- criação

const dois = (v) => String(v).padStart(2, '0');
const dataLocal = (d) => `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;

/**
 * Até quando o link vale: em dias, o fim do dia (gravado como o desktop, "AAAA-MM-DDT23:59:59Z"); em minutos, o instante
 * exato em UTC. Devolve { timestamp, data }.
 */
function limite(validade, unidade, agora = new Date()) {
	if (unidade === 'MINUTO') {
		const fim = new Date(agora.getTime() + validade * 60000);
		return { timestamp: `${fim.toISOString().slice(0, 19)}Z`, data: dataLocal(fim) };
	}
	const fim = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + validade);
	return { timestamp: `${dataLocal(fim)}T23:59:59Z`, data: dataLocal(fim) };
}

/** DDD e número de um telefone brasileiro (null quando incompleto). */
function telefone(valor) {
	const d = digitos(valor).replace(/^0+/, '').replace(/^55(?=\d{10,11}$)/, '');
	return d.length === 10 || d.length === 11 ? { ddd: Number(d.slice(0, 2)), numero: Number(d.slice(2)) } : null;
}

/** Corpo da criação (o do desktop, com as correções do cabeçalho). O devedor só vai com o endereço, como no desktop. */
function montarCorpo({ convenio, valor, descricao, cliente, endereco, formas, validade, unidade }, agora = new Date()) {
	const ate = limite(validade, unidade, agora);
	const devedor = {};
	const documento = digitos(cliente.documento);
	const e = endereco || {};
	if (texto(e.logradouro)) {
		const fone = telefone(cliente.celular);
		Object.assign(devedor, {
			tipoDocumento: documento.length === 14 ? 2 : 1, numeroDocumento: documento, cep: digitos(e.cep), endereco: `${texto(e.logradouro)},${texto(e.numero)}`,
			bairro: texto(e.bairro), cidade: texto(e.cidade), uf: texto(e.estado), email: texto(cliente.email),
			...(fone ? { dddTelefone: fone.ddd, telefone: fone.numero } : {}), cpfRepresentanteEmpresa: documento,
		});
	}
	return {
		geral: {
			numeroConvenio: convenio, timestampLimiteSolicitacao: ate.timestamp, pagamentoUnico: true, valorSolicitacao: valor,
			codigoConciliacaoSolicitacao: 'cobrancas Openfinance', descricaoSolicitacao: descricao, urlCallback: '',
		},
		devedor,
		vencimento: { data: ate.data, multaValorFixo: 0, jurosPercentual: 0, descontos: [] },
		formasPagamento: formas.map((f) => ({ codigoTipoPagamento: FORMAS[f], quantidadeParcelas: 1 })),
	};
}

/** Lê a solicitação devolvida pelo banco (sem banco de dados). `status` null = código que o SAX não conhece. */
function interpretar(j) {
	const d = j || {};
	const pix = d.informacoesPix || {};
	const boleto = d.informacoesBoleto || {};
	const estado = d.codigoEstadoSolicitacao;
	return {
		numero: digitos(d.numeroSolicitacao), url: texto(d.urlSolicitacao), estado: estado === undefined || estado === null ? null : Number(estado),
		status: estado === undefined || estado === null ? null : SITUACAO[Number(estado)] || null,
		copia_cola: texto(pix.textoQrCode), txid: texto(pix.txId), linha_digitavel: texto(boleto.linhaDigitavel), codigo_barras: texto(boleto.textoCodigoBarras),
	};
}

/** Cria a solicitação. Devolve o que interpretar() leu; sem número ou endereço, 502. */
async function criar(p, dados) {
	const r = interpretar(await api(p, 'POST', '/solicitacoes', { corpo: montarCorpo(dados) }));
	if (!n(r.numero) || !r.url) throw new ErroLink(502, 'O BB Pay não devolveu o número e o endereço da solicitação.');
	return r;
}

// ------------------------------------------------------------------------------------------------- consulta

/** Convênio do link: o gravado na geração; link do desktop, o do tipo de recebimento do título ou da empresa. */
async function convenioDoLink(link) {
	if (n(link.convenio) > 0) return n(link.convenio);
	const [l] = await b.consultar(`SELECT T.BBPAY_CONVENIO AS convenio FROM ${b.FIN()}.tip_rece T LEFT JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = :titulo
		WHERE T.BBPAY = 'S' AND T.BBPAY_CONVENIO > 0 AND (T.CODIGO = R.TIPO_RECEBIMENTO OR T.FILIAL = :empresa)
		ORDER BY (T.CODIGO = R.TIPO_RECEBIMENTO) DESC, T.CODIGO LIMIT 1`, { titulo: n(link.ct_receb_id), empresa: n(link.empresa_id) }).catch(() => []);
	return n(l && l.convenio);
}

/** Consulta a solicitação e grava a situação no link. Devolve { status, anterior, mudou, metodo, aviso }. */
async function consultar(link) {
	const p = await parametros(link.empresa_id);
	if (!p) throw new ErroLink(409, `O BB Pay não está configurado para a empresa deste link (${ONDE}).`);
	const incompleta = falta(p);
	if (incompleta) throw new ErroLink(409, incompleta);
	const convenio = await convenioDoLink(link);
	if (!convenio) throw new ErroLink(409, 'O convênio do BB Pay deste link não foi encontrado no tipo de recebimento (Financeiro > Tipo de Pag./Receb., cartão "BB Pay").');
	const lido = interpretar(await api(p, 'GET', `/solicitacoes/${n(link.solicitacao_id)}`, { query: { numeroConvenio: convenio } }));
	if (lido.numero && Number(lido.numero) !== n(link.solicitacao_id)) throw new ErroLink(502, 'O BB Pay respondeu com outra solicitação. A situação não foi alterada.');
	const status = lido.status || link.status;
	const mudou = status !== link.status;
	const campos = { STATUS: status };
	if (!link.texto_qrcode && lido.copia_cola) campos.TEXTO_QRCODE = lido.copia_cola;
	if (!link.linha_digitavel && lido.linha_digitavel) Object.assign(campos, { LINHA_DIGITAVEL: lido.linha_digitavel, CODIGO_BARRAS: lido.codigo_barras });
	if (mudou || Object.keys(campos).length > 1) {
		await b.executar(`UPDATE ${T.link()} SET ${Object.keys(campos).map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :id`, { ...campos, id: link.id });
	}
	return {
		status, anterior: link.status, mudou, metodo: link.metodo,
		aviso: lido.status ? '' : `O BB Pay devolveu uma situação que o MaestriaTech não conhece (${lido.estado === null ? 'sem código' : `código ${lido.estado}`}). O link continua como estava.`,
	};
}

/** Testa o acesso sem criar nada: pede um token novo (a App Key, o convênio e o certificado só são conferidos ao gerar). */
async function testar(p) {
	await token(p, { forcar: true });
	return true;
}

/** Base com as colunas do BB Pay no SAX Web (script_bbpay.sql). */
const temEstrutura = () => temColuna('ct_receb_linkpagamento', 'NUMERO_CONVENIO');

module.exports = {
	parametros, falta, certificado, token, criar, consultar, testar, temEstrutura, montarCorpo, interpretar, limite, telefone, motivoDoErro, convenioDoLink,
	ESCOPOS, ESCOPOS_OBRIGATORIOS, CAMPO_CRT, CAMPO_KEY, ONDE, BB_SQL, _tokens: tokens,
};
