const crypto = require('crypto');
const { requisicao } = require('../../../financeiro/cobranca_bancaria/http');

/*
 * Cobrança PIX imediata (/cob, padrão da API Pix do BACEN) nos bancos do SAX PDV: Sicredi, Sicoob, Inter e Itaú.
 * Mesmo contrato nos quatro, muda o endereço, o token e alguns cabeçalhos:
 *   PUT   {base}/cob/{txid}  { calendario: { expiracao }, valor: { original }, chave, solicitacaoPagador }  cria
 *   GET   {base}/cob/{txid}                                                                               consulta
 *   PATCH {base}/cob/{txid}  { status: 'REMOVIDA_PELO_USUARIO_RECEBEDOR' }                                 cancela
 * Token OAuth2 client_credentials com TLS mútuo e os escopos cob.read cob.write pix.read (a aplicação do cliente no
 * portal do banco precisa ter a API Pix liberada, além da de boletos).
 *
 * Simulador (demo e testes): PDV_PIX_SIMULADOR_URL no .env troca os endereços dos quatro bancos por
 * {simulador}/{banco}/v2 e {simulador}/{banco}/token. Chamada a banco de verdade segue a trava do cliente HTTP da
 * cobrança (COBRANCA_BANCARIA_LIBERADO=S).
 */

const ESCOPOS = 'cob.read cob.write pix.read';
const TEMPO_TOKEN_MIN = 60;

const BANCOS = {
	SICREDI: {
		nome: 'Sicredi', codigo: '748',
		base: { P: 'https://api-pix.sicredi.com.br/api/v2', T: 'https://api-pix-h.sicredi.com.br/api/v2' },
		token: { P: 'https://api-pix.sicredi.com.br/oauth/token', T: 'https://api-pix-h.sicredi.com.br/oauth/token' },
		// Sicredi: client_id:secret em Basic e os parâmetros na URL (uPixSicredi.pas do desktop)
		pedirToken: (url, conf) => ({
			url: `${url}?grant_type=client_credentials&scope=${encodeURIComponent(ESCOPOS)}`, metodo: 'POST',
			cabecalhos: { Authorization: `Basic ${Buffer.from(`${conf.clientId}:${conf.clientSecret}`).toString('base64')}` }, form: {},
		}),
	},
	SICOOB: {
		nome: 'Sicoob', codigo: '756',
		base: { P: 'https://api.sicoob.com.br/pix/api/v2', T: 'https://sandbox.sicoob.com.br/sicoob/sandbox/pix/api/v2' },
		token: { P: 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token', T: 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token' },
		pedirToken: (url, conf) => ({ url, metodo: 'POST', form: { grant_type: 'client_credentials', client_id: conf.clientId, scope: ESCOPOS } }),
		cabecalhos: (conf) => ({ client_id: conf.clientId || '' }),
	},
	INTER: {
		nome: 'Inter', codigo: '077',
		base: { P: 'https://cdpj.partners.bancointer.com.br/pix/v2', T: 'https://cdpj-sandbox.partners.uatinter.co/pix/v2' },
		token: { P: 'https://cdpj.partners.bancointer.com.br/oauth/v2/token', T: 'https://cdpj-sandbox.partners.uatinter.co/oauth/v2/token' },
		pedirToken: (url, conf) => ({ url, metodo: 'POST', form: { client_id: conf.clientId, client_secret: conf.clientSecret, grant_type: 'client_credentials', scope: ESCOPOS } }),
		cabecalhos: (conf) => (conf.contaCorrente ? { 'x-conta-corrente': String(conf.contaCorrente).replace(/\D/g, '') } : {}),
	},
	ITAU: {
		nome: 'Itaú', codigo: '341',
		base: { P: 'https://secure.api.itau/pix_recebimentos/v2', T: 'https://sandbox.devportal.itau.com.br/itau-ep9-gtw-pix-recebimentos-ext-v2/v2' },
		token: { P: 'https://sts.itau.com.br/api/oauth/token', T: 'https://devportal.itau.com.br/api/jwt' },
		pedirToken: (url, conf) => ({ url, metodo: 'POST', form: { grant_type: 'client_credentials', client_id: conf.clientId, client_secret: conf.clientSecret } }),
		cabecalhos: () => ({ 'x-correlationID': crypto.randomUUID() }),
	},
};

/** Provedor pelo código do banco do convênio (só os que têm a API Pix no SAX PDV). */
const PROVEDOR_DO_BANCO = { 748: 'SICREDI', 756: 'SICOOB', '077': 'INTER', 77: 'INTER', 341: 'ITAU' };

class ErroPix extends Error {
	constructor(status, mensagem, { transitorio = false } = {}) {
		super(mensagem);
		this.status = status;
		this.transitorio = transitorio;
	}
}

function enderecos(provedor, ambiente) {
	const b = BANCOS[provedor];
	const sim = String(process.env.PDV_PIX_SIMULADOR_URL || '').replace(/\/+$/, '');
	if (sim) return { base: `${sim}/${provedor.toLowerCase()}/v2`, token: `${sim}/${provedor.toLowerCase()}/token` };
	const a = ambiente === 'T' ? 'T' : 'P';
	return { base: b.base[a], token: b.token[a] };
}

function motivoDa(r) {
	const j = r.json || {};
	const violacoes = Array.isArray(j.violacoes) ? j.violacoes.map((v) => `${v.propriedade || ''} ${v.razao || ''}`.trim()).join('; ') : '';
	return String(j.detail || j.detalhe || j.title || j.error_description || j.message || j.mensagem || violacoes || (r.corpo || '').slice(0, 200)).trim();
}

