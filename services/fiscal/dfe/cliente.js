const https = require('https');
const tls = require('tls');
const fs = require('fs');
const logDfe = require('./log');

/*
 * Cliente HTTPS dos serviços da SEFAZ com TLS mútuo (o certificado A1 da empresa como certificado de cliente).
 *
 * Segurança:
 *   DFE_LIBERADO=S   libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, NENHUMA chamada sai da
 *                    máquina: desenvolvimento, testes e o demo só falam com o simulador (demo/sefaz_dfe_simulado.js).
 *   DFE_CA_ARQUIVO   arquivo PEM com a cadeia ICP-Brasil dos servidores da SEFAZ (o Node não traz essas raízes). Sem ela,
 *                    a conexão com a SEFAZ real falha na conferência do certificado do servidor (nunca é desligada).
 *   No simulador local o certificado do servidor é autoassinado: só para 127.0.0.1/localhost a conferência é dispensada.
 *   Certificado, senha e XML nunca vão para o log nem para as mensagens de erro.
 *
 * Repetição: só a distribuição (consulta, sem efeito) é repetida uma vez em erro de rede ou 5xx; evento nunca é repetido
 * aqui (o reenvio de um evento já registrado volta 573 e é tratado em manifestacao.js).
 */

const TEMPO_LIMITE_MS = Number(process.env.DFE_TEMPO_LIMITE_MS) || 30000;

class ErroSefaz extends Error {
	constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const chamadaPermitida = (url, env = process.env) => enderecoLocal(url) || env.DFE_LIBERADO === 'S';

let caCache = null;
function autoridades(env = process.env) {
	if (!env.DFE_CA_ARQUIVO) return undefined;
	if (!caCache || caCache.arquivo !== env.DFE_CA_ARQUIVO) {
		caCache = { arquivo: env.DFE_CA_ARQUIVO, lista: [...tls.rootCertificates, fs.readFileSync(env.DFE_CA_ARQUIVO, 'utf8')] };
	}
	return caCache.lista;
}

/** POST SOAP cru. Devolve { status, texto, duracaoMs } ou lança ErroSefaz { rede: true }. */
function postar(url, corpo, acao, { certificado, tempoLimiteMs = TEMPO_LIMITE_MS, env = process.env, requisitar = https.request } = {}) {
	const alvo = new URL(url);
	const local = enderecoLocal(url);
	return new Promise((resolve, reject) => {
		const inicio = Date.now();
		const req = requisitar({
			protocol: alvo.protocol, hostname: alvo.hostname, port: alvo.port || 443, path: `${alvo.pathname}${alvo.search}`, method: 'POST',
			key: certificado.chavePem, cert: `${certificado.certPem}${certificado.cadeiaPem || ''}`,
			ca: local ? undefined : autoridades(env), rejectUnauthorized: !local, minVersion: 'TLSv1.2', agent: false,
			headers: { 'Content-Type': `application/soap+xml; charset=utf-8; action="${acao}"`, 'Content-Length': Buffer.byteLength(corpo) },
		}, (res) => {
			const partes = [];
			res.on('data', (p) => partes.push(p));
			res.on('end', () => resolve({ status: res.statusCode, texto: Buffer.concat(partes).toString('utf8'), duracaoMs: Date.now() - inicio }));
			res.on('error', (e) => reject(new ErroSefaz(`a conexão com a SEFAZ caiu (${e.code || e.message})`, { rede: true, duracaoMs: Date.now() - inicio })));
		});
		req.setTimeout(tempoLimiteMs, () => req.destroy(Object.assign(new Error('tempo esgotado'), { code: 'TEMPO_ESGOTADO' })));
		req.on('error', (e) => {
			const motivo = e.code === 'TEMPO_ESGOTADO' ? 'tempo esgotado'
				: /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|unable to get/i.test(`${e.code} ${e.message}`) ? 'o certificado do servidor da SEFAZ não foi reconhecido (configure DFE_CA_ARQUIVO com a cadeia ICP-Brasil)'
					: (e.code || e.message || 'erro de rede');
			reject(new ErroSefaz(`não foi possível falar com a SEFAZ (${motivo})`, { rede: true, duracaoMs: Date.now() - inicio }));
		});
		req.end(corpo);
	});
}

/**
 * Chamada a um serviço: confere a trava, envia, registra no log e devolve o texto da resposta.
 * opcoes: { servico, empresa, ambiente, origem, usuario, certificado, repetir, ler (fn texto → { cStat, ultNSU, maxNSU, documentos, resumo }) }
 */
async function chamar(url, corpo, acao, opcoes = {}) {
	const env = opcoes.env || process.env;
	const registrar = opcoes.registrarLog || logDfe.registrar;
	if (!url) throw new ErroSefaz('O endereço do serviço da SEFAZ não está configurado para este ambiente.', { configuracao: true });
	if (!chamadaPermitida(url, env)) {
		throw new ErroSefaz('As chamadas à SEFAZ estão desligadas neste servidor (falta liberar no servidor da API: DFE_LIBERADO=S). Só o simulador responde.', { desligado: true });
	}
	const base = { empresa: opcoes.empresa, servico: opcoes.servico, ambiente: opcoes.ambiente, origem: opcoes.origem, usuario: opcoes.usuario };
	const tentativas = opcoes.repetir ? 2 : 1;
	for (let tentativa = 1; ; tentativa += 1) {
		let r;
		try {
			r = await postar(url, corpo, acao, { certificado: opcoes.certificado, env, requisitar: opcoes.requisitar, tempoLimiteMs: opcoes.tempoLimiteMs });
		} catch (e) {
			await registrar({ ...base, statusHttp: 0, duracaoMs: e.duracaoMs, resumo: e.message });
			if (tentativa < tentativas) continue;
			throw e;
		}
		if (r.status >= 500 && tentativa < tentativas && !/<\w*:?Fault/.test(r.texto)) {
			await registrar({ ...base, statusHttp: r.status, duracaoMs: r.duracaoMs, resumo: `HTTP ${r.status}` });
			continue;
		}
		let resumo = {};
		try { resumo = opcoes.ler ? opcoes.ler(r.texto) || {} : {}; } catch (e) { resumo = { resumo: e.message }; }
		await registrar({ ...base, statusHttp: r.status, duracaoMs: r.duracaoMs, ...resumo });
		if (r.status === 403 || r.status === 401) throw new ErroSefaz('a SEFAZ recusou o certificado da empresa (confira se é um e-CNPJ A1 válido e da empresa)', { status: r.status });
		if (r.status >= 400 && !/<\w*:?Envelope/.test(r.texto)) throw new ErroSefaz(`a SEFAZ respondeu HTTP ${r.status}`, { status: r.status });
		return r.texto;
	}
}

module.exports = { chamar, postar, chamadaPermitida, enderecoLocal, ErroSefaz, TEMPO_LIMITE_MS };
