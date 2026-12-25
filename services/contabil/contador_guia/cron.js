const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');
const avisos = require('./avisos');

/* Guias e impostos: aviso de vencimento, todo dia às 7h20 (horário de Brasília), em cada empresa. Base sem as tabelas: nada a fazer. */

let tarefa = null;
let rodando = false;

async function executar() {
	if (rodando) return;
	rodando = true;
	try {
		await bancoEmpresa.paraCadaEmpresa(() => avisos.vencimentos().catch((e) => {
			if (!/doesn't exist|Unknown column/i.test(e.message)) console.error('[Guias e impostos] aviso de vencimento:', e.message);
		}));
	} catch (erro) {
		console.error('[Guias e impostos] aviso de vencimento:', erro.message || erro);
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('20 7 * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	return tarefa;
}

module.exports = { iniciarCron, executar };
