const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Avaliação de fornecedores: rotinas em cada empresa com a avaliação ligada (ROTINAS_EMPRESAS).
 *   - a cada 10 minutos: coleta os pedidos com nota de entrada cadastrada (pelo SAX desktop ou pela web) ou conferência
 *     encerrada na última hora e recalcula o mês corrente desses fornecedores;
 *   - às 02:30: coleta tudo desde o início (tira recebimento de nota cancelada) e recalcula o mês corrente de todos
 *     (e, no dia 1, fecha o mês anterior);
 *   - às 07:15: avisa no sino os documentos de homologação que vencem ou venceram (homologacao.avisarVencimentos).
 * Com demo/sem-cron.js (SAX_SEM_CRON) não roda sozinha.
 */

let tarefas = [];
let rodando = false;
const pad2 = (x) => String(x).padStart(2, '0');
const dataHora = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

async function incremental() {
	const coleta = require('./coleta');
	const calculo = require('./calculo');
	const desde = dataHora(new Date(Date.now() - 60 * 60 * 1000));
	const r = await coleta.coletar({ alteradosDesde: desde });
	if (r.fornecedores.length) await calculo.fechar({ fornecedores: r.fornecedores });
	return r;
}

async function noturno(hoje = new Date()) {
	const coleta = require('./coleta');
	const calculo = require('./calculo');
	// Coleta completa (também tira da avaliação os pedidos cuja nota foi cancelada)
	await coleta.coletar({});
	if (hoje.getDate() === 1) {
		const d = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
		await calculo.fechar({ periodo: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}` });
	}
	return calculo.fechar({});
}

async function executar(rotina) {
	if (rodando) return;
	rodando = true;
	try {
		await bancoEmpresa.paraCadaEmpresa(() => rotina().catch((e) => console.error('[avaliacao_fornecedor] rotina:', e.message)));
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefas.length || process.env.SAX_SEM_CRON) return tarefas;
	tarefas = [
		cron.schedule('*/10 * * * *', () => executar(incremental), { scheduled: true, timezone: 'America/Sao_Paulo' }),
		cron.schedule('30 2 * * *', () => executar(() => noturno()), { scheduled: true, timezone: 'America/Sao_Paulo' }),
		cron.schedule('15 7 * * *', () => executar(() => require('./homologacao').avisarVencimentos()), { scheduled: true, timezone: 'America/Sao_Paulo' }),
	];
	return tarefas;
}

module.exports = { iniciarCron, incremental, noturno };
