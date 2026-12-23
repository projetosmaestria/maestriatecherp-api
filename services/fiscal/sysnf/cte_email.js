const nodemailer = require('nodemailer');
const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { ErroDocumento } = require('./erros');
const cte = require('./cte');
const cteXml = require('./cte_xml');

/*
 * CT-e por e-mail (desktop: menuEmailCTeClick, o envio depois de transmitir em mmCTe_TransmitirNormalClick, CTe.EmailCTe e
 * TCAD.EnviarEmailCTe): XML autorizado e, se a empresa gera o PDF (empresas.GERAR_PDF), o DACTE, pela conta de e-mail de
 * notas e documentos da empresa. Grava cad_cte.DATA_ENVIO_EMAIL_CTE.
 *
 * Automático (depois de autorizar): param_cte.ENVIAR_EMAIL ou param_nfe.ENVIAR_EMAIL = 'S', ao e-mail fiscal do tomador, com
 * cópia para a empresa quando param_nfe.ENVIAR_EMAIL_EMITENTE ou ENVIAR_EMAIL_TRANSPORTADORA = 'S', como o desktop. Diferença:
 * em homologação não há envio automático (o documento não tem valor fiscal); o manual continua possível.
 */
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const EMAIL_VALIDO = /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[^\s@;,<>"]+$/;
const MAXIMO = 10;
const CAMINHO_CONTA = 'Parâmetros > Empresas > E-mail de envio > Notas fiscais e documentos';
const separar = (v) => [...new Set(String(v ?? '').split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean))];
const validos = (v) => separar(v).filter((x) => EMAIL_VALIDO.test(x));
const escapar = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Tomador: o cliente gravado em LIG_ID_TOMADOR (como o desktop) ou, sem ele, a parte indicada no CT-e. */
async function lerTomador(id) {
	const [c] = await b.consultar(`SELECT TOMADOR_RESPONSAVEL, LIG_ID_TOMADOR, ID_REMETENTE, ID_EXPEDIDOR, ID_RECEBEDOR, ID_DESTINATARIO_CLIENTE
		FROM ${PRI()}.cad_cte WHERE ID_CTE = :id`, { id: int(id) });
	if (!c) return { nome: '', fiscal: '', email: '' };
	const papel = texto(c.TOMADOR_RESPONSAVEL);
	const fornecedor = !int(c.LIG_ID_TOMADOR) && ['1', '2'].includes(papel);
	const codigo = int(c.LIG_ID_TOMADOR) || int({ 0: c.ID_REMETENTE, 1: c.ID_EXPEDIDOR, 2: c.ID_RECEBEDOR, 3: c.ID_DESTINATARIO_CLIENTE }[papel]);
	const [p] = codigo ? await b.consultar(fornecedor
		? `SELECT TRIM(RAZAO_SOCIAL) AS nome, email AS fiscal, email FROM ${PUB()}.cad_forn WHERE CODIGO = :p`
		: `SELECT TRIM(NOME) AS nome, EMAIL_FISCAL AS fiscal, EMAIL AS email FROM ${PUB()}.cad_clie WHERE CODIGO = :p`, { p: codigo }) : [];
	return { nome: texto(p && p.nome), fiscal: texto(p && p.fiscal), email: texto(p && p.email) };
}

/** Parâmetros do envio da empresa. */
async function lerParametros(filial) {
	const [p] = await b.consultar(`SELECT TRIM(E.EMAIL) AS email, COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), TRIM(E.RAZAO_SOCIAL)) AS fantasia, E.GERAR_PDF AS gerar_pdf,
			C.ENVIAR_EMAIL AS cte_enviar, N.ENVIAR_EMAIL AS nfe_enviar, N.ENVIAR_EMAIL_EMITENTE AS copia_emitente, N.ENVIAR_EMAIL_TRANSPORTADORA AS copia_transportadora,
			N.OPCAO_TITULO_EMAIL AS titulo_opcao, TRIM(N.TITULO_EMAIL) AS titulo_texto
		FROM ${PRI()}.empresas E LEFT JOIN ${PRI()}.param_cte C ON C.FILIAL = E.FILIAL LEFT JOIN ${PRI()}.param_nfe N ON N.FILIAL = E.FILIAL
		WHERE E.FILIAL = :f LIMIT 1`, { f: int(filial) });
	const sim = (v) => texto(v).toUpperCase() === 'S';
	const d = p || {};
	return {
		empresa: texto(d.fantasia), emailEmpresa: String(d.email || '').replace(/=/g, '@'), geraPdf: texto(d.gerar_pdf).toUpperCase() !== 'N',
		automatico: sim(d.cte_enviar) || sim(d.nfe_enviar), copiaEmpresa: sim(d.copia_emitente) || sim(d.copia_transportadora),
		tituloOpcao: texto(d.titulo_opcao).toUpperCase(), tituloTexto: texto(d.titulo_texto),
	};
}

