const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Pagamentos por remessa: de segunda a sexta às 6h30 e às 11h30, em cada empresa (ROTINAS_EMPRESAS), gera a remessa
 * dos títulos prontos de cada convênio ativo (aguardando liberação ou já liberada, conforme o convênio), a de
 * cancelamento dos títulos alterados depois do envio e avisa o Financeiro das pendências. Com demo/sem-cron.js
 * (SAX_SEM_CRON) não roda; a tela chama POST /pagamento_remessa/rotina.
 */

let tarefa = null;
let rodando = false;

async function executar() {
	if (rodando) return;
	rodando = true;
	try {
		const servico = require('./index');
		const r = await bancoEmpresa.paraCadaEmpresa(() => servico.rotinaDiaria().catch((e) => (/pagamento_convenio|pagamento_titulo/.test(e.message) ? null : Promise.reject(e))));
		const total = r.filter(Boolean).reduce((s, x) => s + (x.remessas || 0) + (x.cancelamentos || 0), 0);
		if (total) console.log(`[Remessa de pagamento] ${total} remessa(s) gerada(s).`);
	} catch (erro) {
		console.error('[Remessa de pagamento] Erro na rotina:', erro.message || erro);
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('30 6,11 * * 1-5', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	console.log('[Remessa de pagamento] Rotina de segunda a sexta às 6h30 e 11h30 registrada.');
	return tarefa;
}

module.exports = { iniciarCron, executar };
