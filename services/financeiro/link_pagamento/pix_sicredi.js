const fs = require('fs');
const path = require('path');
const https = require('https');
const b = require('../baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { ErroLink, T, texto, n } = require('./comum');

/*
 * PIX Sicredi do link de pagamento (uLinkPagamentoPixSicredi.pas, uCobrancaPix.pas e uPixSicredi.pas do desktop):
 * a cobrança fica em financeiro.conta_receber_pix (PIX_ID do link) e a consulta vai à API Pix V2 do Sicredi:
 *   POST {base}/oauth/token?grant_type=client_credentials&scope=cob.read cob.write pix.read   (Basic client_id:secret, mTLS)
 *   GET  {base}/api/v2/cob/{txid}                                                               (Bearer)
 *   base: https://api-pix.sicredi.com.br (produção) ou https://api-pix-h.sicredi.com.br (homologação)
 * Dados de acesso no tipo de recebimento da cobrança (tip_rece, colunas PIX_SICREDI_*). O certificado, a chave privada e a
 * cadeia CA são caminhos de arquivo PEM da máquina do desktop: a API usa o mesmo caminho quando ele existe no servidor da
 * API, o conteúdo PEM quando a coluna já traz o certificado, ou o arquivo de mesmo nome na pasta configurada em
 * PIX_SICREDI_CERTIFICADOS (.env, também por empresa: EMPRESA_<PREFIXO>_PIX_SICREDI_CERTIFICADOS). Sem o certificado, a
 * situação vem da última consulta gravada na cobrança (o serviço de integração do desktop consulta as cobranças ativas).
 *
 * Situação do link: CONCLUIDA = SUCCESS, ATIVA = WAITING, removida/expirada = CANCELED (statusDoLink).
 */

const PREFIXO_API = '/api/v2';
const TEMPO_LIMITE_MS = 30000;
const ESCOPO = 'cob.read%20cob.write%20pix.read';
const tokens = bancoEmpresa.porEmpresa(() => ({}));

const statusDoLink = (statusCobranca) => (statusCobranca === 'CONCLUIDA' ? 'SUCCESS' : statusCobranca === 'ATIVA' ? 'WAITING' : 'CANCELED');

async function lerCobranca(t, pixId, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT ID AS id, IFNULL(CONTA_RECEBER_ID, 0) AS titulo, TRIM(TRANSACTION_ID) AS txid, PIX_STATUS AS status, PIX_VALOR AS valor,
			PIX_VALOR_PAGO AS valor_pago, DATE_FORMAT(PIX_DATA_EXPIRACAO, '%Y-%m-%d %H:%i:%s') AS expira_em, DATE_FORMAT(PIX_DATA_PAGAMENTO, '%Y-%m-%d %H:%i:%s') AS pago_em,
			DATE_FORMAT(PIX_DATA_ULTIMA_CONSULTA, '%Y-%m-%d %H:%i:%s') AS ultima_consulta, IFNULL(PIX_BAIXADO, 'N') AS baixado, IFNULL(PIX_TIPO_RECEBIMENTO_ID, 0) AS tipo_recebimento,
			URL AS location, EMV AS copia_cola
		FROM ${T.pix()} WHERE ID = :id AND PIX_TIPO = 'COBRANCA' ${travar ? 'FOR UPDATE' : ''}`, { id: n(pixId) }, t);
	return c ? { ...c, txid: texto(c.txid), location: texto(c.location), copia_cola: texto(c.copia_cola), baixado: c.baixado === 'S', valor: b.r2(c.valor) } : null;
}

/** Conteúdo PEM de um caminho do desktop (ou do próprio texto PEM). null quando não está acessível na API. */
function lerPem(valor) {
	const v = texto(valor);
	if (!v) return null;
	if (v.includes('-----BEGIN')) return Buffer.from(v);
	const pasta = texto(bancoEmpresa.config('PIX_SICREDI_CERTIFICADOS'));
	const candidatos = [v];
	if (pasta) candidatos.push(path.join(pasta, path.basename(v.replace(/\\/g, '/'))));
	for (const c of candidatos) {
		try {
			if (fs.existsSync(c) && fs.statSync(c).isFile()) return fs.readFileSync(c);
		} catch (e) { /* sem acesso: tenta o próximo */ }
	}
	return null;
}

/** Configuração do PIX Sicredi do tipo de recebimento, com o certificado lido (ou o motivo de não poder consultar). */
async function configuracao(tipoRecebimento) {
	const [l] = await b.consultar(`SELECT * FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, { c: n(tipoRecebimento) });
	if (!l || l.PIX_SICREDI_CLIENT_ID === undefined) return { ok: false, motivo: 'O tipo de recebimento da cobrança não tem os dados do PIX Sicredi.' };
	const conf = {
		homologacao: texto(l.PIX_SICREDI_HOMOLOGACAO) !== 'N', clientId: texto(l.PIX_SICREDI_CLIENT_ID), clientSecret: texto(l.PIX_SICREDI_CLIENT_SECRET),
		senha: texto(l.PIX_SICREDI_SENHA_CHAVE) || undefined, cert: lerPem(l.PIX_SICREDI_CERTIFICADO), key: lerPem(l.PIX_SICREDI_CHAVE_PRIVADA),
		ca: texto(l.PIX_SICREDI_CA) ? lerPem(l.PIX_SICREDI_CA) : null, tipo: n(tipoRecebimento),
	};
	if (!conf.clientId || !conf.clientSecret) return { ok: false, motivo: 'Client ID ou Client Secret do PIX Sicredi não informado no tipo de recebimento.' };
	if (!conf.cert || !conf.key) {
		return { ok: false, motivo: 'O certificado do PIX Sicredi fica na máquina do MaestriaTech desktop e não está acessível no servidor da API (configure PIX_SICREDI_CERTIFICADOS com a pasta dos arquivos PEM).' };
	}
	return { ok: true, ...conf };
}

