const nodemailer = require('nodemailer');
const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { ErroDocumento } = require('./erros');
const notaXml = require('./nota_xml');
const comum = require('./cte_email');

/*
 * NF-e, NFC-e e NFS-e por e-mail (desktop: menuEmailNFeClick, menuEmailNFCeClick e menuEmailNFSeClick de ConsNF.pas): o XML e, se
 * a empresa gera o PDF (empresas.GERAR_PDF) e emite o documento pelo SysNF, o DANFE, DANFCE ou DANFSE, pela conta de e-mail de
 * notas e documentos da empresa. Só a nota autorizada de série própria. Grava cad_nf.DATA_ENVIO_EMAIL_NFE ou DATA_ENVIO_EMAIL_NFSE.
 *
 * Destinatário sugerido: e-mail fiscal do cliente (ou o do cadastro) ou e-mail do fornecedor; na NF-e, também o da transportadora
 * da nota; na NFC-e, o informado na venda, porque ela costuma sair para o cliente padrão da empresa.
 */
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const { separar, validos, escapar, dataIso, EMAIL_VALIDO, MAXIMO, CAMINHO_CONTA } = comum;
const PDF = { nfe: 'DANFE', nfce: 'DANFCE', nfse: 'DANFSE' };
const COLUNA_ENVIO = { nfe: 'DATA_ENVIO_EMAIL_NFE', nfce: 'DATA_ENVIO_EMAIL_NFE', nfse: 'DATA_ENVIO_EMAIL_NFSE' };
const hojeBrasilia = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);

/** Quem recebe: [{ papel, nome, emails, origem }] (sem os que não têm e-mail) e o nome do cliente ou fornecedor da nota. */
async function lerDestinatarios(nota) {
	const lista = [];
	const incluir = (papel, nome, emails, origem) => { if (emails.length) lista.push({ papel, nome: texto(nome), emails, origem }); };
	const fornecedor = nota.cli_for === 'F';
	const [p] = await b.consultar(fornecedor
		? `SELECT TRIM(RAZAO_SOCIAL) AS nome, email AS email, '' AS fiscal FROM ${PUB()}.cad_forn WHERE CODIGO = :c`
		: `SELECT TRIM(NOME) AS nome, EMAIL AS email, EMAIL_FISCAL AS fiscal FROM ${PUB()}.cad_clie WHERE CODIGO = :c`, { c: nota.codigo_cli_for });
	if (nota.tipo === 'nfce') {
		const [v] = await b.consultar(`SELECT TRIM(NOME_CLIENTE) AS nome, EMAIL AS email FROM ${PRI()}.dados_cliente_nfce WHERE FATUR = :f LIMIT 1`, { f: nota.codigo });
		incluir('Cliente', v && v.nome, validos(v && v.email), 'e-mail informado na venda');
	}
	if (!lista.length && p) {
		if (fornecedor) incluir('Fornecedor', p.nome, validos(p.email), 'e-mail do fornecedor');
		else if (validos(p.fiscal).length) incluir('Cliente', p.nome, validos(p.fiscal), 'e-mail fiscal do cliente');
		else incluir('Cliente', p.nome, validos(p.email), 'e-mail do cadastro do cliente (sem e-mail fiscal)');
	}
	if (nota.tipo === 'nfe' && nota.transportadora > 0) {
		const [t] = await b.consultar(`SELECT TRIM(RAZAO_SOCIAL) AS nome, email AS email FROM ${PUB()}.cad_forn WHERE CODIGO = :c`, { c: nota.transportadora });
		incluir('Transportadora', t && t.nome, validos(t && t.email), 'e-mail da transportadora');
	}
	return { nome: texto(p && p.nome), lista };
}

async function envioAnterior(nota) {
	const c = COLUNA_ENVIO[nota.tipo];
	const [l] = await b.consultar(`SELECT IF(${c} > '1900-01-01', DATE_FORMAT(${c}, '%Y-%m-%d'), '') AS d FROM ${PRI()}.cad_nf WHERE CODIGO = :f`, { f: nota.codigo });
	return dataIso(l && l.d);
}

