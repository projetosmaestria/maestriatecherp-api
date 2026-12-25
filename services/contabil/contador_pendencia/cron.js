const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');
const avisos = require('./avisos');

/* Pendências com o contador: aviso de prazo, todo dia às 7h25 (horário de Brasília), em cada empresa. Base sem as tabelas: nada a fazer. */

let tarefa = null;
let rodando = false;

async function executar() {
	if (rodando) return;
	rodando = true;
	try {
		await bancoEmpresa.paraCadaEmpresa(() => avisos.prazos().catch((e) => {
			if (!/doesn't exist|Unknown column/i.test(e.message)) console.error('[Pendências do contador] aviso de prazo:', e.message);
		}));
	} catch (erro) {
		console.error('[Pendências do contador] aviso de prazo:', erro.message || erro);
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('25 7 * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	return tarefa;
}

module.exports = { iniciarCron, executar };
