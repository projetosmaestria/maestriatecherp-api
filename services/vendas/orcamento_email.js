const nodemailer = require('nodemailer');
const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const modelo = require('../../templates/email_orcamento');

/*
 * E-mail do orçamento/pedido/OS/contrato de venda ("Enviar por e-mail" do SAX Web e do aplicativo), com a conta escolhida
 * como no desktop (DADOS.pas, envio do orçamento por e-mail, e TUsuario.ConfiguracaoEmail):
 *
 *   1. Conta do colaborador: a do VENDEDOR do registro (cad_vend: EMAIL como remetente, NOME_EMAIL, HOST_EMAIL,
 *      PORTA_EMAIL, USUARIO_EMAIL, SENHA_EMAIL, AUTENTICACAO_EMAIL, AUTENTICACAO_EMAIL_TLS(_TIPO), ASSINATURA_EMAIL,
 *      TIPO_CONFIG_EMAIL). Vale quando a regra do vendedor (cad_vend.ENVIO_EMAIL_ORCAMENTO, só do SAX Web) é
 *      C = sempre a do colaborador, ou P = padrão da empresa e a empresa usa a do vendedor (EMAIL_VENDEDOR_ORCAMENTO = S).
 *      Completa (TConfiguracaoEmail.isConfiguracaoValida): e-mail, servidor, usuário, senha e porta preenchidos.
 *      Incompleta: o e-mail sai pela conta da empresa e a resposta avisa.
 *   2. Conta de orçamentos da empresa (empresas: EMAIL como remetente, NOME_EMAIL_ORCAMENTO, HOST/PORTA/USUARIO/
 *      SENHA/AUTENTICACAO_EMAIL_ORCAMENTO, TLS_ORCAMENTO(_TIPO), ASSINATURA_EMAIL_ORCAMENTO, TIPO_CONFIG_EMAIL_ORCAMENTO).
 *   3. Sem servidor de orçamentos: a conta de notas e documentos da empresa (HOST_EMAIL..., a mesma da NF-e).
 *   Nenhuma das contas: 422 com o caminho da configuração. (O servidor fixo do .env da API, MAIL_*, não é mais usado.)
 *
 * Com a conta da empresa, o "Responder para" é o e-mail do vendedor, para a resposta do cliente chegar a ele.
 * Assunto: empresa_parametros.orcamento_email_assunto (marcadores {tipo} {numero} {cliente} {empresa} {vendedor}).
 *
 *   escolherConta({ filial, vendedor })         { conta, aviso } ou lança ErroEmail
 *   contaEmpresa(filial) / contaColaborador(c)  contas lidas do banco
 *   montarConta(dados)                          conta a partir de campos soltos (teste das telas de cadastro)
 *   enviar(req, registro, { para, anexos, link }) envia e devolve { mensagem, conta, aviso }
 *   testar(conta, para)                         e-mail de teste
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const consultar = (sql, replacements) => db.query(sql, { replacements, type: QueryTypes.SELECT });
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const EMAIL_VALIDO = /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[^\s@;,<>"]+$/;
const TLS_TIPOS = ['utNoTLSSupport', 'utUseImplicitTLS', 'utUseRequireTLS', 'utUseExplicitTLS'];
const REGRAS = { P: 'Seguir o padrão da empresa', C: 'Sempre a conta do colaborador', E: 'Sempre a conta da empresa' };
const ASSUNTO_PADRAO = '{tipo} nº {numero} - {empresa}';
const CAMINHO_EMPRESA = 'Parâmetros > Empresas > E-mail de envio > Orçamentos e pedidos';
const CAMINHO_COLABORADOR = 'Cadastros > Colaboradores > editar o colaborador > Conta de e-mail';

class ErroEmail extends Error {
	constructor(status, message) { super(message); this.status = status; }
}

/** Remetente: o primeiro e-mail válido da lista ("=" vira "@", como o desktop grava alguns usuários). */
function remetente(...opcoes) {
	for (const o of opcoes) {
		const e = t(o).replace(/=/g, '@').split(/[;,\s]+/)[0];
		if (EMAIL_VALIDO.test(e)) return e;
	}
	return '';
}

/**
 * Transporte do nodemailer a partir da configuração do desktop. Porta 25: sem criptografia (desktop); 465: SSL
 * implícito; demais: o tipo de TLS escolhido quando o TLS está ligado (ou Gmail), senão STARTTLS se o servidor oferecer.
 */
