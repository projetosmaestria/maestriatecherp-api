/*
 * Débitos de CBS — rotinas (só com CBS_AGENDADO=S e nunca com SAX_SEM_CRON; em um servidor da API só), na mesma credencial
 * e com a mesma "busca diária" dos créditos (credito_ibscbs_configuracao.AGENDADO):
 *   - busca: 05:50 (dez minutos depois da dos créditos), lê os documentos emitidos nos últimos 60 dias e pede os débitos;
 *   - conferência: a cada 5 minutos, baixa as buscas que a Receita concluiu;
 *   - lacunas: 07:30, avisa no sino quando a última busca concluída passou de 6 dias;
 *   - DARF (services/fiscal/darf_cbs): os pedidos abertos e o "pago segundo a Receita" na conferência de 5 minutos, e os
 *     alertas de vencimento às 08:00;
 *   - pagamentos de CBS (services/fiscal/pagamento_cbs): busca às 06:00 (pagamentos e recolhimentos, cada um na sua
 *     cota), conferência e recálculo das situações a cada 5 minutos e lacunas às 07:30, só com as tabelas do script;
 *   - lacunas dos créditos (services/fiscal/credito_ibscbs/avisos.js) junto com as dos débitos, às 07:30;
 *   - painel da CBS (services/fiscal/painel_cbs/alertas.js, docs/fiscal/painel_cbs.md), só com o script_painel_cbs.sql:
 *     nova tentativa às 12:00 e às 18:00 das buscas automáticas que falharam hoje (só a API que falhou e com cota);
 *     às 08:00 o fechamento do período (no dia do parâmetro de cada empresa) e o resumo diário de atenção por usuário;
 *     na segunda às 08:00 o crédito travado de cada empresa;
 *   - credencial da CBS (services/fiscal/credencial_cbs, docs/fiscal/credencial_cbs.md), só com o script_credencial_cbs.sql:
 *     às 08:00 o aviso da validade da credencial (15 dias antes) e, na conferência de 5 minutos, o andamento das
 *     validações da integração que nenhum processo está conduzindo.
 * A chamada à Receita ainda exige CBS_LIBERADO=S (credito_ibscbs/cliente.js) e o contrato da Apuração CBS da raiz
 * (credito_ibscbs/licenca.js): raiz sem contrato fica fora das buscas automáticas, da nova tentativa e dos avisos de
 * lacuna, em silêncio. A conferência das solicitações já feitas segue. A busca manual funciona sem esta rotina.
 */