/** Assunto conforme o "Título do e-mail" da empresa (getTituloEmail do desktop, que chamava o CT-e de "Nota Fiscal"). */
function assunto(p, cab) {
	const numero = `${texto(cab.SERIE_NUM) ? `${texto(cab.SERIE_NUM)}-` : ''}${int(cab.NUMERO_CTE)}`;
	if (p.tituloOpcao === 'NF') return `CT-e ${numero}`;
	if (p.tituloOpcao === 'FANTASIA') return `CT-e ${p.empresa || numero}`;
	if (p.tituloOpcao === 'PERSONALIZADO' && p.tituloTexto) return p.tituloTexto;
	return `CT-e ${cab.CHAVE_CTE}`;
}

const dataIso = (v) => {
	const t = v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString()) : texto(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : '';
};
async function envioAnterior(id) {
	const [c] = await b.consultar(`SELECT IF(DATA_ENVIO_EMAIL_CTE > '1900-01-01', DATE_FORMAT(DATA_ENVIO_EMAIL_CTE, '%Y-%m-%d'), '') AS d FROM ${PRI()}.cad_cte WHERE ID_CTE = :id`, { id: int(id) });
	return dataIso(c && c.d);
}

/** O que impede enviar (lista vazia = pode) e o XML que vai no e-mail. */
async function conferir(cab) {
	const s = cab.SITUACAO_CTE;
	if (s === 'C' || texto(cab.CANCELADA) === 'S') return { impedimentos: ['O CT-e está cancelado: só o autorizado é enviado por e-mail.'], xml: '' };
	if (s !== 'A') return { impedimentos: [`O CT-e está ${cte.SITUACOES[s] || s}: só o autorizado é enviado por e-mail.`], xml: '' };
	const xml = await cteXml.lerGuardado(cab.ID_CTE);
	const a = cteXml.analisar(xml);
	if (!a || a.chave !== cab.CHAVE_CTE) return { impedimentos: ['O XML deste CT-e não está guardado no MaestriaTech. Use "Recuperar XML" antes de enviar.'], xml: '' };
	if (!a.completo) return { impedimentos: ['O XML guardado está sem o protocolo de autorização. Use "Recuperar XML" antes de enviar.'], xml: '' };
	return { impedimentos: [], xml };
}

const smtpDa = (filial) => require('../../../controllers/financeiro/faturamento_acoes').smtpDaEmpresa(filial);

/** Prévia do envio: destinatário sugerido (e-mail fiscal do tomador), envio anterior, anexos e o que impede. */
async function previa(id) {
	const cab = await cte.lerCabecalho(id);
	const [{ impedimentos }, tomador, p, anterior, smtp, usaSysnf] = await Promise.all([
		conferir(cab), lerTomador(id), lerParametros(cab.FILIAL), envioAnterior(id), smtpDa(cab.FILIAL), cte.usaSysnf(cab.FILIAL),
	]);
	if (smtp.erro) impedimentos.push(`A conta de e-mail da empresa não está completa. Configure em ${CAMINHO_CONTA}.`);
	const sugeridos = validos(tomador.fiscal).length ? validos(tomador.fiscal) : validos(tomador.email);
	return {
		pode: !impedimentos.length, impedimentos, numero: int(cab.NUMERO_CTE), serie: texto(cab.SERIE_NUM), ambiente: await cte.ambienteDoCte(cab),
		tomador: tomador.nome, para: sugeridos.join('; '), do_cadastro_fiscal: validos(tomador.fiscal).length > 0,
		email_empresa: validos(p.emailEmpresa)[0] || '', envio_anterior: anterior, remetente: smtp.erro ? '' : smtp.de.address,
		dacte: p.geraPdf && usaSysnf, limites: { destinatarios: MAXIMO, mensagem: 2000 },
	};
}

/**
 * Envia. `dados`: { para, mensagem }. Devolve { enviado_para, data_envio, dacte, aviso, assunto }. O DACTE que não pôde ser gerado não
 * impede o envio do XML (que é o documento fiscal): vira aviso.
 */
