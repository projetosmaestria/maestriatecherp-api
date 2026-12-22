/*
 * Créditos de CBS/IBS — rotinas (só com CBS_AGENDADO=S e nunca com SAX_SEM_CRON; em um servidor da API só):
 *   - busca: 05:40, lê as notas dos últimos 60 dias e pede os créditos das empresas com a busca diária ligada;
 *   - conferência: a cada 5 minutos, baixa as buscas que a Receita concluiu.
 * A falha da busca diária avisa quem consulta os créditos (1052.01); a busca parada há mais de 6 dias é avisada pela
 * rotina de lacunas dos débitos (debito_cbs/cron.js, 07:30), com os demais alertas da CBS.
 * A chamada à Receita ainda exige CBS_LIBERADO=S (cliente.js) e o contrato da Apuração CBS da raiz (licenca.js): raiz
 * sem contrato é pulada em silêncio (sem aviso no sino). A busca manual funciona sem esta rotina.
 */

const TAREFAS = [
	{ nome: 'busca', quando: '40 5 * * *', rotina: () => rodadaBusca() },
	{ nome: 'conferencia', quando: '*/5 * * * *', rotina: () => rodadaConferencia() },
];
let agendadas = [];
const ocupado = {};
const ligado = (env = process.env) => env.CBS_AGENDADO === 'S' && !env.SAX_SEM_CRON;
const dataDe = (dias) => { const d = new Date(Date.now() - dias * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

async function rodadaBusca() {
	const { estrutura } = require('./estrutura');
	if (!(await estrutura()).tabelas) return [];
	const configuracao = require('./configuracao');
	await require('./sincronizacao').sincronizarTudo({ de: dataDe(60), ate: dataDe(0) });
	const resultados = [];
	for (const c of await configuracao.listar(null)) {
		const t = configuracao.paraTela(c);
		if (!t.agendado || !t.possui_credencial) continue;
		if (!(await require('./licenca').contratada(c.base))) { console.log(`[créditos CBS] busca diária pulada: raiz ${c.base} sem contrato da Apuração CBS`); continue; }
		try { resultados.push({ base: c.base, ...(await require('./receita').solicitar(c.base, { origem: 'AUTOMATICA' })) }); } catch (e) {
			resultados.push({ base: c.base, erro: e.message });
			console.error('[créditos CBS] busca diária:', e.message);
			// Como nos débitos: quem consulta os créditos (1052.01) fica sabendo da falha na hora (painel da CBS, decisão 6)
			await require('./avisos').avisarQuemConsulta({ tipo: 'AVISO', titulo: 'A busca diária de créditos de CBS falhou', link: require('./avisos').LINK, situacao: 'E', mensagem: `CNPJ ${c.base}: ${e.message}` }, { base: c.base }).catch(() => {});
		}
	}
	return resultados;
}

async function rodadaConferencia() {
	const { estrutura } = require('./estrutura');
	if (!(await estrutura()).tabelas) return 0;
	return require('./receita').verificarPendentes();
}

async function executar(nome, rotina) {
	if (ocupado[nome]) return;
	ocupado[nome] = true;
	try {
		await require('../../../utils/banco_empresa').paraCadaEmpresa(async () => {
			try { await rotina(); } catch (erro) { console.error(`[créditos CBS] ${nome}:`, erro.message); }
		});
	} finally { ocupado[nome] = false; }
}

function iniciarCron({ tarefas = TAREFAS, env = process.env } = {}) {
	if (agendadas.length || !ligado(env)) return agendadas;
	const cron = require('node-cron');
	agendadas = tarefas.map((t) => cron.schedule(t.quando, () => executar(t.nome, t.rotina), { scheduled: true, timezone: 'America/Sao_Paulo' }));
	console.log(`[créditos CBS] rotinas ligadas: ${tarefas.map((t) => t.nome).join(', ')}`);
	return agendadas;
}

module.exports = { iniciarCron, ligado, executar, rodadaBusca, rodadaConferencia, TAREFAS };
