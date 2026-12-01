/*
 * Documentos fiscais recebidos — rotinas agendadas:
 *   - consulta: de hora em hora (minuto 7), por empresa processada pela web com o agendamento ligado, certificado e sem a
 *     Qive ativa: distribuição da NF-e e, com "consultar CT-e" ligado, a do CT-e. As regras da NT (1 h depois do 137 ou
 *     de ultNSU = maxNSU, 656 respeitado) ficam em distribuicao.consultar: empresa ainda na espera é pulada em silêncio;
 *   - avisos: todo dia às 07:30, prazos da manifestação e vencimento do certificado (avisos.js).
 *
 * SÓ rodam com DFE_AGENDADO=S no ambiente da API e nunca com SAX_SEM_CRON (demo/sem-cron.js). As chamadas para fora da
 * máquina ainda exigem DFE_LIBERADO=S (cliente.js). Em produção, só UM servidor da API liga DFE_AGENDADO (a trava por
 * empresa no banco evita duas consultas ao mesmo tempo, mas não duas rotinas a cada hora).
 */

const TAREFAS = [
	{ nome: 'consulta', quando: '7 * * * *', rotina: () => rodadaConsulta() },
	{ nome: 'avisos', quando: '30 7 * * *', rotina: () => rodadaAvisos() },
];

let agendadas = [];
const ocupado = {};
const ligado = (env = process.env) => env.DFE_AGENDADO === 'S' && !env.SAX_SEM_CRON;

/** Uma rodada de consulta na empresa atual (bancoEmpresa). Devolve os resultados por empresa. */
async function rodadaConsulta({ agora = new Date() } = {}) {
	const configuracao = require('./configuracao');
	const distribuicao = require('./distribuicao');
	const regras = require('./regras');
	const resultados = [];
	for (const c of await configuracao.empresasAgendadas()) {
		for (const tipo of c.consultarCte ? ['NFE', 'CTE'] : ['NFE']) {
			const atual = await configuracao.ler(c.filial);
			if (!regras.podeConsultar(tipo === 'NFE' ? atual.nfe : atual.cte, agora).pode) continue;
			try {
				resultados.push({ empresa: c.filial, ...(await distribuicao.consultar(atual, tipo, { origem: 'rotina' })) });
			} catch (e) {
				resultados.push({ empresa: c.filial, tipo, erro: e.message });
				console.error(`[dfe] consulta ${tipo} da empresa ${c.filial}:`, e.message);
			}
		}
	}
	return resultados;
}

async function rodadaAvisos({ agora = new Date() } = {}) {
	const configuracao = require('./configuracao');
	const avisos = require('./avisos');
	if (!await configuracao.bancoAtualizado()) return { prazos: 0, certificados: 0 };
	let prazos = 0;
	let certificados = 0;
	for (const c of await configuracao.listar()) {
		try {
			if (c.certificado && await avisos.avisarCertificado(c, { agora })) certificados += 1;
			if (c.processadoPor === 'WEB' && !c.qiveAtiva) prazos += await avisos.avisarPrazos(c, { agora });
		} catch (e) {
			console.error(`[dfe] avisos da empresa ${c.filial}:`, e.message);
		}
	}
	return { prazos, certificados };
}

async function executar(nome, rotina) {
	if (ocupado[nome]) return;
	ocupado[nome] = true;
	try {
		await require('../../../utils/banco_empresa').paraCadaEmpresa(async () => {
			try { await rotina(); } catch (erro) { console.error(`[dfe] ${nome}:`, erro.message); }
		});
	} finally {
		ocupado[nome] = false;
	}
}

function iniciarCron({ tarefas = TAREFAS, env = process.env } = {}) {
	if (agendadas.length || !ligado(env)) return agendadas;
	const cron = require('node-cron');
	agendadas = tarefas.map((t) => cron.schedule(t.quando, () => executar(t.nome, t.rotina), { scheduled: true, timezone: 'America/Sao_Paulo' }));
	console.log(`[dfe] rotinas agendadas ligadas: ${tarefas.map((t) => t.nome).join(', ')}`);
	return agendadas;
}

module.exports = { iniciarCron, ligado, executar, rodadaConsulta, rodadaAvisos, TAREFAS };
