const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Cobrança registrada (só com COBRANCA_BANCARIA_AGENDADO=S; nunca com SAX_SEM_CRON), em cada empresa de ROTINAS_EMPRESAS:
 *   a cada 5 minutos      varredura (registro automático, alterações e baixas a comunicar) + fila de comandos ao banco
 *   de hora em hora, 7h–22h, e às 5h30   conferência das movimentações (liquidações e baixas) e baixa dos títulos
 *                                        (Cresol: às 5h30 todos os boletos em aberto; de hora em hora, os que vencem em até 40 dias)
 * Sem a variável, nada é chamado sozinho (servidores de teste com cópia de bases de clientes): a tela tem
 * "Processar agora" e "Conferir agora" (POST /cobranca_bancaria/rotina).
 */

let tarefas = [];
const rodando = { varredura: false, conferencia: false };

async function executar(conferir, completa = false) {
	const chave = conferir ? 'conferencia' : 'varredura';
	if (rodando[chave]) return;
	rodando[chave] = true;
	try {
		const servico = require('./index');
		const r = await bancoEmpresa.paraCadaEmpresa(() => servico.rotina({ conferir, completa }));
		const total = r.filter(Boolean).reduce((s, x) => s + x.novos + (x.fila ? x.fila.feitos : 0), 0);
		if (total) console.log(`[Cobrança registrada] ${total} boleto(s)/comando(s) enviados ao banco.`);
	} catch (erro) {
		console.error('[Cobrança registrada] Erro na rotina:', erro.message || erro);
	} finally {
		rodando[chave] = false;
	}
}

function iniciarCron() {
	if (tarefas.length || process.env.SAX_SEM_CRON || String(process.env.COBRANCA_BANCARIA_AGENDADO || '').toUpperCase() !== 'S') return null;
	const fuso = { scheduled: true, timezone: 'America/Sao_Paulo' };
	tarefas = [
		cron.schedule('*/5 * * * *', () => executar(false), fuso),
		cron.schedule('0 7-22 * * *', () => executar(true), fuso),
		cron.schedule('30 5 * * *', () => executar(true, true), fuso),
	];
	console.log('[Cobrança registrada] Rotinas registradas: varredura a cada 5 min e conferência de hora em hora.');
	return tarefas;
}

module.exports = { iniciarCron, executar };
