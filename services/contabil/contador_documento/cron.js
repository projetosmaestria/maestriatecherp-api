const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');
const avisos = require('./avisos');

/* Documentos com o contador: aviso de validade, todo dia às 7h30 (horário de Brasília), em cada empresa. Base sem as tabelas: nada a fazer. */

let tarefa = null;
let rodando = false;

async function executar() {
	if (rodando) return;
	rodando = true;
	try {
		await bancoEmpresa.paraCadaEmpresa(() => avisos.validades().catch((e) => {
			if (!/doesn't exist|Unknown column/i.test(e.message)) console.error('[Documentos do contador] aviso de validade:', e.message);
		}));
	} catch (erro) {
		console.error('[Documentos do contador] aviso de validade:', erro.message || erro);
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('30 7 * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	return tarefa;
}

module.exports = { iniciarCron, executar };
