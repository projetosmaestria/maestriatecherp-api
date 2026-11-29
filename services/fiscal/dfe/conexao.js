const https = require('https');
const constantes = require('./constantes');
const cliente = require('./cliente');
const certificado = require('./certificado');
const configuracao = require('./configuracao');
const logDfe = require('./log');

/*
 * "Testar conexão": abre o certificado (senha, validade, CNPJ) e faz a conexão TLS mútua com cada serviço pedindo só o
 * WSDL (GET ?wsdl) — não consulta documento nem conta para os limites de consumo da SEFAZ. Respeita a trava
 * DFE_LIBERADO (sem ela, só o simulador local responde).
 */

function pedirWsdl(url, cert, { env = process.env, tempoLimiteMs = 15000 } = {}) {
	const alvo = new URL(url);
	const local = cliente.enderecoLocal(url);
	return new Promise((resolve) => {
		const inicio = Date.now();
		const req = https.request({
			hostname: alvo.hostname, port: alvo.port || 443, path: `${alvo.pathname}?wsdl`, method: 'GET', key: cert.chavePem, cert: `${cert.certPem}${cert.cadeiaPem || ''}`,
			rejectUnauthorized: !local, agent: false, minVersion: 'TLSv1.2',
			ca: local || !env.DFE_CA_ARQUIVO ? undefined : [...require('tls').rootCertificates, require('fs').readFileSync(env.DFE_CA_ARQUIVO, 'utf8')],
		}, (res) => {
			res.resume();
			res.on('end', () => resolve({ ok: res.statusCode === 200, status: res.statusCode, duracaoMs: Date.now() - inicio }));
		});
		req.setTimeout(tempoLimiteMs, () => req.destroy(Object.assign(new Error('tempo esgotado'), { code: 'TEMPO' })));
		req.on('error', (e) => resolve({ ok: false, status: 0, erro: e.code === 'TEMPO' ? 'tempo esgotado' : (e.code || e.message), duracaoMs: Date.now() - inicio }));
		req.end();
	});
}

async function testar(c, { usuario = null, env = process.env } = {}) {
	const etapas = [];
	let cert;
	try {
		cert = configuracao.certificadoAberto(c, { env });
		const problemas = certificado.conferir(cert, c.cnpj);
		etapas.push({ etapa: 'Certificado', ok: !problemas.length, mensagem: problemas.length ? problemas.join(' ') : `${cert.titular} (${cert.cnpj}), válido até ${cert.validade.toLocaleDateString('pt-BR')}` });
	} catch (e) {
		etapas.push({ etapa: 'Certificado', ok: false, mensagem: e.message });
		return { ok: false, ambiente: constantes.ROTULOS_AMBIENTE[c.ambiente], etapas };
	}
	const servicos = [['NFE_DIST', 'Distribuição de NF-e'], ['NFE_EVENTO', 'Manifestação de NF-e (Ambiente Nacional)']];
	if (c.consultarCte) servicos.push(['CTE_DIST', 'Distribuição de CT-e']);
	for (const [servico, nome] of servicos) {
		const url = constantes.url(servico, c.ambiente, env);
		if (!cliente.chamadaPermitida(url, env)) {
			etapas.push({ etapa: nome, ok: false, mensagem: 'Chamadas à SEFAZ desligadas neste servidor (DFE_LIBERADO). Só o simulador responde.' });
			continue;
		}
		const r = await pedirWsdl(url, cert, { env });
		await logDfe.registrar({ empresa: c.filial, servico: 'TESTE', ambiente: c.ambiente, statusHttp: r.status, duracaoMs: r.duracaoMs, origem: 'testar', usuario, resumo: r.ok ? `${servico} ok` : `${servico}: ${r.erro || `HTTP ${r.status}`}` });
		etapas.push({ etapa: nome, ok: r.ok, mensagem: r.ok ? `Conectado (${r.duracaoMs} ms).` : `Falhou: ${r.erro || `HTTP ${r.status}`}.` });
	}
	return { ok: etapas.every((e) => e.ok), ambiente: constantes.ROTULOS_AMBIENTE[c.ambiente], etapas };
}

module.exports = { testar, pedirWsdl };
