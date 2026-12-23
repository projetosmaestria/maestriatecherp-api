const nodemailer = require('nodemailer');
const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const correio = require('../vendas/orcamento_email');

/*
 * E-mails do orçamento/pedido de compra (cad_comp), como o SAX desktop (VENDAS/ORCA_PED_COMPRA.pas):
 *
 *   sugestao(codigo)                 dados do "Enviar por e-mail" ao fornecedor: destinatário, mensagem e conta que envia
 *   enviarAoFornecedor(codigo, ...)  manda o e-mail com o PDF e os anexos escolhidos
 *   avisarComprador(codigo, evento)  e-mail ao comprador ao aprovar, finalizar, reprovar e cancelar (EmailStatusOC)
 *
 * Conta: a de orçamentos da empresa do registro e, sem ela, a de notas e documentos (as mesmas de
 * services/vendas/orcamento_email.js). As respostas do fornecedor vão para o e-mail do comprador.
 * Destinatário sugerido: fornecedor.EMAIL ou, na compra automática (cad_comp.COMPRA_AUTOMATICA = S),
 * fornecedor.EMAIL_COMPRA_AUTOMATICA, como em DADOS.pas (EnviarEmailOrcamento).
 *
 * Aviso ao comprador, pelos parâmetros da empresa: ENVIA_STATUS_ORDEM_COMPRA = S liga todos; aprovar exige também
 * ENVIA_EMAIL_APROVA_PED_COMPRA e finalizar, ENVIA_EMAIL_FINALIZA_PED_COMPRA. Falha no e-mail nunca desfaz a ação.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db.query(sql, { replacements, type: QueryTypes.SELECT });
const t = (v) => String(v ?? '').replace(/\0/g, '').trim();
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const quantidade = (v) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const dataBr = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || '')) && String(d) > '1900-01-01' ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const sim = (v) => t(v).toUpperCase() === 'S';

const MAX_DESTINATARIOS = 5;
const MAX_MENSAGEM = 3000;
// Limite usual dos servidores de e-mail é 25 MB já codificados: 18 MB de arquivos
const MAX_ANEXOS = 18 * 1024 * 1024;

/** Separa os e-mails digitados (vírgula, ponto e vírgula, espaço ou linha). Devolve { lista, invalidos }. */
function lerEmails(valor) {
	const vistos = new Set();
	const lista = [];
	const invalidos = [];
	for (const e of String(valor ?? '').split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean)) {
		if (vistos.has(e.toLowerCase())) continue;
		vistos.add(e.toLowerCase());
		(correio.EMAIL_VALIDO.test(e) ? lista : invalidos).push(e);
	}
	return { lista, invalidos };
}

/** Confere para, cópia e mensagem do envio. Devolve { erros, para, cc, mensagem }. */
function conferirEnvio(corpo = {}) {
	const erros = [];
	const para = lerEmails(corpo.para);
	const cc = lerEmails(corpo.cc);
	const mensagem = t(corpo.mensagem);
	if (!para.lista.length && !para.invalidos.length) erros.push('Informe o e-mail do fornecedor.');
	const invalidos = [...para.invalidos, ...cc.invalidos];
	if (invalidos.length) erros.push(`E-mail inválido: ${invalidos.join(', ')}.`);
	if (para.lista.length > MAX_DESTINATARIOS) erros.push(`Informe até ${MAX_DESTINATARIOS} destinatários.`);
	if (cc.lista.length > MAX_DESTINATARIOS) erros.push(`Informe até ${MAX_DESTINATARIOS} e-mails em cópia.`);
	if (!mensagem) erros.push('Escreva a mensagem do e-mail.');
	if (mensagem.length > MAX_MENSAGEM) erros.push(`A mensagem deve ter até ${MAX_MENSAGEM.toLocaleString('pt-BR')} caracteres.`);
	const jaVai = new Set(para.lista.map((e) => e.toLowerCase()));
	return { erros, para: para.lista, cc: cc.lista.filter((e) => !jaVai.has(e.toLowerCase())), mensagem };
}

/** Conta da empresa: a de orçamentos ou, sem ela completa, a de notas e documentos. Lança ErroEmail 422 sem nenhuma. */
async function contaDaCompra(filial) {
	const empresa = await correio.contaEmpresa(filial);
	const conta = empresa && ((empresa.orcamento && empresa.orcamento.conta) || (empresa.nfe && empresa.nfe.conta));
	if (!conta) {
		const falta = (empresa && empresa.orcamento && empresa.orcamento.faltando) || [];
		throw new correio.ErroEmail(422, `A empresa ${filial || 'do registro'} não tem conta de e-mail para orçamentos${falta.length ? ` completa (falta ${falta.join(', ')})` : ''}. Configure em ${correio.CAMINHO_EMPRESA}.`);
	}
	return { conta: { ...conta }, empresa: empresa.nome };
}