/** O que impede enviar (lista vazia = pode) e o XML que vai no e-mail. */
async function conferir(nota) {
	const nao = (m) => ({ impedimentos: [m], xml: '' });
	const { nome } = nota;
	if (nota.terceiros) return nao(`Esta ${nome} não é de emissão própria (série de terceiros): quem a emitiu é que a envia.`);
	if (nota.cancelada) return nao(`A ${nome} está cancelada: só a autorizada é enviada por e-mail.`);
	if (nota.situacao !== 'A') return nao(`A ${nome} está ${notaXml.SITUACOES[nota.situacao] || nota.situacao}: só a autorizada é enviada por e-mail.`);
	if (nota.comErro) return nao('O faturamento foi gravado com erro. Corrija-o antes de enviar a nota.');
	const xml = await notaXml.lerGuardado(nota);
	const a = notaXml.analisar(xml);
	if (!xml || (a && !notaXml.daNota(a, nota))) return nao(`O XML desta ${nome} não está guardado no MaestriaTech. Use "Recuperar XML" antes de enviar.`);
	// NFS-e de outros padrões (prefeituras) não é reconhecida por analisar, mas é o XML guardado na emissão
	if (nota.tipo !== 'nfse' && !a) return nao(`O XML guardado no MaestriaTech não é de uma ${nome} válida. Use "Recuperar XML" antes de enviar.`);
	if (nota.tipo !== 'nfse' && !notaXml.serve(a, nota)) return nao('O XML guardado está sem o protocolo de autorização. Use "Recuperar XML" antes de enviar.');
	return { impedimentos: [], xml };
}

const smtpDa = (filial) => require('../../../controllers/financeiro/faturamento_acoes').smtpDaEmpresa(filial);
const usaSysnf = async (nota) => { try { return (await parametros.ler(nota.filial)).emite(nota.tipo); } catch (e) { return false; } };

/** Prévia do envio: destinatários sugeridos, envio anterior, anexos e o que impede. */
async function previa(fatur) {
	const nota = await notaXml.lerNota(fatur);
	const [{ impedimentos }, destinatarios, p, anterior, smtp, comSysnf] = await Promise.all([
		conferir(nota), lerDestinatarios(nota), comum.lerParametros(nota.filial), envioAnterior(nota), smtpDa(nota.filial), usaSysnf(nota),
	]);
	if (smtp.erro) impedimentos.push(`A conta de e-mail da empresa não está completa. Configure em ${CAMINHO_CONTA}.`);
	return {
		pode: !impedimentos.length, impedimentos, tipo: nota.tipo, documento: nota.nome, numero: nota.numero, serie: nota.serie,
		ambiente: nota.homologacao ? 'homologacao' : 'producao', participante: destinatarios.nome,
		para: [...new Set(destinatarios.lista.flatMap((d) => d.emails))].slice(0, MAXIMO).join('; '), destinatarios: destinatarios.lista,
		envio_anterior: anterior, remetente: smtp.erro ? '' : smtp.de.address, pdf: p.geraPdf && comSysnf ? PDF[nota.tipo] : '',
		limites: { destinatarios: MAXIMO, mensagem: 2000 },
	};
}

/** Assunto conforme o "Título do e-mail" da empresa (param_nfe.OPCAO_TITULO_EMAIL), como o desktop. */
function assunto(p, nota) {
	const numero = `${nota.serie ? `${nota.serie}-` : ''}${nota.numero}`;
	if (p.tituloOpcao === 'NF' || (p.tituloOpcao !== 'FANTASIA' && !nota.chave)) return `${nota.nome} ${numero}`;
	if (p.tituloOpcao === 'FANTASIA') return `${nota.nome} ${p.empresa || numero}`;
	if (p.tituloOpcao === 'PERSONALIZADO' && p.tituloTexto) return p.tituloTexto;
	return `${nota.nome} ${nota.chave}`;
}

const CONSULTA = {
	nfe: 'Consulte em <a href="https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo">www.nfe.fazenda.gov.br</a>.',
	nfce: 'Consulte pelo QR Code do cupom ou no site da Secretaria da Fazenda do estado.',
	nfse: 'Consulte em <a href="https://www.nfse.gov.br/ConsultaPublica">www.nfse.gov.br/ConsultaPublica</a>.',
};

async function gerarPdf(nota, ctx) {
	const r = nota.tipo === 'nfse' ? await require('./nfse').danfse(nota.codigo, {}, ctx) : await require('./nfe')[nota.tipo].pdf(nota.codigo, {}, ctx);
	return { filename: r.nome, content: r.buffer, contentType: 'application/pdf' };
}

