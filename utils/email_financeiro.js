const nodemailer = require('nodemailer');
const { QueryTypes } = require('sequelize');
const db_principal = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');

/*
 * E-mail do financeiro da empresa, como o desktop envia boletos e cartas de cobrança (DADOS.pas, TCAD.EnviarEmail):
 * servidor de Empresa > E-mail > Financeiro (HOST/USUARIO/SENHA/PORTA/AUTENT_EMAIL_FINAN, TLS_FINANCEIRO e _TIPO),
 * remetente = NOME_EMAIL <USUARIO_EMAIL_FINAN> ("=" vira "@"). Porta 25 sem criptografia; nas demais, o tipo de TLS
 * só vale com TLS_FINANCEIRO = 'S' (ou Gmail): implícito, obrigatório ou explícito (STARTTLS).
 * O texto simples leva a assinatura ASSINATURA_EMAIL; o HTML vai como foi montado (o desktop não acrescenta nada).
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const EMAIL_VALIDO = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;

/** Configuração do envio da empresa ou { erro } com a mensagem para o usuário. */
async function smtpFinanceiro(filial) {
	const [e] = await db_principal.query(`SELECT TRIM(HOST_EMAIL_FINAN) host, PORTA_EMAIL_FINAN porta, TRIM(USUARIO_EMAIL_FINAN) usuario,
		SENHA_EMAIL_FINAN senha, AUTENT_EMAIL_FINAN autenticar, TLS_FINANCEIRO tls, TRIM(TLS_FINANCEIRO_TIPO) tls_tipo, TRIM(NOME_EMAIL) nome,
		ASSINATURA_EMAIL assinatura, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) empresa
		FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { replacements: { filial }, type: QueryTypes.SELECT });
	const caminho = 'Configure em Parâmetros > Empresas > E-mail de envio > Financeiro (servidor, porta, usuário e senha) e tente de novo.';
	if (!e || !t(e.host)) return { erro: `A empresa ${filial} não tem o servidor de e-mail do financeiro configurado. ${caminho}` };
	const remetente = t(e.usuario).replace(/=/g, '@');
	if (!EMAIL_VALIDO.test(remetente)) return { erro: `O usuário do e-mail do financeiro da empresa ${filial} não é um e-mail válido. ${caminho}` };
	const porta = Number(e.porta) || 25;
	const comTls = porta !== 25 && (t(e.tls).toUpperCase() === 'S' || /smtp\.gmail\.com/i.test(e.host));
	const tipo = comTls ? (t(e.tls_tipo) || 'utUseImplicitTLS') : 'utNoTLSSupport';
	return {
		transporte: {
			host: e.host, port: porta,
			secure: tipo === 'utUseImplicitTLS',
			requireTLS: tipo === 'utUseRequireTLS',
			ignoreTLS: porta === 25 || tipo === 'utNoTLSSupport',
			auth: t(e.autenticar).toUpperCase() === 'S' ? { user: e.usuario, pass: e.senha || '' } : undefined,
			tls: { rejectUnauthorized: false }, connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 60000,
		},
		de: { name: t(e.nome) || t(e.empresa) || remetente, address: remetente },
		assinatura: t(e.assinatura),
	};
}

/**
 * Envia um e-mail com a configuração já lida (smtpFinanceiro). corpo: { html } ou { texto } (o texto recebe a assinatura).
 * anexos: [{ filename, content, contentType }]. Devolve { ok } ou { ok: false, erro }.
 */
async function enviar(smtp, { para, assunto, html, texto, anexos = [] }) {
	try {
		await nodemailer.createTransport(smtp.transporte).sendMail({
			from: smtp.de, to: para, subject: assunto,
			...(html !== undefined ? { html } : { text: [texto, smtp.assinatura].filter(Boolean).join('\n') }),
			attachments: anexos,
		});
		return { ok: true };
	} catch (erro) {
		return { ok: false, erro: `O servidor de e-mail do financeiro não aceitou o envio (${erro.message}).` };
	}
}

module.exports = { smtpFinanceiro, enviar, EMAIL_VALIDO };
