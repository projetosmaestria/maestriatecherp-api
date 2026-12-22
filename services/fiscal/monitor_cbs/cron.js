/*
 * Monitor da CBS — e-mail diário às 9h (services/fiscal/monitor_cbs/email.js). Uma rotina por processo da API (não por
 * empresa): liga só com MONITOR_CBS_EMAIL preenchido e nunca com SAX_SEM_CRON. Com várias instâncias da API, preencha
 * MONITOR_CBS_EMAIL em uma só, senão o e-mail sai repetido.
 */

let agendada = null;
let ocupado = false;
const ligado = (env = process.env) => require('./email').ligado(env) && !env.SAX_SEM_CRON;

async function executar() {
	if (ocupado) return null;
	ocupado = true;
	try {
		return await require('./email').enviarDiario();
	} catch (e) {
		console.error('[Monitor CBS] e-mail diário:', e.message);
		return null;
	} finally { ocupado = false; }
}

function iniciarCron({ env = process.env } = {}) {
	if (agendada || !ligado(env)) return agendada;
	agendada = require('node-cron').schedule('0 9 * * *', () => executar(), { scheduled: true, timezone: 'America/Sao_Paulo' });
	console.log('[Monitor CBS] e-mail diário ligado (9h)');
	return agendada;
}

module.exports = { iniciarCron, executar, ligado };
