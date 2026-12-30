const https = require('https');
const http = require('http');
const { ErroCobranca } = require('./comum');

/*
 * Cliente HTTP dos bancos: TLS mútuo com o certificado A1 do beneficiário (PEM), JSON, tempo limite e limite de
 * chamadas por segundo (cada banco informa o seu; o Sicoob aceita 2 inclusões por segundo). Endereço http:// só é
 * aceito em localhost (simuladores do ambiente demo e dos testes).
 *
 * Segurança: chamada a um banco de verdade só com COBRANCA_BANCARIA_LIBERADO=S no .env da API (os servidores de
 * teste têm cópia de bases de clientes com credenciais reais: sem a liberação, só o simulador responde). O pagamento a
 * fornecedores tem a sua própria chave (`liberacao`: PAGAMENTO_BANCARIO_LIBERADO): liberar os boletos não libera pagar.
 */

const TEMPO_LIMITE_MS = Number(process.env.COBRANCA_TEMPO_LIMITE_MS) || 30000;
const local = (host) => /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(host);

function liberado(url, variavel = 'COBRANCA_BANCARIA_LIBERADO') {
	const u = new URL(url);
	if (local(u.hostname)) return true;
	return String(process.env[variavel] || '').toUpperCase() === 'S';
}

// Limite de chamadas: intervalo mínimo entre chamadas da mesma chave (ex.: "756|incluir|<convênio>")
const ultimas = new Map();
async function aguardarVez(chave, porSegundo) {
	if (!chave || !(porSegundo > 0)) return;
	const intervalo = Math.ceil(1000 / porSegundo);
	const agora = Date.now();
	const proxima = Math.max(agora, (ultimas.get(chave) || 0) + intervalo);
	ultimas.set(chave, proxima);
	if (proxima > agora) await new Promise((r) => setTimeout(r, proxima - agora));
}

/**
 * requisicao({ url, metodo, cabecalhos, corpo (objeto → JSON | string), form (objeto → x-www-form-urlencoded),
 *              cert, key, ca, passphrase, limite: { chave, porSegundo } })
 * Devolve { status, corpo (texto), json (ou null), cabecalhos }. Falha de rede: ErroCobranca 502 com transitorio = true.
 */
async function requisicao({ url, metodo = 'GET', cabecalhos = {}, corpo = null, form = null, cert = null, key = null, ca = null, passphrase = null, limite = null, liberacao = 'COBRANCA_BANCARIA_LIBERADO' }) {
	if (!liberado(url, liberacao)) {
		throw new ErroCobranca(503, `As chamadas ao banco estão desligadas neste servidor (${liberacao}). Use o simulador ou fale com o suporte da MaestriaTech.`, { transitorio: false });
	}
	await aguardarVez(limite && limite.chave, limite && limite.porSegundo);
	const u = new URL(url);
	let dados = null;
	const h = { Accept: 'application/json', ...cabecalhos };
	if (form) {
		dados = new URLSearchParams(Object.entries(form).filter(([, v]) => v !== undefined && v !== null)).toString();
		h['Content-Type'] = 'application/x-www-form-urlencoded';
	} else if (corpo !== null && corpo !== undefined) {
		dados = typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
		h['Content-Type'] = 'application/json';
	}
	if (dados !== null) h['Content-Length'] = Buffer.byteLength(dados);
	const modulo = u.protocol === 'http:' ? http : https;
	if (u.protocol === 'http:' && !local(u.hostname)) throw new ErroCobranca(422, 'Endereço do banco sem HTTPS.');
	return new Promise((resolve, reject) => {
		const req = modulo.request({
			host: u.hostname, port: u.port || undefined, path: `${u.pathname}${u.search}`, method: metodo, headers: h,
			...(u.protocol === 'https:' ? { cert: cert || undefined, key: key || undefined, ca: ca || undefined, passphrase: passphrase || undefined, minVersion: 'TLSv1.2' } : {}),
			timeout: TEMPO_LIMITE_MS,
		}, (res) => {
			const partes = [];
			res.on('data', (p) => partes.push(p));
			res.on('end', () => {
				const textoCorpo = Buffer.concat(partes).toString('utf8');
				let json = null;
				try { json = textoCorpo ? JSON.parse(textoCorpo) : null; } catch (e) { json = null; }
				resolve({ status: res.statusCode, corpo: textoCorpo, json, cabecalhos: res.headers });
			});
		});
		req.on('timeout', () => req.destroy(Object.assign(new Error('tempo esgotado'), { code: 'ETIMEDOUT' })));
		req.on('error', (erro) => reject(new ErroCobranca(502, `Banco indisponível (${erro.code || erro.message}).`, { transitorio: true, tempoEsgotado: erro.code === 'ETIMEDOUT', codigoRede: erro.code || '' })));
		if (dados !== null) req.write(dados);
		req.end();
	});
}

module.exports = { requisicao, liberado, aguardarVez };