/** Devedor da cobrança ({ cpf | cnpj, nome }), só com documento completo e nome; senão null (a cobrança sai sem ele). */
function devedorValido(d) {
	const documento = String((d && d.documento) || '').replace(/\D/g, '');
	const nome = String((d && d.nome) || '').trim().slice(0, 200);
	if (!nome || ![11, 14].includes(documento.length)) return null;
	return { [documento.length === 11 ? 'cpf' : 'cnpj']: documento, nome };
}

const tokens = new Map();

/**
 * Cliente da API Pix de um banco. conf: { provedor, ambiente (P/T), clientId, clientSecret, certPem, chavePem, ca,
 * senha (da chave privada), contaCorrente, chaveCache }.
 */
function criarCliente(conf) {
	const banco = BANCOS[conf.provedor];
	if (!banco) throw new ErroPix(422, `Banco sem PIX dinâmico no MaestriaTech PDV (${conf.provedor}).`);
	const { base, token: urlToken } = enderecos(conf.provedor, conf.ambiente);
	const tls = { cert: conf.certPem || null, key: conf.chavePem || null, ca: conf.ca || null, passphrase: conf.senha || null };
	const chaveToken = `${conf.chaveCache || ''}|${conf.provedor}|${conf.ambiente}|${conf.clientId}`;

	async function token(forcar = false) {
		const guardado = tokens.get(chaveToken);
		if (!forcar && guardado && guardado.validade > Date.now()) return guardado.token;
		if (!conf.clientId) throw new ErroPix(422, `Falta o client_id do PIX do ${banco.nome}.`);
		const r = await requisicao({ ...banco.pedirToken(urlToken, conf), ...tls });
		const j = r.json || {};
		if (r.status !== 200 || !j.access_token) {
			const motivo = motivoDa(r);
			throw new ErroPix(r.status >= 500 ? 502 : 422, `O ${banco.nome} recusou a autenticação do PIX (HTTP ${r.status}${motivo ? `: ${motivo}` : ''}). Confira o client_id, o certificado e se a aplicação tem a API Pix (escopos cob.read, cob.write e pix.read).`,
				{ transitorio: r.status >= 500 || r.status === 429 });
		}
		tokens.set(chaveToken, { token: j.access_token, validade: Date.now() + (Math.max(Number(j.expires_in) || 300, TEMPO_TOKEN_MIN) - 30) * 1000 });
		return j.access_token;
	}

	async function chamar(metodo, caminho, corpo = null) {
		for (let tentativa = 1; tentativa <= 2; tentativa++) {
			let r;
			try {
				r = await requisicao({
					url: `${base}${caminho}`, metodo, corpo,
					cabecalhos: { Authorization: `Bearer ${await token(tentativa === 2)}`, ...(banco.cabecalhos ? banco.cabecalhos(conf) : {}) },
					...tls,
				});
			} catch (e) {
				if (e instanceof ErroPix) throw e;
				throw new ErroPix(e.status || 502, e.message, { transitorio: e.transitorio !== false });
			}
			if (r.status === 401 && tentativa === 1) continue;
			if (r.status >= 200 && r.status < 300) return r.json || {};
			const motivo = motivoDa(r);
			throw new ErroPix(r.status >= 500 || r.status === 429 ? 502 : 422, `${banco.nome}: ${metodo} /cob - HTTP ${r.status}${motivo ? `: ${motivo}` : ''}`,
				{ transitorio: r.status >= 500 || r.status === 429 });
		}
		return {};
	}

	return {
		provedor: conf.provedor,
		nome: banco.nome,
		/** Cria a cobrança imediata. Devolve { txid, status, location, copiaCola, criadaEm }. */
		async criar(txid, { valor, expiracao, chave, solicitacao, devedor }) {
			const j = await chamar('PUT', `/cob/${encodeURIComponent(txid)}`, {
				calendario: { expiracao: Number(expiracao) || 600 },
				valor: { original: Number(valor).toFixed(2) },
				chave,
				...(devedorValido(devedor) ? { devedor: devedorValido(devedor) } : {}),
				...(solicitacao ? { solicitacaoPagador: String(solicitacao).slice(0, 140) } : {}),
			});
			return {
				txid: String(j.txid || txid), status: String(j.status || 'ATIVA'),
				location: String(j.location || (j.loc && j.loc.location) || ''), copiaCola: String(j.pixCopiaECola || ''),
				criadaEm: j.calendario && j.calendario.criacao ? String(j.calendario.criacao) : '',
			};
		},
		/** Consulta: { status, pago, e2eid, valorPago, pagoEm } (o PIX recebido vem em pix[0]). */
		async consultar(txid) {
			return interpretar(await chamar('GET', `/cob/${encodeURIComponent(txid)}`));
		},
		async cancelar(txid) {
			return interpretar(await chamar('PATCH', `/cob/${encodeURIComponent(txid)}`, { status: 'REMOVIDA_PELO_USUARIO_RECEBEDOR' }));
		},
	};
}

/** Situação da cobrança devolvida pelo banco. */
function interpretar(j) {
	const pix = Array.isArray(j && j.pix) && j.pix.length ? j.pix[0] : null;
	const status = String((j && j.status) || '');
	const pago = !!pix || status === 'CONCLUIDA';
	return {
		status: pago ? 'CONCLUIDA' : status || 'ATIVA', pago,
		e2eid: pix ? String(pix.endToEndId || '') : '',
		valorPago: pix ? Math.round(Number(pix.valor) * 100) / 100 : 0,
		pagoEm: pix && pix.horario ? new Date(pix.horario) : null,
	};
}

module.exports = { criarCliente, devedorValido, interpretar, enderecos, BANCOS, PROVEDOR_DO_BANCO, ESCOPOS, ErroPix, _tokens: tokens };
