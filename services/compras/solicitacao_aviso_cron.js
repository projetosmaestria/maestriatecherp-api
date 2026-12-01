const cron = require('node-cron');
const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Solicitações de compra: aviso "atendida pela nota N" (decisão 4 de 13/11/2026, docs/solicitacao_compra/01_situacao_em_compra.md).
 *
 * A nota de entrada é faturada pelo SAX desktop (NF.pas), que não mexe na solicitação; a API reconhece a atendida pelo
 * cálculo (services/compras/solicitacao_situacao.js). Para o solicitante saber, esta rotina roda a cada 10 minutos em cada
 * empresa (ROTINAS_EMPRESAS), acha as solicitações que o cálculo diz "atendida pelo faturamento" e que ainda não estão em
 * principal.solic_compra_aviso, avisa o solicitante no sino (um aviso por solicitante e nota) e grava a linha, para avisar
 * uma vez só. Atendidas há mais de DIAS_AVISO dias (as antigas, na primeira vez que a rotina roda) são gravadas sem aviso
 * (AVISADO = 'N'). Com demo/sem-cron.js (SAX_SEM_CRON) não roda sozinha; executar() pode ser chamada nos testes.
 */

const DIAS_AVISO = 7;
let tarefa = null;
let rodando = false;

/** Uma empresa (dentro do contexto dela): devolve { avisadas, registradas }. */
async function avisarEmpresa({ hoje = null } = {}) {
	const db = require('../../databases/sq_principal');
	const notificacao = require('../../utils/notificacao');
	const situacaoCalc = require('./solicitacao_situacao');
	const filtros = require('../../controllers/compra/solicitacao_compra_filtros');
	await require('./solicitacao_estrutura').garantir();
	const P = bancoEmpresa.prefixo();
	const consultar = (sql, replacements) => db.query(sql, { type: QueryTypes.SELECT, replacements });
	// Só as gravadas W/A (rejeitada nunca é atendida); a subconsulta calcula a situação de todas e fica com as atendidas pela nota
	const de = filtros.SQL.calculada({ ondeP: " AND s.SITUACAO IN ('W', 'A')", ondeS: " AND ss.SITUACAO IN ('W', 'A')" });
	const linhas = await consultar(`
		SELECT u.tipo tipo, u.codigo codigo, u.solicitante solicitante, u.item item, u.descricao descricao, u.nota nota,
		       DATE_FORMAT(u.data_atendimento, '%Y-%m-%d') data_atendimento,
		       IF(u.data_atendimento >= DATE_SUB(COALESCE(:hoje, CURDATE()), INTERVAL ${DIAS_AVISO} DAY), 1, 0) recente
		  FROM ${de} u
		 WHERE u.data_atendimento IS NOT NULL
		   AND NOT EXISTS (SELECT 1 FROM ${P}_principal.solic_compra_aviso a WHERE a.TIPO = u.tipo AND a.SOLICITACAO = u.codigo AND a.EVENTO = 'A')
		 ORDER BY u.data_atendimento, u.codigo
		 LIMIT 2000`, { hoje });
	if (!linhas.length) return { avisadas: 0, registradas: 0 };
	const lista = linhas.map((l) => ({
		...l, codigo: Number(l.codigo), solicitante: Number(l.solicitante) || 0,
		produto: l.tipo === 'S' ? null : Number(l.item), servico: l.tipo === 'S' ? Number(l.item) : null,
	}));
	const recentes = lista.filter((l) => Number(l.recente));
	// Grava primeiro (INSERT IGNORE: outra instância pode ter gravado ao mesmo tempo) e só avisa o que esta gravou
	const gravadas = [];
	for (const l of lista) {
		const [, afetadas] = await db.query(`INSERT IGNORE INTO ${P}_principal.solic_compra_aviso (TIPO, SOLICITACAO, EVENTO, NOTA, DATA_ATENDIMENTO, AVISADO, CRIADO_EM)
			VALUES (:tipo, :codigo, 'A', :nota, :data, :avisado, NOW())`,
		{ replacements: { tipo: l.tipo === 'S' ? 'S' : 'P', codigo: l.codigo, nota: String(l.nota || '').slice(0, 30), data: l.data_atendimento, avisado: Number(l.recente) ? 'S' : 'N' }, type: QueryTypes.INSERT });
		if (afetadas && Number(l.recente)) gravadas.push(l);
	}
	// Um aviso por solicitante e nota
	const porNota = new Map();
	for (const l of gravadas) {
		const k = String(l.nota || '');
		if (!porNota.has(k)) porNota.set(k, []);
		porNota.get(k).push(l);
	}
	let avisadas = 0;
	for (const itens of porNota.values()) {
		for (const a of situacaoCalc.avisos(itens, 'atendida')) {
			try {
				await notificacao.criar(a.usuario, a.dados);
				avisadas++;
			} catch (erro) {
				console.error('[Solicitações de compra] aviso de atendida:', erro.message);
			}
		}
	}
	return { avisadas, registradas: lista.length, recentes: recentes.length };
}

async function executar() {
	if (rodando) return [];
	rodando = true;
	try {
		const r = await bancoEmpresa.paraCadaEmpresa(() => avisarEmpresa().catch((e) => {
			// Base sem as tabelas do desktop envolvidas (ex.: empresa nova): nada a fazer
			if (/doesn't exist|Unknown column/.test(e.message)) return null;
			return Promise.reject(e);
		}));
		const avisadas = r.filter(Boolean).reduce((s, x) => s + x.avisadas, 0);
		if (avisadas) console.log(`[Solicitações de compra] ${avisadas} aviso(s) de atendida pela nota enviados.`);
		return r;
	} catch (erro) {
		console.error('[Solicitações de compra] Erro no aviso de atendidas:', erro.message || erro);
		return [];
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('*/10 * * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	console.log('[Solicitações de compra] Aviso de atendidas pela nota a cada 10 minutos registrado.');
	return tarefa;
}

module.exports = { iniciarCron, executar, avisarEmpresa, DIAS_AVISO };
