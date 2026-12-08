const cron = require('node-cron');
const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Tarefas de projeto: avisos de prazo no sino (etapa 2 da gestão de projetos, docs/projetos/gestao_projetos_levantamento.md 2.4).
 *
 * Todo dia às 7h (horário de Brasília), em cada empresa (bancoEmpresa.paraCadaEmpresa), avisa o responsável de cada
 * tarefa ou marco aberto (a fazer, em andamento, impedida, em revisão):
 *   V  vence amanhã     fim previsto = amanhã
 *   A  venceu           fim previsto entre DIAS_ATRASO_AVISO dias atrás e ontem (não avisa os atrasos antigos de uma vez)
 * Cada aviso é gravado em publico.projeto_tarefa_aviso (tarefa, evento, fim previsto) antes de ir para o sino, então
 * a mesma tarefa não é avisada duas vezes pelo mesmo prazo; se o prazo mudar, o novo prazo gera aviso novo.
 * Com demo/sem-cron.js (SAX_SEM_CRON) não roda sozinha; executar() pode ser chamada nos testes.
 */

const DIAS_ATRASO_AVISO = 3;
let tarefa = null;
let rodando = false;

const diaSP = (deslocamento = 0) => {
	const d = new Date(Date.now() + deslocamento * 86400000);
	return d.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
};

/** Uma empresa (dentro do contexto dela): devolve { avisadas }. */
async function avisarEmpresa({ hoje = diaSP() } = {}) {
	const db = require('../../databases/sq_publico');
	const notificacao = require('../../utils/notificacao');
	const PUB = bancoEmpresa.banco('publico');
	const consultar = (sql, replacements) => db.query(sql, { type: QueryTypes.SELECT, replacements });
	// Tarefas de modelos de projeto não têm prazo de verdade: não avisam (etapa 5, decisão 14)
	const semModelos = await require('../../controllers/geral/projeto_filtros').semModelosEm('t.PROJETO_ID');
	const linhas = await consultar(`
		SELECT t.ID id, t.TIPO tipo, t.TITULO titulo, t.RESPONSAVEL_ID responsavel_id, DATE_FORMAT(t.FIM_PREVISTO, '%Y-%m-%d') fim,
		       IF(t.FIM_PREVISTO = DATE_ADD(:hoje, INTERVAL 1 DAY), 'V', 'A') evento, TRIM(p.DESCRICAO) projeto
		  FROM ${PUB}.projeto_tarefa t LEFT JOIN ${PUB}.projeto p ON p.ID_PROJETO = t.PROJETO_ID
		 WHERE t.SITUACAO IN ('A', 'E', 'I', 'R') AND t.RESPONSAVEL_ID > 0${semModelos ? ` AND ${semModelos}` : ''}
		   AND (t.FIM_PREVISTO = DATE_ADD(:hoje, INTERVAL 1 DAY)
		        OR t.FIM_PREVISTO BETWEEN DATE_SUB(:hoje, INTERVAL ${DIAS_ATRASO_AVISO} DAY) AND DATE_SUB(:hoje, INTERVAL 1 DAY))
		 ORDER BY t.FIM_PREVISTO, t.ID
		 LIMIT 5000`, { hoje });
	let avisadas = 0;
	for (const l of linhas) {
		// Grava primeiro (INSERT IGNORE: outra instância pode ter gravado ao mesmo tempo) e só avisa o que esta gravou
		const [, afetadas] = await db.query(`INSERT IGNORE INTO ${PUB}.projeto_tarefa_aviso (TAREFA_ID, EVENTO, REFERENCIA, DATA_HORA) VALUES (:id, :evento, :fim, NOW())`,
			{ replacements: { id: l.id, evento: l.evento, fim: l.fim }, type: QueryTypes.INSERT });
		if (!afetadas) continue;
		const nome = `${l.tipo === 'M' ? 'Marco' : 'Tarefa'} ${l.id} - ${String(l.titulo || '').trim()}`;
		const [a, m, d] = l.fim.split('-');
		try {
			await notificacao.criar(Number(l.responsavel_id), {
				tipo: 'TAREFA',
				titulo: (l.evento === 'V' ? `Vence amanhã: ${nome}` : `Prazo vencido: ${nome}`).slice(0, 150),
				mensagem: `${l.evento === 'V' ? 'O prazo é' : 'O prazo era'} ${d}/${m}/${a}${l.projeto ? ` (projeto ${l.projeto})` : ''}.`,
				link: `project/tasks/view/${l.id}`, registroTabela: 'projeto_tarefa', registroId: l.id,
			});
			avisadas++;
		} catch (erro) {
			console.error('[Tarefas de projeto] aviso de prazo:', erro.message);
		}
	}
	return { avisadas };
}

async function executar() {
	if (rodando) return [];
	rodando = true;
	try {
		const r = await bancoEmpresa.paraCadaEmpresa(() => avisarEmpresa().catch((e) => {
			// Base sem as tabelas das tarefas (script ainda não aplicado): nada a fazer
			if (/doesn't exist|Unknown column/.test(e.message)) return null;
			return Promise.reject(e);
		}));
		const avisadas = r.filter(Boolean).reduce((s, x) => s + x.avisadas, 0);
		if (avisadas) console.log(`[Tarefas de projeto] ${avisadas} aviso(s) de prazo enviados.`);
		return r;
	} catch (erro) {
		console.error('[Tarefas de projeto] Erro nos avisos de prazo:', erro.message || erro);
		return [];
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('0 7 * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	console.log('[Tarefas de projeto] Avisos de prazo todo dia às 7h registrados.');
	return tarefa;
}

module.exports = { iniciarCron, executar, avisarEmpresa, DIAS_ATRASO_AVISO };
