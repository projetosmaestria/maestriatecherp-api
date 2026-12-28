const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * BI > Planejamento estratégico: foto diária dos indicadores, todo dia às 02:20 (Brasília), em cada empresa da
 * instalação (ROTINAS_EMPRESAS). Grava o dia de ontem, que já fechou: o acumulado do mês até ele (foto.js). No dia 1
 * a foto é a do último dia do mês anterior, ou seja, o mês cheio. Se a API estiver parada nessa hora, o dia fica sem
 * foto; o fim de mês que faltar é calculado pelo painel na primeira abertura. Base sem as tabelas do planejamento
 * estratégico: nada a fazer. Com demo/sem-cron.js (SAX_SEM_CRON) não roda sozinha; executar() pode ser chamada à mão.
 */

let tarefa = null;
let rodando = false;

const semEstrutura = (erro) => /doesn't exist|Unknown column/i.test(String((erro && erro.message) || erro));

async function executar() {
	if (rodando) return [];
	rodando = true;
	try {
		const foto = require('./foto');
		const r = await bancoEmpresa.paraCadaEmpresa(() => foto.gravarTodas().catch((erro) => {
			if (!semEstrutura(erro)) console.error('[Planejamento estratégico] Foto diária:', erro.message || erro);
			return [];
		}));
		return r.flat();
	} catch (erro) {
		console.error('[Planejamento estratégico] Foto diária:', erro.message || erro);
		return [];
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('20 2 * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	return tarefa;
}

module.exports = { iniciarCron, executar };
