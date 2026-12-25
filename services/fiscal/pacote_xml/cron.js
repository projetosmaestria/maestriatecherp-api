const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');
const envio = require('./envio');

/* Envio automático do pacote mensal de XML: todo dia às 7h20 (Brasília), em cada empresa (envio.js). Só age onde foi ligado. */

let tarefa = null;
let rodando = false;

async function executar() {
	if (rodando) return;
	rodando = true;
	try {
		await bancoEmpresa.paraCadaEmpresa(() => envio.enviarBanco().catch((e) => {
			if (!/doesn't exist|Unknown column/i.test(e.message)) console.error('[Pacote de XML] envio automático:', e.message);
		}));
	} catch (erro) {
		console.error('[Pacote de XML] envio automático:', erro.message || erro);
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