/** Registro com fornecedor, comprador e parâmetros. Sem empresa vale a 1, como o desktop (DADOS.pas). */
async function cabecalho(codigo) {
	const [c] = await consultar(`
		SELECT c.CODIGO codigo, COALESCE(NULLIF(c.FILIAL, 0), 1) filial, c.SITUACAO situacao, c.COMPRA_AUTOMATICA compra_automatica, TRIM(c.CONTATO) contato, c.TOTAL_GERAL total,
		       IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) previsao,
		       c.DATA_RECEB < CURDATE() previsao_vencida,
		       IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) fornecedor,
		       TRIM(f.EMAIL) fornecedor_email, TRIM(f.EMAIL_COMPRA_AUTOMATICA) fornecedor_email_auto,
		       COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) comprador, TRIM(v.EMAIL) comprador_email,
		       e.ENVIA_STATUS_ORDEM_COMPRA avisa, e.ENVIA_EMAIL_APROVA_PED_COMPRA avisa_aprovar, e.ENVIA_EMAIL_FINALIZA_PED_COMPRA avisa_finalizar
		  FROM ${P()}_principal.cad_comp c
		  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = COALESCE(NULLIF(c.FILIAL, 0), 1)
		  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = c.FORNECEDOR
		  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.COMPRADOR AND c.COMPRADOR > 0
		 WHERE c.CODIGO = :codigo`, { codigo });
	return c || null;
}

const nomeDoc = (pedido) => (pedido ? 'pedido de compra' : 'orçamento de compra');
const assuntoDe = (c, pedido, empresa) => `${pedido ? 'Pedido' : 'Orçamento'} de compra nº ${c.codigo}${empresa ? ` - ${empresa}` : ''}`.slice(0, 200);

function mensagemPadrao(c, pedido, empresa) {
	const quem = t(c.contato) || t(c.fornecedor);
	return [
		`Olá${quem ? `, ${quem}` : ''}!`,
		`Segue em anexo o ${nomeDoc(pedido)} nº ${c.codigo}${empresa ? ` da ${empresa}` : ''}.`,
		pedido
			? `${dataBr(c.previsao) && !c.previsao_vencida ? `A entrega está prevista para ${dataBr(c.previsao)}. ` : ''}Por favor, confirme o recebimento deste pedido.`
			: 'Por favor, confirme os preços, o prazo de entrega e as condições de pagamento.',
		`Qualquer dúvida, é só responder este e-mail.${t(c.comprador) ? `\n\n${t(c.comprador)}` : ''}`,
	].join('\n\n');
}

/** Dados da janela "Enviar por e-mail". Sem conta configurada, devolve sem_conta com o caminho (o envio também barra). */
async function sugestao(codigo, { pedido }) {
	const c = await cabecalho(codigo);
	const automatica = sim(c.compra_automatica);
	const { lista } = lerEmails(automatica ? c.fornecedor_email_auto : c.fornecedor_email);
	const comprador = lerEmails(c.comprador_email).lista[0] || '';
	let conta = null;
	let semConta = '';
	let empresa = '';
	try {
		const r = await contaDaCompra(c.filial);
		empresa = r.empresa;
		conta = { rotulo: r.conta.rotulo, remetente: r.conta.de.address };
	} catch (erro) {
		if (!(erro instanceof correio.ErroEmail)) throw erro;
		semConta = erro.message;
	}
	const avisos = [];
	if (!lista.length) avisos.push(automatica ? 'O fornecedor não tem o e-mail de compra automática no cadastro.' : 'O fornecedor não tem e-mail no cadastro.');
	if (c.situacao === 'CA') avisos.push(`Este ${pedido ? 'pedido' : 'orçamento'} está cancelado.`);
	if (c.situacao === 'RE') avisos.push('Este orçamento está reprovado.');
	return {
		para: lista.slice(0, MAX_DESTINATARIOS).join(', '), cc: '', fornecedor: t(c.fornecedor), compra_automatica: automatica,
		assunto: assuntoDe(c, pedido, empresa), mensagem: mensagemPadrao(c, pedido, empresa),
		responder_para: comprador, conta, sem_conta: semConta, avisos, tamanho_maximo: MAX_ANEXOS,
	};
}

const moldura = (conteudo) => `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"></head><body style="margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2a37;line-height:1.5">${conteudo}</body></html>`;
const paragrafos = (texto) => String(texto).split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');

async function despachar(conta, mensagem) {
	try {
		await nodemailer.createTransport(conta.transporte).sendMail({ from: conta.de, replyTo: conta.responderPara || undefined, ...mensagem });
	} catch (erro) {
		throw new correio.ErroEmail(502, `O servidor de e-mail (${conta.rotulo}, ${conta.transporte.host}) não aceitou o envio: ${t(erro && erro.message).slice(0, 300)}. Confira a configuração em ${correio.CAMINHO_EMPRESA}.`);
	}
}

