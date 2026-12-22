const nodemailer = require('nodemailer');
const empresasXkey = require('../../geral/empresa_cnpj');
const monitor = require('./monitor');

/*
 * E-mail diário do Monitor da CBS (decisão 9): às 9h, para MONITOR_CBS_EMAIL (vazio = desligado), só quando houver
 * empresa em "Ação da Xkey" (ou que não pôde ser lida) ou instabilidade da Receita. Sem chamado automático.
 *
 * - Empresas: sem login não há a lista do Acesso restrito; vale a lista das rotinas agendadas desta API
 *   (ROTINAS_EMPRESAS, a mesma de utils/banco_empresa.paraCadaEmpresa), com o nome da consulta do CNPJ na Xkey. Com
 *   MULTI_EMPRESA=N, a empresa do banco.
 * - Envio por nodemailer com o servidor de e-mail da Xkey: MONITOR_CBS_SMTP_HOST, MONITOR_CBS_SMTP_PORTA (587),
 *   MONITOR_CBS_SMTP_USUARIO, MONITOR_CBS_SMTP_SENHA e MONITOR_CBS_SMTP_REMETENTE (sem ele, o usuário). Sem o host, o
 *   e-mail não sai (aviso no log). As outras contas de e-mail do projeto (utils/email_financeiro.js...) são de cada
 *   empresa cliente e não servem para um aviso interno da Xkey.
 */

const destinatarios = (env = process.env) => String(env.MONITOR_CBS_EMAIL || '').split(/[;,]/).map((s) => s.trim()).filter(Boolean);
const ligado = (env = process.env) => destinatarios(env).length > 0;

/** Lista das empresas do e-mail: ROTINAS_EMPRESAS (nome vem da consulta do CNPJ, na leitura). */
function listaDasRotinas(env = process.env) {
	const cnpjs = [...new Set(String(env.ROTINAS_EMPRESAS || '').split(',').map((c) => empresasXkey.normalizarCnpj(c)).filter(Boolean))];
	return cnpjs.map((cnpj) => ({ cnpj, nome: '', servidor_proprio: false }));
}

const escapar = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cnpjFmt = (c) => (/^\d{14}$/.test(String(c || '')) ? String(c).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : String(c || ''));

/** Assunto e corpo do e-mail (null quando não há o que avisar). m: resultado de monitor.montar. */
function mensagem(m) {
	const acao = (m.empresas || []).filter((e) => e.situacao === 'ACAO_XKEY' || e.situacao === 'ERRO');
	const instab = m.instabilidade || [];
	if (!acao.length && !instab.length) return null;
	const partes = [];
	if (instab.length) partes.push(`instabilidade da Receita (${instab.map((i) => i.rotulo).join(', ')})`);
	if (acao.length) partes.push(`${acao.length} empresa(s) com ação da MaestriaTech`);
	const assunto = `Monitor da CBS: ${partes.join(' e ')}`;
	const texto = [
		`Monitor da CBS — ${m.gerado_em}`, '',
		...instab.map((i) => `Instabilidade da Receita na API de ${i.rotulo}: falhou hoje em ${i.empresas} de ${i.total} empresa(s) monitorada(s).`),
		...(instab.length ? [''] : []),
		...(acao.length ? ['Ação da MaestriaTech:'] : []),
		...acao.map((e) => `- ${e.nome} (${cnpjFmt(e.cnpj)}${e.prefixo ? `, ${e.prefixo}` : ''}): ${(e.motivos || []).join('; ')}`),
		'', 'Detalhes no Monitor da CBS (tela do Acesso restrito).',
	].join('\n');
	const html = `<p><b>Monitor da CBS</b> — ${escapar(m.gerado_em)}</p>`
		+ instab.map((i) => `<p style="color:#9a3412"><b>Instabilidade da Receita na API de ${escapar(i.rotulo)}</b>: falhou hoje em ${i.empresas} de ${i.total} empresa(s) monitorada(s).</p>`).join('')
		+ (acao.length ? `<p><b>Ação da MaestriaTech</b></p><table cellpadding="4" style="border-collapse:collapse" border="1"><tr><th>Empresa</th><th>CNPJ</th><th>Prefixo</th><th>Motivos</th></tr>${
			acao.map((e) => `<tr><td>${escapar(e.nome)}</td><td>${escapar(cnpjFmt(e.cnpj))}</td><td>${escapar(e.prefixo || '')}</td><td>${(e.motivos || []).map(escapar).join('<br>')}</td></tr>`).join('')}</table>` : '')
		+ '<p>Detalhes no Monitor da CBS (tela do Acesso restrito).</p>';
	return { assunto, texto, html, empresas: acao.length, instabilidade: instab.length };
}

function transporte(env = process.env) {
	if (!env.MONITOR_CBS_SMTP_HOST) return null;
	const porta = Number(env.MONITOR_CBS_SMTP_PORTA) || 587;
	return {
		config: {
			host: env.MONITOR_CBS_SMTP_HOST, port: porta, secure: porta === 465,
			auth: env.MONITOR_CBS_SMTP_USUARIO ? { user: env.MONITOR_CBS_SMTP_USUARIO, pass: env.MONITOR_CBS_SMTP_SENHA || '' } : undefined,
			connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 60000,
		},
		de: env.MONITOR_CBS_SMTP_REMETENTE || env.MONITOR_CBS_SMTP_USUARIO,
	};
}

/**
 * Rotina das 9h: monta o monitor (lendo de novo todas as empresas) e envia quando houver o que avisar.
 * Devolve { enviado, motivo } (motivo: desligado, sem_smtp, nada_a_avisar, erro).
 */
async function enviarDiario({ env = process.env, enviar = (config, msg) => nodemailer.createTransport(config).sendMail(msg) } = {}) {
	if (!ligado(env)) return { enviado: false, motivo: 'desligado' };
	const t = transporte(env);
	if (!t) {
		console.warn('[Monitor CBS] MONITOR_CBS_EMAIL preenchido sem MONITOR_CBS_SMTP_HOST: o e-mail diário não foi enviado.');
		return { enviado: false, motivo: 'sem_smtp' };
	}
	const m = await monitor.montar(listaDasRotinas(env), { atualizar: true, esperarMs: Infinity });
	const msg = mensagem(m);
	if (!msg) return { enviado: false, motivo: 'nada_a_avisar' };
	try {
		await enviar(t.config, { from: t.de, to: destinatarios(env).join(', '), subject: msg.assunto, text: msg.texto, html: msg.html });
		console.log(`[Monitor CBS] E-mail diário enviado: ${msg.assunto}`);
		return { enviado: true, assunto: msg.assunto };
	} catch (e) {
		console.error('[Monitor CBS] Falha ao enviar o e-mail diário:', e.message);
		return { enviado: false, motivo: 'erro', erro: e.message };
	}
}

module.exports = { enviarDiario, mensagem, ligado, destinatarios, listaDasRotinas, transporte };