/**
 * Envia. `dados`: { para, mensagem }. Devolve { nota, enviado_para, data_envio, envio_anterior, pdf, aviso, assunto }. O PDF que não pôde
 * ser gerado não impede o envio do XML (que é o documento fiscal): vira aviso.
 */
async function enviar(fatur, dados = {}, { http, env, transportar } = {}) {
	const para = separar(dados.para);
	const erros = [];
	if (!para.length) erros.push('Informe o e-mail do destinatário.');
	const invalidos = para.filter((x) => !EMAIL_VALIDO.test(x));
	if (invalidos.length) erros.push(`E-mail inválido: ${invalidos.join(', ')}.`);
	if (para.length > MAXIMO) erros.push(`Informe no máximo ${MAXIMO} destinatários.`);
	if (erros.length) throw new ErroDocumento(422, erros.join(' '), { erros });

	const nota = await notaXml.lerNota(fatur);
	const { impedimentos, xml } = await conferir(nota);
	if (impedimentos.length) throw new ErroDocumento(422, impedimentos[0], { erros: impedimentos });
	const smtp = await smtpDa(nota.filial);
	if (smtp.erro) throw new ErroDocumento(422, `A conta de e-mail da empresa não está completa. Configure em ${CAMINHO_CONTA}.`, { codigo: 'sem_conta_email' });
	const [p, anterior] = await Promise.all([comum.lerParametros(nota.filial), envioAnterior(nota)]);

	const anexos = [{ filename: `${nota.chave || `${nota.tipo}-${nota.numero}`}-${nota.tipo === 'nfse' ? 'nfse' : 'nfe'}.xml`, content: xml, contentType: 'application/xml' }];
	let aviso = '';
	if (p.geraPdf && await usaSysnf(nota)) {
		try { anexos.push(await gerarPdf(nota, { http, env })); } catch (e) { aviso = `O ${PDF[nota.tipo]} não foi anexado: ${e.message}`; }
	}
	const numero = `${nota.numero}${nota.serie ? `, série ${nota.serie}` : ''}`;
	const mensagem = texto(dados.mensagem).slice(0, 2000);
	const titulo = assunto(p, nota).replace(/\s+/g, ' ').slice(0, 200);
	const html = `<p>Olá,</p><p>Segue em anexo o XML ${anexos.length > 1 ? `e o ${PDF[nota.tipo]} ` : ''}da ${nota.nome} nº ${escapar(numero)}${p.empresa ? `, emitida por ${escapar(p.empresa)}` : ''}.</p>`
		+ (nota.homologacao ? '<p><b>Documento emitido em ambiente de homologação, sem valor fiscal.</b></p>' : '')
		+ (mensagem ? `<p style="white-space:pre-line">${escapar(mensagem)}</p>` : '')
		+ (nota.chave ? `<p>Chave de acesso: <b>${escapar(nota.chave)}</b><br>${CONSULTA[nota.tipo]}</p>` : '');
	try {
		const mandar = transportar || ((transporte, m) => nodemailer.createTransport(transporte).sendMail(m));
		await mandar(smtp.transporte, { from: smtp.de, to: para.join(', '), subject: titulo, html, attachments: anexos });
	} catch (e) {
		console.error(`E-mail da ${nota.nome}:`, e.message);
		throw new ErroDocumento(502, `O servidor de e-mail da empresa não aceitou o envio: ${e.message}. Confira a conta em ${CAMINHO_CONTA}.`, { codigo: 'email_recusado' });
	}
	const hoje = hojeBrasilia();
	// O e-mail já saiu: falha ao gravar a data não pode parecer falha no envio (o usuário mandaria de novo)
	try { await b.executar(`UPDATE ${PRI()}.cad_nf SET ${COLUNA_ENVIO[nota.tipo]} = :d WHERE CODIGO = :f`, { d: hoje, f: int(nota.codigo) }); } catch (e) {
		console.error(`E-mail da ${nota.nome} enviado, data não gravada:`, e.message);
		aviso = [aviso, 'A data do envio não foi gravada na nota.'].filter(Boolean).join(' ');
	}
	return { nota, enviado_para: para, data_envio: hoje, envio_anterior: anterior, pdf: anexos.length > 1, aviso, assunto: titulo };
}

module.exports = { previa, enviar, assunto, COLUNA_ENVIO };