function requisicao(conf, metodo, caminho, { cabecalhos = {}, corpo = null } = {}) {
	const base = conf.homologacao ? 'api-pix-h.sicredi.com.br' : 'api-pix.sicredi.com.br';
	return new Promise((resolve, reject) => {
		const req = https.request({
			host: base, path: caminho, method: metodo, headers: cabecalhos, cert: conf.cert, key: conf.key, passphrase: conf.senha,
			ca: conf.ca || undefined, rejectUnauthorized: !!conf.ca, timeout: TEMPO_LIMITE_MS, minVersion: 'TLSv1.2',
		}, (res) => {
			const partes = [];
			res.on('data', (p) => partes.push(p));
			res.on('end', () => resolve({ status: res.statusCode, corpo: Buffer.concat(partes).toString('utf8') }));
		});
		req.on('timeout', () => req.destroy(new Error('tempo esgotado')));
		req.on('error', (erro) => reject(new ErroLink(502, `PIX Sicredi indisponível: ${erro.code || erro.message}`)));
		if (corpo) req.write(corpo);
		req.end();
	});
}

async function token(conf, forcar) {
	const cache = tokens();
	const chave = `${conf.tipo}|${conf.homologacao ? 'h' : 'p'}`;
	const guardado = cache[chave];
	if (!forcar && guardado && guardado.validade > Date.now()) return guardado.token;
	const basic = Buffer.from(`${conf.clientId}:${conf.clientSecret}`).toString('base64');
	const r = await requisicao(conf, 'POST', `/oauth/token?grant_type=client_credentials&scope=${ESCOPO}`, {
		cabecalhos: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': 0 },
	});
	let dados = {};
	try { dados = JSON.parse(r.corpo || '{}'); } catch (e) { dados = {}; }
	if (r.status !== 200 || !dados.access_token) throw new ErroLink(502, `Falha ao obter o token do PIX Sicredi (HTTP ${r.status}).`);
	cache[chave] = { token: dados.access_token, validade: Date.now() + (Math.max(Number(dados.expires_in) || 300, 120) - 60) * 1000 };
	return dados.access_token;
}

/** GET /cob/{txid} com uma nova tentativa quando o token é recusado. Devolve o JSON da cobrança. */
async function consultarCobranca(conf, txid) {
	for (let tentativa = 1; tentativa <= 2; tentativa++) {
		const r = await requisicao(conf, 'GET', `${PREFIXO_API}/cob/${encodeURIComponent(txid)}`, {
			cabecalhos: { Authorization: `Bearer ${await token(conf, tentativa === 2)}`, 'Content-Type': 'application/json' },
		});
		if (r.status === 401 && tentativa === 1) continue;
		if (r.status !== 200) throw new ErroLink(502, `GET /cob/${txid} - HTTP ${r.status}: ${String(r.corpo).slice(0, 200)}`);
		return JSON.parse(r.corpo || '{}');
	}
	return {};
}

/** Lê a resposta da cobrança (lerCobranca do desktop, sem banco). */
function interpretar(json, cobranca, agora = new Date()) {
	const pix = Array.isArray(json && json.pix) && json.pix.length ? json.pix[0] : null;
	const pago = !!pix || (json && json.status) === 'CONCLUIDA';
	let status;
	if (pago) status = 'CONCLUIDA';
	else if (['REMOVIDA_PELO_USUARIO_RECEBEDOR', 'REMOVIDA_PELO_PSP'].includes(json && json.status)) status = json.status;
	else if (cobranca.expira_em && agora > new Date(cobranca.expira_em.replace(' ', 'T'))) status = 'EXPIRADA';
	else status = 'ATIVA';
	return {
		status, pago, e2eid: pix ? String(pix.endToEndId || '') : '', valor_pago: pix ? b.r2(pix.valor) : 0,
		pago_em: pix && pix.horario ? String(pix.horario).slice(0, 19).replace('T', ' ') : '',
	};
}

