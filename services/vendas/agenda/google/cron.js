const cron = require('node-cron');
const bancoEmpresa = require('../../../../utils/banco_empresa');
const S = require('./seguranca');

/*
 * Agenda > Google Agenda: sincronização a cada 5 minutos de todas as contas conectadas (pega também o que foi
 * mudado pelo desktop, que não avisa a API). Só com GOOGLE_AGENDA_AGENDADO=S e a ligação configurada no .env
 * (seguranca.js); com várias empresas na mesma API, roda nas de ROTINAS_EMPRESAS (bancoEmpresa.paraCadaEmpresa).
 * Com demo/sem-cron.js não roda sozinha; executar() pode ser chamada nos testes.
 */

let tarefa = null;
let rodando = false;

async function executar() {
	if (rodando) return [];
	rodando = true;
	try {
		const servico = require('./servico');
		return await bancoEmpresa.paraCadaEmpresa(() => servico.sincronizarEmpresa().catch((e) => {
			console.error('[Google Agenda] rotina:', e.message || e);
			return null;
		}));
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON || !S.config().agendado) return tarefa;
	if (S.pendencias().length) {
		console.log(`[Google Agenda] Sincronização agendada não iniciada: falta ${S.pendencias().join(', ')}.`);
		return null;
	}
	tarefa = cron.schedule('*/5 * * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	console.log('[Google Agenda] Sincronização a cada 5 minutos registrada.');
	return tarefa;
}

module.exports = { iniciarCron, executar };