const TAREFAS = [
	{ nome: 'busca', quando: '50 5 * * *', rotina: () => rodadaBusca() },
	{ nome: 'conferencia', quando: '*/5 * * * *', rotina: () => rodadaConferencia() },
	{ nome: 'lacunas', quando: '30 7 * * *', rotina: () => rodadaLacunas() },
	{ nome: 'darf_alertas', quando: '0 8 * * *', rotina: () => require('../darf_cbs/conferencia').rodadaAlertas() },
	{ nome: 'credencial_validade', quando: '0 8 * * *', rotina: () => require('../credencial_cbs/validade').avisar() },
	{ nome: 'pagamentos', quando: '0 6 * * *', rotina: () => rodadaPagamentos() },
	// Painel da CBS: 12:00 e 18:00 (nova tentativa), 08:00 (fechamento e resumo) e segunda 08:00 (crédito travado)
	{ nome: 'painel_nova_tentativa', quando: '0 12,18 * * *', rotina: () => require('../painel_cbs/alertas').novaTentativa() },
	{ nome: 'painel_resumo', quando: '0 8 * * *', rotina: () => require('../painel_cbs/alertas').rodadaManha() },
	{ nome: 'painel_credito_travado', quando: '0 8 * * 1', rotina: () => require('../painel_cbs/alertas').creditoTravado() },
];
let agendadas = [];
const ocupado = {};
const ligado = (env = process.env) => env.CBS_AGENDADO === 'S' && !env.SAX_SEM_CRON;
const dataDe = (dias) => { const d = new Date(Date.now() - dias * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

async function rodadaBusca() {
	const { estrutura } = require('./estrutura');
	if (!(await estrutura()).tabelas) return [];
	const configuracao = require('../credito_ibscbs/configuracao');
	const receita = require('./receita');
	await require('./sincronizacao').sincronizarTudo({ de: dataDe(60), ate: dataDe(0) });
	const resultados = [];
	for (const c of await configuracao.listar(null)) {
		const t = configuracao.paraTela(c);
		if (!t.agendado || !t.possui_credencial) continue;
		if (!(await require('../credito_ibscbs/licenca').contratada(c.base))) { console.log(`[débitos CBS] busca diária pulada: raiz ${c.base} sem contrato da Apuração CBS`); continue; }
		try { resultados.push({ base: c.base, ...(await receita.solicitar(c.base, { origem: 'AUTOMATICA' })) }); } catch (e) {
			resultados.push({ base: c.base, erro: e.message });
			console.error('[débitos CBS] busca diária:', e.message);
			await require('./avisos').avisarQuemConsulta({ tipo: 'AVISO', titulo: 'A busca diária de débitos de CBS falhou', link: receita.LINK, situacao: 'E', mensagem: `CNPJ ${c.base}: ${e.message}` }, { base: c.base }).catch(() => {});
		}
	}
	return resultados;
}

/** Busca diária dos pagamentos e recolhimentos de CBS (as duas APIs, cada uma na sua cota). */
async function rodadaPagamentos() {
	const pagamentos = require('../pagamento_cbs');
	if (!(await pagamentos.estrutura.existe())) return [];
	const configuracao = require('../credito_ibscbs/configuracao');
	const resultados = [];
	for (const c of await configuracao.listar(null)) {
		const t = configuracao.paraTela(c);
		if (!t.agendado || !t.possui_credencial) continue;
		if (!(await require('../credito_ibscbs/licenca').contratada(c.base))) { console.log(`[pagamentos CBS] busca diária pulada: raiz ${c.base} sem contrato da Apuração CBS`); continue; }
		try {
			const r = await pagamentos.receita.solicitar(c.base, { origem: 'AUTOMATICA' });
			resultados.push({ base: c.base, ...r });
			for (const e of r.erros) console.error(`[pagamentos CBS] busca diária (${e.api}):`, e.mensagem);
		} catch (e) {
			resultados.push({ base: c.base, erro: e.message });
			console.error('[pagamentos CBS] busca diária:', e.message);
			await pagamentos.avisos.avisarQuemConsulta({ tipo: 'AVISO', titulo: 'A busca diária de pagamentos de CBS falhou', link: pagamentos.receita.LINK, situacao: 'E', mensagem: `CNPJ ${c.base}: ${e.message}` }, { base: c.base }).catch(() => {});
		}
	}
	return resultados;
}

async function rodadaConferencia() {
	// Validações da integração da CBS (valem mesmo sem as tabelas dos débitos: o passo dos débitos fica PULADO)
	await require('../credencial_cbs/validacao').acompanhar().catch((e) => console.error('[validação CBS] conferência:', e.message));
	const { estrutura } = require('./estrutura');
	if (!(await estrutura()).tabelas) return 0;
	const n = await require('./receita').verificarPendentes();
	// Os pagamentos antes do DARF: o DARF ligado já fica PAGO e sai do "pago pelo saldo"
	const pagamentos = require('../pagamento_cbs');
	if (await pagamentos.estrutura.existe()) {
		await pagamentos.receita.verificarPendentes().catch((e) => console.error('[pagamentos CBS] conferência:', e.message));
		await pagamentos.ligacao.recalcularAbertos().catch((e) => console.error('[pagamentos CBS] situações:', e.message));
	}
	await require('../darf_cbs/conferencia').rodada();
	return n;
}

async function rodadaLacunas() {
	const { estrutura } = require('./estrutura');
	// Créditos primeiro: valem mesmo sem as tabelas dos débitos
	let n = await require('../credito_ibscbs/avisos').avisarLacunas().catch((e) => { console.error('[créditos CBS] lacunas:', e.message); return 0; });
	if (!(await estrutura()).tabelas) return n;
	n += await require('./avisos').avisarLacunas();
	const pagamentos = require('../pagamento_cbs');
	if (!(await pagamentos.estrutura.existe())) return n;
	return n + await pagamentos.avisos.avisarLacunas();
}

async function executar(nome, rotina) {
	if (ocupado[nome]) return;
	ocupado[nome] = true;
	try {
		await require('../../../utils/banco_empresa').paraCadaEmpresa(async () => {
			try { await rotina(); } catch (erro) { console.error(`[débitos CBS] ${nome}:`, erro.message); }
		});
	} finally { ocupado[nome] = false; }
}

function iniciarCron({ tarefas = TAREFAS, env = process.env } = {}) {
	if (agendadas.length || !ligado(env)) return agendadas;
	const cron = require('node-cron');
	agendadas = tarefas.map((t) => cron.schedule(t.quando, () => executar(t.nome, t.rotina), { scheduled: true, timezone: 'America/Sao_Paulo' }));
	console.log(`[débitos CBS] rotinas ligadas: ${tarefas.map((t) => t.nome).join(', ')}`);
	return agendadas;
}

module.exports = { iniciarCron, ligado, executar, rodadaBusca, rodadaConferencia, rodadaLacunas, rodadaPagamentos, TAREFAS };