function transporte({ host, porta, usuario, senha, autenticar, tls, tlsTipo }) {
	const p = Number(porta) || 25;
	const comTls = t(tls).toUpperCase() === 'S' || /smtp\.gmail\.com/i.test(t(host));
	const tipo = TLS_TIPOS.includes(t(tlsTipo)) ? t(tlsTipo) : 'utUseImplicitTLS';
	let secure = p === 465;
	let requireTLS = false;
	let ignoreTLS = p === 25 && !comTls;
	if (!secure && p !== 25 && comTls) {
		if (tipo === 'utUseImplicitTLS') secure = ![587, 2525].includes(p);
		requireTLS = !secure && tipo !== 'utNoTLSSupport';
		ignoreTLS = tipo === 'utNoTLSSupport';
	}
	return {
		host: t(host), port: p, secure, requireTLS, ignoreTLS,
		auth: t(autenticar).toUpperCase() === 'S' ? { user: t(usuario), pass: String(senha || '') } : undefined,
		tls: { rejectUnauthorized: false }, connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 60000,
	};
}

/** Conta a partir dos campos (os nomes da tela). Devolve { conta } ou { faltando: [...] }. */
function montarConta({ origem, rotulo, email, nome, host, porta, usuario, senha, autenticar, tls, tlsTipo, assinatura, formato, exigirSenha = false }) {
	const faltando = [];
	const de = remetente(email, usuario);
	if (!de) faltando.push('e-mail do remetente');
	if (!t(host)) faltando.push('servidor (SMTP)');
	if (!(Number(porta) > 0)) faltando.push('porta');
	if (exigirSenha && !t(usuario)) faltando.push('usuário');
	if (exigirSenha && !String(senha || '').trim()) faltando.push('senha');
	if (faltando.length) return { faltando };
	return {
		conta: {
			origem, rotulo, transporte: transporte({ host, porta, usuario, senha, autenticar, tls, tlsTipo }),
			de: { name: t(nome) || de, address: de }, assinatura: String(assinatura || '').trim(),
			formato: t(formato).toUpperCase() === 'MATRICIAL' ? 'TEXTO' : 'HTML',
		},
	};
}

