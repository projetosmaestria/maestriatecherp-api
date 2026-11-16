const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Cartões corporativos: a cada 10 minutos, em cada empresa, traz os títulos novos do contas a pagar com o tipo de
 * pagamento ligado a um cartão (nota de entrada pela web ou pelo desktop, lançamento manual) como compras do cartão
 * (compras.capturar). A tela também captura ao listar e antes de fechar a fatura. Banco sem as tabelas: nada a fazer.
 * Com demo/sem-cron.js (SAX_SEM_CRON) não roda sozinha.
 */

let tarefa = null;
let rodando = false;

async function executar() {
	if (rodando) return;
	rodando = true;
	try {
		const { capturar } = require('./compras');
		await bancoEmpresa.paraCadaEmpresa(() => capturar().catch((e) => {
			if (!/doesn't exist/i.test(e.message)) console.error('[cartao_corporativo] captura:', e.message);
		}));
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('*/10 * * * *', () => executar(), { scheduled: true, timezone: 'America/Sao_Paulo' });
	return tarefa;
}

module.exports = { iniciarCron, executar };
