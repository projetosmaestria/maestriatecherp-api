/*
 * SAX PDV, NFC-e em contingência (etapa 7b): a cada 5 minutos, transmite pelo SysNF as NFC-e emitidas sem conexão que
 * ainda não foram autorizadas (P com tpEmis 9), sem depender de a estação estar aberta. O prazo para transmitir é de
 * 24 horas da emissão.
 *
 * SÓ roda com PDV_CONTINGENCIA_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js). As chamadas
 * ao SysNF real ainda exigem SYSNF_LIBERADO=S (services/fiscal/sysnf/cliente.js). Em produção, só UM servidor da API
 * liga o agendamento (a trava da nota, SITUACAO_NFE, evita duas autorizações, mas não duas rotinas).
 */

const TAREFAS = [{ nome: 'transmitir', quando: '*/5 * * * *', rotina: () => require('./contingencia').transmitirPendentes() }];

let agendadas = [];
const ocupado = {};
const ligado = (env = process.env) => env.PDV_CONTINGENCIA_AGENDADO === 'S' && !env.SAX_SEM_CRON;

async function executar(nome, rotina) {
	if (ocupado[nome]) return;
	ocupado[nome] = true;
	try {
		await require('../../../utils/banco_empresa').paraCadaEmpresa(async () => {
			try { await rotina(); } catch (erro) { if (!/doesn't exist/i.test(erro.message)) console.error(`[pdv] contingência ${nome}:`, erro.message); }
		});
	} finally {
		ocupado[nome] = false;
	}
}

function iniciarCron({ tarefas = TAREFAS, env = process.env } = {}) {
	if (agendadas.length || !ligado(env)) return agendadas;
	const cron = require('node-cron');
	agendadas = tarefas.map((t) => cron.schedule(t.quando, () => executar(t.nome, t.rotina), { scheduled: true, timezone: 'America/Sao_Paulo' }));
	console.log('[pdv] transmissão das NFC-e em contingência agendada (a cada 5 minutos)');
	return agendadas;
}

module.exports = { iniciarCron, ligado, executar, TAREFAS };