/**
 * Atualiza a cobrança no Sicredi (só a ativa vai ao banco) e a situação do link (TLinkPagamentoPixSicredi.consultar).
 * Devolve { status, anterior, mudou, consultado, aviso, cobranca }.
 */
async function consultar(link) {
	const cobranca = await lerCobranca(null, link.pix_id);
	// Cobrança não encontrada: o link é cancelado e pode ser gerado outro
	if (!cobranca) {
		if (link.status !== 'CANCELED') await b.executar(`UPDATE ${T.link()} SET STATUS = 'CANCELED', METODO = 'PIX' WHERE ID = :id`, { id: link.id });
		return { status: 'CANCELED', anterior: link.status, mudou: link.status !== 'CANCELED', consultado: false, aviso: 'Cobrança PIX não encontrada.' };
	}
	let aviso = '';
	let consultado = false;
	if (cobranca.status === 'ATIVA') {
		const conf = await configuracao(cobranca.tipo_recebimento);
		if (!conf.ok) {
			aviso = `${conf.motivo} Situação conforme a última consulta do serviço de integração${cobranca.ultima_consulta ? ` (${b.dataBr(cobranca.ultima_consulta)} ${cobranca.ultima_consulta.slice(11, 16)})` : ''}.`;
		} else {
			try {
				const lido = interpretar(await consultarCobranca(conf, cobranca.txid), cobranca);
				const sets = ['PIX_STATUS = :status', 'PIX_DATA_ULTIMA_CONSULTA = NOW()', "PIX_MENSAGEM_ERRO = ''"];
				const repl = { id: cobranca.id, status: lido.status };
				if (lido.pago) {
					sets.push('PIX_E2EID = :e2eid', 'PIX_VALOR_PAGO = :pago', 'PIX_DATA_PAGAMENTO = :pagoEm');
					Object.assign(repl, { e2eid: lido.e2eid.slice(0, 40), pago: lido.valor_pago > 0 ? lido.valor_pago : cobranca.valor, pagoEm: lido.pago_em || b.agora().data + ' ' + b.agora().hora });
				}
				await b.executar(`UPDATE ${T.pix()} SET ${sets.join(', ')} WHERE ID = :id`, repl);
				cobranca.status = lido.status;
				consultado = true;
			} catch (erro) {
				await b.executar(`UPDATE ${T.pix()} SET PIX_MENSAGEM_ERRO = :msg, PIX_DATA_ULTIMA_CONSULTA = NOW() WHERE ID = :id`, { id: cobranca.id, msg: String(erro.message).slice(0, 500) });
				aviso = `Não foi possível consultar o PIX no Sicredi: ${erro.message}`;
			}
		}
	}
	const status = statusDoLink(cobranca.status);
	const mudou = status !== link.status;
	if (mudou) await b.executar(`UPDATE ${T.link()} SET STATUS = :status, METODO = 'PIX' WHERE ID = :id`, { status, id: link.id });
	return { status, anterior: link.status, mudou, consultado, aviso, cobranca };
}

/** Depois da efetivação o link tem o título: grava o mesmo título na cobrança Pix (sincronizarVinculo). */
async function sincronizarVinculo(t, linkId) {
	const [l] = await b.consultar(`SELECT PIX_ID AS pix, CT_RECEB_ID AS titulo FROM ${T.link()} WHERE ID = :id AND PIX_ID IS NOT NULL`, { id: n(linkId) }, t);
	if (l && n(l.titulo) > 0) {
		await b.executar(`UPDATE ${T.pix()} SET CONTA_RECEBER_ID = :titulo WHERE ID = :pix AND PIX_TIPO = 'COBRANCA' AND CONTA_RECEBER_ID IS NULL`, { titulo: n(l.titulo), pix: n(l.pix) }, t);
	}
}

/** Marca a cobrança como baixada (o título foi baixado com este Pix). */
function marcarBaixada(t, pixId) {
	return b.executar(`UPDATE ${T.pix()} SET PIX_BAIXADO = 'S', PIX_DATA_BAIXA = NOW() WHERE ID = :id`, { id: n(pixId) }, t);
}

module.exports = { consultar, lerCobranca, sincronizarVinculo, marcarBaixada, statusDoLink, interpretar, lerPem, configuracao };