/** Envia ao fornecedor. `anexos`: [{ filename, content (Buffer), contentType }] já conferidos. */
async function enviarAoFornecedor(codigo, { pedido, para, cc, mensagem, anexos }) {
	const total = anexos.reduce((s, a) => s + a.content.length, 0);
	if (total > MAX_ANEXOS) {
		throw new correio.ErroEmail(422, `Os arquivos somam ${(total / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB; o e-mail aceita até ${MAX_ANEXOS / 1048576} MB. Desmarque algum anexo.`);
	}
	const c = await cabecalho(codigo);
	const { conta, empresa } = await contaDaCompra(c.filial);
	const comprador = lerEmails(c.comprador_email).lista[0] || '';
	if (comprador && comprador.toLowerCase() !== conta.de.address.toLowerCase()) conta.responderPara = comprador;
	const texto = conta.assinatura ? `${mensagem}\n\n--\n${conta.assinatura}` : mensagem;
	const assunto = assuntoDe(c, pedido, empresa);
	await despachar(conta, {
		to: para.join(', '), cc: cc.length ? cc.join(', ') : undefined, subject: assunto, text: texto,
		html: conta.formato === 'HTML' ? moldura(paragrafos(texto)) : undefined, attachments: anexos,
	});
	return { assunto, remetente: conta.de.address, responder_para: conta.responderPara || null };
}

const EVENTOS = {
	aprovado: { titulo: 'aprovado', pedido: false, liga: (c) => sim(c.avisa_aprovar) },
	finalizado: { titulo: 'finalizado: agora é um pedido', pedido: true, liga: (c) => sim(c.avisa_finalizar) },
	reprovado: { titulo: 'reprovado', pedido: false, liga: () => true },
	cancelado: { titulo: 'cancelado', liga: () => true },
};

/**
 * E-mail ao comprador com a situação e os itens. Devolve o e-mail avisado ou '' (parâmetro desligado, comprador sem
 * e-mail, empresa sem conta ou falha no servidor: só vai para o log, porque a ação já foi gravada).
 */
async function avisarComprador(codigo, evento, { quem = '', motivo = '', pedido = null } = {}) {
	const ev = EVENTOS[evento];
	try {
		const c = ev && await cabecalho(codigo);
		if (!c || !sim(c.avisa) || !ev.liga(c)) return '';
		const para = lerEmails(c.comprador_email).lista[0] || '';
		if (!para) return '';
		const { conta, empresa } = await contaDaCompra(c.filial);
		const itens = await consultar(`
			SELECT TRIM(d.DESCRICAO) descricao, p.PRODUTO produto, TRIM(p.UNIDADE) unidade, p.QUANTIDADE quantidade, p.UNITARIO unitario, p.DESCONTO desconto
			  FROM ${P()}_principal.pro_comp p LEFT JOIN ${P()}_publico.cad_prod d ON d.CODIGO = p.PRODUTO
			 WHERE p.ORDEM = :codigo ORDER BY p.SEQUENCIA LIMIT 200`, { codigo });
		const ehPedido = ev.pedido === undefined ? !!pedido : ev.pedido;
		const titulo = evento === 'finalizado' ? `Orçamento de compra nº ${codigo} ${ev.titulo}` : `${ehPedido ? 'Pedido' : 'Orçamento'} de compra nº ${codigo} ${ev.titulo}`;
		const linhas = [
			['Empresa', empresa], ['Fornecedor', t(c.fornecedor)], ['Total', moeda(c.total)], ['Previsão de entrega', dataBr(c.previsao)],
			['Por', t(quem)], ['Motivo', t(motivo)],
		].filter(([, v]) => v);
		const cel = 'padding:6px 8px;border-bottom:1px solid #e5e9ef;';
		const html = moldura(`<p style="margin:0 0 12px;font-size:16px;font-weight:bold;color:#375265">${esc(titulo)}</p>
			${linhas.map(([r, v]) => `<p style="margin:0 0 4px"><b>${r}:</b> ${esc(v)}</p>`).join('')}
			${itens.length ? `<table cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:13px;margin-top:12px;width:100%;max-width:680px">
				<tr style="background:#f3f6f9;text-align:left"><th style="${cel}">Produto</th><th style="${cel}text-align:right">Qtd.</th><th style="${cel}text-align:right">Total</th></tr>
				${itens.map((i) => `<tr><td style="${cel}">${esc(i.descricao || `Produto ${i.produto}`)}</td><td style="${cel}text-align:right;white-space:nowrap">${quantidade(i.quantidade)} ${esc(i.unidade)}</td><td style="${cel}text-align:right;white-space:nowrap">${moeda(Number(i.quantidade) * Number(i.unitario) - Number(i.desconto))}</td></tr>`).join('')}</table>` : ''}`);
		const texto = [titulo, '', ...linhas.map(([r, v]) => `${r}: ${v}`), '', ...itens.map((i) => `${quantidade(i.quantidade)} ${t(i.unidade)} - ${t(i.descricao) || `Produto ${i.produto}`}`)].join('\n');
		await despachar(conta, { to: para, subject: titulo, text: texto, html: conta.formato === 'HTML' ? html : undefined });
		return para;
	} catch (erro) {
		console.error(`[Compra ${codigo}] e-mail ao comprador (${evento}):`, erro.message);
		return '';
	}
}

module.exports = { MAX_ANEXOS, MAX_MENSAGEM, lerEmails, conferirEnvio, mensagemPadrao, sugestao, enviarAoFornecedor, avisarComprador, ErroEmail: correio.ErroEmail };
