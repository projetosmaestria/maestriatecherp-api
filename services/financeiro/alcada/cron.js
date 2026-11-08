const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Aprovação por alçadas: a cada 2 minutos, em cada empresa (ROTINAS_EMPRESAS), inclui os títulos desde a data de
 * corte e (re)monta as cadeias pendentes (título novo do desktop ou da API, título alterado, cadastro da alçada
 * mudado). Com demo/sem-cron.js (SAX_SEM_CRON) não roda; a tela chama POST /alcadas/sincronizar.
 */

let tarefa = null;
let rodando = false;

async function executar() {
	if (rodando) return;
	rodando = true;
	try {
		const motor = require('./motor');
		const resultados = await bancoEmpresa.paraCadaEmpresa(async () => {
			// Base sem o script das alçadas: nada a fazer
			const r = await motor.sincronizar().catch((e) => (/aprovacao_titulo|empresa_parametros|alcada_/.test(e.message) ? null : Promise.reject(e)));
			return r;
		});
		const montados = resultados.filter(Boolean).reduce((s, r) => s + r.montados, 0);
		const erros = resultados.filter(Boolean).flatMap((r) => r.erros);
		if (montados || erros.length) console.log(`[Alçadas] ${montados} cadeia(s) montada(s)${erros.length ? `, ${erros.length} erro(s): ${JSON.stringify(erros.slice(0, 3))}` : ''}.`);
	} catch (erro) {
		console.error('[Alçadas] Erro na sincronização:', erro.message || erro);
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('*/2 * * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	console.log('[Alçadas] Sincronização registrada a cada 2 minutos.');
	return tarefa;
}

module.exports = { iniciarCron, executar };
