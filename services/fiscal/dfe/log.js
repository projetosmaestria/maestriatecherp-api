const { QueryTypes } = require('sequelize');

/*
 * Log da comunicação com a SEFAZ (${DB_PREFIX}_xlog.log_dfe): serviço, ambiente, status HTTP, cStat, duração, NSU,
 * quantidade de documentos, origem (rotina, buscar, manifestar, xml, testar), usuário e um resumo do motivo. Nunca grava
 * certificado, senha, XML nem cabeçalhos. Retenção: DFE_LOG_DIAS (padrão 30), limpeza no máximo uma vez por hora por base.
 * Falha no log não derruba a chamada.
 */

const DIAS_RETENCAO = Number(process.env.DFE_LOG_DIAS) || 30;
const limpezas = new Map();

/** Tira do texto o que não pode ir para o log: chaves PEM, base64 longo e XML. */
function mascarar(texto) {
	return String(texto ?? '')
		.replace(/-----BEGIN[\s\S]*?-----END[^-]*-----/g, '[pem]')
		.replace(/<[^>]{0,200}>/g, ' ')
		.replace(/[A-Za-z0-9+/=]{120,}/g, '[base64]')
		.replace(/(senha|password)(["']?\s*[:=]\s*["']?)[^\s,"'&}]+/gi, '$1$2***')
		.replace(/\s{2,}/g, ' ')
		.trim()
		.slice(0, 500);
}

function conexoes() {
	return { db: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

async function registrar(l = {}) {
	try {
		const { db, bancoEmpresa } = conexoes();
		const XLOG = bancoEmpresa.banco('xlog');
		await db.query(`INSERT INTO ${XLOG}.log_dfe (EMPRESA_ID, DATA, SERVICO, AMBIENTE, STATUS_HTTP, CSTAT, DURACAO_MS, ULT_NSU, MAX_NSU, DOCUMENTOS, ORIGEM, USUARIO_ID, RESUMO)
			VALUES (:empresa, NOW(), :servico, :ambiente, :http, :cstat, :duracao, :ult, :max, :docs, :origem, :usuario, :resumo)`, {
			type: QueryTypes.INSERT,
			replacements: {
				empresa: Number(l.empresa) || 0, servico: String(l.servico || '').slice(0, 20), ambiente: Number(l.ambiente) === 1 ? 1 : 2,
				http: Number(l.statusHttp) || 0, cstat: Number(l.cStat) || null, duracao: Math.round(Number(l.duracaoMs) || 0),
				ult: l.ultNsu ? String(l.ultNsu) : null, max: l.maxNsu ? String(l.maxNsu) : null, docs: Number(l.documentos) || 0,
				origem: l.origem ? String(l.origem).slice(0, 20) : null, usuario: Number(l.usuario) || null, resumo: l.resumo ? mascarar(l.resumo) : null,
			},
		});
		const prefixo = bancoEmpresa.prefixo();
		if (Date.now() - (limpezas.get(prefixo) || 0) > 3600000) {
			limpezas.set(prefixo, Date.now());
			await db.query(`DELETE FROM ${XLOG}.log_dfe WHERE DATA < DATE_SUB(NOW(), INTERVAL ${DIAS_RETENCAO} DAY)`, { type: QueryTypes.DELETE });
		}
	} catch (e) {
		console.error('[dfe] log da comunicação:', e.message);
	}
}

/** Consultas por chave (consChNFe) da empresa na última hora (limite de 20 por hora da NT). */
async function consultasPorChaveNaUltimaHora(empresa) {
	const { db, bancoEmpresa } = conexoes();
	const [r] = await db.query(`SELECT COUNT(*) AS n FROM ${bancoEmpresa.banco('xlog')}.log_dfe WHERE EMPRESA_ID = :e AND SERVICO = 'CHAVE_NFE' AND DATA > DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
		{ type: QueryTypes.SELECT, replacements: { e: Number(empresa) || 0 } });
	return Number(r && r.n) || 0;
}

/** Últimas linhas do log da empresa (tela de configuração). */
async function ultimas(empresa, limite = 30) {
	const { db, bancoEmpresa } = conexoes();
	return db.query(`SELECT DATA AS data, SERVICO AS servico, AMBIENTE AS ambiente, STATUS_HTTP AS status_http, CSTAT AS cstat, DURACAO_MS AS duracao_ms,
		ULT_NSU AS ult_nsu, MAX_NSU AS max_nsu, DOCUMENTOS AS documentos, ORIGEM AS origem, RESUMO AS resumo
		FROM ${bancoEmpresa.banco('xlog')}.log_dfe WHERE EMPRESA_ID = :e ORDER BY ID DESC LIMIT ${Math.min(Number(limite) || 30, 200)}`,
	{ type: QueryTypes.SELECT, replacements: { e: Number(empresa) || 0 } });
}

module.exports = { registrar, mascarar, consultasPorChaveNaUltimaHora, ultimas, DIAS_RETENCAO };