async function enviar(id, dados = {}, { http, env, transportar } = {}) {
	const para = separar(dados.para);
	const erros = [];
	if (!para.length) erros.push('Informe o e-mail do destinatário.');
	const invalidos = para.filter((x) => !EMAIL_VALIDO.test(x));
	if (invalidos.length) erros.push(`E-mail inválido: ${invalidos.join(', ')}.`);
	if (para.length > MAXIMO) erros.push(`Informe no máximo ${MAXIMO} destinatários.`);
	if (erros.length) throw new ErroDocumento(422, erros.join(' '), { erros });

	const cab = await cte.lerCabecalho(id);
	const { impedimentos, xml } = await conferir(cab);
	if (impedimentos.length) throw new ErroDocumento(409, impedimentos[0], { erros: impedimentos });
	const smtp = await smtpDa(cab.FILIAL);
	if (smtp.erro) throw new ErroDocumento(422, `A conta de e-mail da empresa não está completa. Configure em ${CAMINHO_CONTA}.`, { codigo: 'sem_conta_email' });
	const p = await lerParametros(cab.FILIAL);

	const anexos = [{ filename: `${cab.CHAVE_CTE}-cte.xml`, content: xml, contentType: 'application/xml' }];
	let aviso = '';
	if (p.geraPdf) {
		try {
			const d = await cte.dacte(id, { http, env });
			anexos.push({ filename: d.nome, content: d.buffer, contentType: 'application/pdf' });
		} catch (e) { aviso = `O DACTE não foi anexado: ${e.message}`; }
	}
	const numero = `${int(cab.NUMERO_CTE)}${texto(cab.SERIE_NUM) ? `, série ${texto(cab.SERIE_NUM)}` : ''}`;
	const homologacao = (await cte.ambienteDoCte(cab)) === 'homologacao';
	const mensagem = texto(dados.mensagem).slice(0, 2000);
	const titulo = assunto(p, cab).replace(/\s+/g, ' ').slice(0, 200);
	const html = `<p>Olá,</p><p>Segue em anexo o XML ${anexos.length > 1 ? 'e o DACTE ' : ''}do CT-e nº ${escapar(numero)}${p.empresa ? `, emitido por ${escapar(p.empresa)}` : ''}.</p>`
		+ (homologacao ? '<p><b>Documento emitido em ambiente de homologação, sem valor fiscal.</b></p>' : '')
		+ (mensagem ? `<p style="white-space:pre-line">${escapar(mensagem)}</p>` : '')
		+ `<p>Chave de acesso: <b>${escapar(cab.CHAVE_CTE)}</b><br>Consulte em <a href="https://www.cte.fazenda.gov.br/portal/">www.cte.fazenda.gov.br</a>.</p>`;
	try {
		const mandar = transportar || ((transporte, m) => nodemailer.createTransport(transporte).sendMail(m));
		await mandar(smtp.transporte, { from: smtp.de, to: para.join(', '), subject: titulo, html, attachments: anexos });
	} catch (e) {
		console.error('E-mail do CT-e:', e.message);
		throw new ErroDocumento(502, `O servidor de e-mail da empresa não aceitou o envio: ${e.message}. Confira a conta em ${CAMINHO_CONTA}.`, { codigo: 'email_recusado' });
	}
	const hoje = cte.brasilia(new Date()).slice(0, 10);
	// O e-mail já saiu: falha ao gravar a data não pode parecer falha no envio (o usuário mandaria de novo)
	try { await b.executar(`UPDATE ${PRI()}.cad_cte SET DATA_ENVIO_EMAIL_CTE = :d WHERE ID_CTE = :c`, { d: hoje, c: int(cab.ID_CTE) }); } catch (e) {
		console.error('E-mail do CT-e enviado, data não gravada:', e.message);
		aviso = [aviso, 'A data do envio não foi gravada no CT-e.'].filter(Boolean).join(' ');
	}
	return { enviado_para: para, data_envio: hoje, dacte: anexos.length > 1, aviso, assunto: titulo };
}

/**
 * Envio depois de autorizar, se a empresa usa. Nunca lança: o CT-e já está autorizado. Devolve null (não usa ou homologação),
 * { enviado_para, ... } ou { erro }.
 */
async function enviarAutomatico(id, opcoes = {}) {
	try {
		const cab = await cte.lerCabecalho(id);
		const p = await lerParametros(cab.FILIAL);
		if (!p.automatico || (await cte.ambienteDoCte(cab)) !== 'producao') return null;
		const tomador = await lerTomador(id);
		const para = [...new Set([...validos(tomador.fiscal), ...(p.copiaEmpresa ? validos(p.emailEmpresa) : [])])].slice(0, MAXIMO);
		if (!para.length) return { erro: `O e-mail não foi enviado: o tomador${tomador.nome ? ` ${tomador.nome}` : ''} não tem e-mail fiscal válido no cadastro.` };
		return await enviar(id, { para: para.join(';') }, opcoes);
	} catch (e) {
		if (!e.status) console.error('E-mail automático do CT-e:', e);
		return { erro: `O e-mail não foi enviado: ${e.status ? e.message : 'falha inesperada. Tente pelo botão "Enviar por e-mail".'}` };
	}
}

module.exports = {
	previa, enviar, enviarAutomatico, assunto,
	// comuns ao e-mail da nota (nota_email.js)
	lerParametros, separar, validos, escapar, dataIso, EMAIL_VALIDO, MAXIMO, CAMINHO_CONTA,
};
