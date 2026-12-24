const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Regras de imposto programadas: a cada 15 minutos, a partir da meia-noite (Brasília), grava as que chegaram na data de
 * início, em cada empresa. A repetição cobre a API parada na virada do dia. Base sem a tabela: nada a fazer.
 */

let tarefa = null;
let rodando = false;

async function executar() {
	if (rodando) return;
	rodando = true;
	try {
		const alteracoes = require('./index');
		await bancoEmpresa.paraCadaEmpresa(() => alteracoes.aplicarVencidas().catch((e) => {
			if (!alteracoes.semTabela(e)) console.error('[Regras de imposto] alterações programadas:', e.message || e);
		}));
	} catch (erro) {
		console.error('[Regras de imposto] alterações programadas:', erro.message || erro);
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('*/15 * * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	return tarefa;
}

module.exports = { iniciarCron, executar };
