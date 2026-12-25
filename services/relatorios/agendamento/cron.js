/*
 * Envio agendado de Meus relatórios: a cada minuto, em cada empresa de ROTINAS_EMPRESAS, manda o que está na hora
 * (envio.js). Só com RELATORIOS_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js). Ligue num
 * servidor só por empresa; a fila tem trava, então dois servidores não enviam em dobro.
 */

let agendada = null;
let ocupado = false;
const ligado = (env = process.env) => env.RELATORIOS_AGENDADO === 'S' && !env.SAX_SEM_CRON;

async function executar() {
	if (ocupado) return;
	ocupado = true;
	try {
		await require('../../../utils/banco_empresa').paraCadaEmpresa(async () => {
			try { await require('./envio').processar(); } catch (erro) {
				// Base sem as tabelas (script ainda não aplicado): nada a enviar
				if (!/doesn't exist/i.test(erro.message)) console.error('[Meus relatórios] envio agendado:', erro.message);
			}
		});
	} finally {
		ocupado = false;
	}
}

function iniciarCron({ env = process.env } = {}) {
	if (agendada || !ligado(env)) return agendada;
	agendada = require('node-cron').schedule('* * * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	console.log('[Meus relatórios] Envio agendado por e-mail ligado (a cada minuto).');
	return agendada;
}

module.exports = { iniciarCron, ligado, executar };