/** Contas da empresa: { orcamento, nfe, usaVendedor, nome, email, logo }. */
async function contaEmpresa(filial) {
	const [e] = await consultar(`SELECT TRIM(EMAIL) email, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) empresa,
			TRIM(NOME_EMAIL_ORCAMENTO) nome_orc, TRIM(HOST_EMAIL_ORCAMENTO) host_orc, PORTA_EMAIL_ORCAMENTO porta_orc, TRIM(USUARIO_EMAIL_ORCAMENTO) usuario_orc,
			SENHA_EMAIL_ORCAMENTO senha_orc, AUTENTICACAO_EMAIL_ORCAMENTO autent_orc, TLS_ORCAMENTO tls_orc, TRIM(TLS_ORCAMENTO_TIPO) tls_tipo_orc,
			ASSINATURA_EMAIL_ORCAMENTO assinatura_orc, TRIM(TIPO_CONFIG_EMAIL_ORCAMENTO) formato_orc, TRIM(EMAIL_VENDEDOR_ORCAMENTO) usa_vendedor,
			TRIM(NOME_EMAIL) nome_nfe, TRIM(HOST_EMAIL) host_nfe, PORTA_EMAIL porta_nfe, TRIM(USUARIO_EMAIL) usuario_nfe, SENHA_EMAIL senha_nfe,
			AUTENT_EMAIL autent_nfe, TLS_FISCAL tls_nfe, TRIM(TLS_FISCAL_TIPO) tls_tipo_nfe
		FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial: Number(filial) || 0 });
	if (!e) return null;
	const orcamento = t(e.host_orc) ? montarConta({
		origem: 'empresa', rotulo: 'conta de orçamentos da empresa', email: e.email, nome: e.nome_orc || e.empresa, host: e.host_orc, porta: e.porta_orc,
		usuario: e.usuario_orc, senha: e.senha_orc, autenticar: e.autent_orc, tls: e.tls_orc, tlsTipo: e.tls_tipo_orc, assinatura: e.assinatura_orc, formato: e.formato_orc,
	}) : null;
	const nfe = t(e.host_nfe) ? montarConta({
		origem: 'empresa_nfe', rotulo: 'conta de notas e documentos da empresa', email: e.email, nome: e.nome_orc || e.nome_nfe || e.empresa, host: e.host_nfe,
		porta: e.porta_nfe, usuario: e.usuario_nfe, senha: e.senha_nfe, autenticar: e.autent_nfe, tls: e.tls_nfe, tlsTipo: e.tls_tipo_nfe,
		assinatura: e.assinatura_orc, formato: e.formato_orc,
	}) : null;
	return { orcamento, nfe, usaVendedor: t(e.usa_vendedor).toUpperCase() === 'S', nome: t(e.empresa), email: t(e.email) };
}

/** Regra e conta do colaborador: { codigo, nome, email, regra, conta?, faltando } ou null. */
async function contaColaborador(codigo) {
	if (!(Number(codigo) > 0)) return null;
	const sql = (regra) => `SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome, TRIM(EMAIL) email, TRIM(NOME_EMAIL) nome_email,
			TRIM(HOST_EMAIL) host, PORTA_EMAIL porta, TRIM(USUARIO_EMAIL) usuario, SENHA_EMAIL senha, AUTENTICACAO_EMAIL autenticar,
			AUTENTICACAO_EMAIL_TLS tls, TRIM(AUTENTICACAO_EMAIL_TLS_TIPO) tls_tipo, ASSINATURA_EMAIL assinatura, TRIM(TIPO_CONFIG_EMAIL) formato,
			${regra ? 'ENVIO_EMAIL_ORCAMENTO' : "'P'"} regra
		FROM ${PUB()}.cad_vend WHERE CODIGO = :codigo`;
	const [v] = await consultar(sql(true), { codigo: Number(codigo) }).catch((erro) => {
		// Base sem o script_orcamento_email_link.sql: todos seguem o padrão da empresa
		if (/ENVIO_EMAIL_ORCAMENTO/.test(String(erro && erro.message))) return consultar(sql(false), { codigo: Number(codigo) });
		throw erro;
	});
	if (!v) return null;
	const regra = REGRAS[t(v.regra).toUpperCase()] ? t(v.regra).toUpperCase() : 'P';
	const { conta, faltando } = montarConta({
		origem: 'colaborador', rotulo: `conta de e-mail de ${t(v.nome)}`, email: v.email, nome: v.nome_email || v.nome, host: v.host, porta: v.porta,
		usuario: v.usuario, senha: v.senha, autenticar: v.autenticar, tls: v.tls, tlsTipo: v.tls_tipo, assinatura: v.assinatura, formato: v.formato,
		exigirSenha: true,
	});
	return { codigo: Number(v.codigo), nome: t(v.nome), email: remetente(v.email), regra, conta: conta || null, faltando: faltando || [] };
}

/** Conta que envia o e-mail do registro (vendedor e empresa). */
async function escolherConta({ filial, vendedor }) {
	const [emp, col] = await Promise.all([contaEmpresa(filial), contaColaborador(vendedor)]);
	if (!emp) throw new ErroEmail(422, `A empresa ${filial || 'do registro'} não foi encontrada.`);
	const usarColaborador = !!col && (col.regra === 'C' || (col.regra === 'P' && emp.usaVendedor));
	let aviso = '';
	if (usarColaborador && col.conta) return { conta: col.conta, aviso, colaborador: col };
	if (usarColaborador) aviso = `A conta de e-mail de ${col.nome} está incompleta (falta ${col.faltando.join(', ')}); o e-mail saiu pela conta da empresa. Complete em ${CAMINHO_COLABORADOR}.`;

	const daEmpresa = (emp.orcamento && emp.orcamento.conta) || (emp.nfe && emp.nfe.conta);
	if (!daEmpresa) {
		const faltando = (emp.orcamento && emp.orcamento.faltando) || [];
		throw new ErroEmail(422, `A empresa ${filial} não tem conta de e-mail para orçamentos${faltando.length ? ` completa (falta ${faltando.join(', ')})` : ''}. Configure em ${CAMINHO_EMPRESA}${usarColaborador ? ` ou a conta do colaborador em ${CAMINHO_COLABORADOR}` : ''}.`);
	}
	const conta = { ...daEmpresa };
	if (col && col.email && col.email.toLowerCase() !== conta.de.address.toLowerCase()) conta.responderPara = col.email;
	return { conta, aviso, colaborador: col };
}

/** Assunto do e-mail com os marcadores da empresa (ou o padrão). */
async function assunto(filial, valores) {
	const [p] = await consultar(`SELECT orcamento_email_assunto a FROM ${PRI()}.empresa_parametros WHERE empresa_id = :f`, { f: Number(filial) || 0 }).catch(() => []);
	const modeloAssunto = t(p && p.a) || ASSUNTO_PADRAO;
	const texto = modeloAssunto.replace(/\{(tipo|numero|cliente|empresa|vendedor)\}/g, (m, k) => t(valores[k]));
	return texto.replace(/\s+/g, ' ').replace(/^[\s\-–·]+|[\s\-–·]+$/g, '').slice(0, 200) || `${valores.tipo} ${valores.numero}`;
}

/** Envia pela conta: { ok } ou { ok: false, erro } (mensagem do servidor, sem a senha). */
async function despachar(conta, mensagem) {
	try {
		await nodemailer.createTransport(conta.transporte).sendMail({ from: conta.de, replyTo: conta.responderPara || undefined, ...mensagem });
		return { ok: true };
	} catch (erro) {
		return { ok: false, erro: String((erro && erro.message) || erro).slice(0, 300) };
	}
}

/**
 * Envia o registro de venda por e-mail. `registro`: { codigo, filial, vendedor } (o da rota, já conferido: visibilidade e
 * 017.09/019.08). Para: lista de e-mails já validados. link: endereço do link online (opcional).
 */
async function enviar(req, registro, { para, anexos = [], link = '' }) {
	const venda = require('../documentos/provedores/venda');
	const { dados } = await venda.carregar(req, registro.codigo, { extras: false });
	const documento = dados.documento || {};
	const vendedor = Number(registro.vendedor) || Number(dados.vendedor && dados.vendedor.codigo) || 0;
	const { conta, aviso } = await escolherConta({ filial: registro.filial, vendedor });
	const nome = modelo.nomeDocumento(dados);
	const titulo = await assunto(registro.filial, {
		tipo: nome, numero: documento.numero || registro.codigo, cliente: dados.cliente && (dados.cliente.apelido || dados.cliente.nome),
		empresa: dados.empresa && (dados.empresa.nome_fantasia || dados.empresa.razao_social), vendedor: dados.vendedor && dados.vendedor.nome,
	});
	const logo = String((dados.empresa && dados.empresa.logo) || '');
	const logoBase64 = conta.formato === 'HTML' && /^data:image\/(png|jpeg|gif);base64,/.test(logo) ? logo : '';
	const corpo = conta.formato === 'HTML'
		? { html: modelo.html(dados, { link, assinatura: conta.assinatura, logoCid: logoBase64 ? 'logo-empresa' : '' }), text: modelo.texto(dados, { link, assinatura: conta.assinatura }) }
		: { text: modelo.texto(dados, { link, assinatura: conta.assinatura }) };
	const anexosFinal = [...anexos];
	if (logoBase64) {
		const [, mime, base64] = logoBase64.match(/^data:([^;]+);base64,(.*)$/);
		anexosFinal.push({ filename: `logo.${mime.split('/')[1]}`, content: Buffer.from(base64, 'base64'), contentType: mime, cid: 'logo-empresa' });
	}
	const r = await despachar(conta, { to: para.join(', '), subject: titulo, ...corpo, attachments: anexosFinal });
	if (!r.ok) {
		const onde = conta.origem === 'colaborador' ? CAMINHO_COLABORADOR : CAMINHO_EMPRESA;
		throw new ErroEmail(502, `O servidor de e-mail (${conta.rotulo}, ${conta.transporte.host}) não aceitou o envio: ${r.erro}. Confira a configuração em ${onde}.`);
	}
	return { conta: { origem: conta.origem, rotulo: conta.rotulo, remetente: conta.de.address, responder_para: conta.responderPara || null }, aviso, assunto: titulo };
}

/** E-mail de teste de uma conta (telas de Empresas e Colaboradores). */
async function testar(conta, para, { quem = '' } = {}) {
	const texto = `Este é um e-mail de teste do MaestriaTech${quem ? ` (${quem})` : ''}.\n\nSe ele chegou, a ${conta.rotulo} está pronta para enviar orçamentos.\nRemetente: ${conta.de.name} <${conta.de.address}>\nServidor: ${conta.transporte.host}:${conta.transporte.port}`;
	const r = await despachar(conta, { to: para, subject: 'Teste da conta de e-mail - MaestriaTech', text: conta.assinatura ? `${texto}\n\n--\n${conta.assinatura}` : texto });
	if (!r.ok) throw new ErroEmail(502, `O servidor de e-mail não aceitou o teste: ${r.erro}`);
	return { para, remetente: conta.de.address };
}

module.exports = {
	ErroEmail, EMAIL_VALIDO, TLS_TIPOS, REGRAS, ASSUNTO_PADRAO, CAMINHO_EMPRESA, CAMINHO_COLABORADOR,
	transporte, montarConta, contaEmpresa, contaColaborador, escolherConta, assunto, enviar, testar,
};
