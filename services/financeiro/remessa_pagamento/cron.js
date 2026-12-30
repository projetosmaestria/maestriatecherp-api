const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Pagamentos por remessa: de segunda a sexta às 6h30 e às 11h30, em cada empresa (ROTINAS_EMPRESAS), gera a remessa
 * dos títulos prontos de cada convênio ativo (aguardando liberação ou já liberada, conforme o convênio), a de
 * cancelamento dos títulos alterados depois do envio e avisa o Financeiro das pendências. Com demo/sem-cron.js
 * (SAX_SEM_CRON) não roda; a tela chama POST /pagamento_remessa/rotina.
 *
 * Canal API (Sicoob): a cada 10 minutos, das 7h às 21h, envia o que é do dia (PIX e transferência) e pergunta ao banco a
 * situação do que está em andamento. Empresa sem convênio da API só faz uma leitura rápida.
 */

let tarefa = null;
let tarefaApi = null;
let rodando = false;
let rodandoApi = false;

async function executarApi() {
	if (rodandoApi) return;
	rodandoApi = true;
	try {
		await bancoEmpresa.paraCadaEmpresa(() => require('./envio_api').rotina());
	} catch (erro) {
		console.error('[Pagamento pela API] Erro na rotina:', erro.message || erro);
	} finally {
		rodandoApi = false;
	}
}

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
	tarefaApi = cron.schedule('*/10 7-21 * * *', executarApi, { scheduled: true, timezone: 'America/Sao_Paulo' });
	console.log('[Pagamento pela API] Envio e consulta a cada 10 minutos, das 7h às 21h, registrados.');
	return tarefa;
}

module.exports = { iniciarCron, executar, executarApi, tarefas: () => [tarefa, tarefaApi] };
