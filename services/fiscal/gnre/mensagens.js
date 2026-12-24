const { ler, primeiro, todos, valor, filho } = require('../../vendas/impressao_faturamento/danfe/xml');
const { num, texto } = require('./regras');

/*
 * Mensagens do Portal GNRE (leiaute 2.00, SOAP 1.2) e a leitura das respostas. Funções puras: sem rede e sem banco.
 * Fontes: manual de integração 2.18; schemas lote_gnre_v2.00, dados_gnre_v2.00, lote_gnre_consulta_v1.00,
 * lote_gnre_recibo_v1.00 e lote_gnre_result_v2.00 (cópia pública do ACBr); e o formato das guias que o desktop já autorizou.
 * A ordem dos campos é obrigatória no schema. A guia não é assinada: quem identifica o contribuinte é o certificado do TLS.
 */

const NS = 'http://www.gnre.pe.gov.br';
const ACOES = { RECEPCAO: `${NS}/webservice/GnreLoteRecepcao`, RESULTADO: `${NS}/webservice/GnreResultadoLote` };
const TAMANHO_MAXIMO = 600 * 1024;

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const escapar = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Texto como o schema aceita: sem quebra, tabulação nem espaço nas pontas, no tamanho máximo. */
const limpo = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const tag = (nome, v) => (v === '' || v === null || v === undefined ? '' : `<${nome}>${escapar(v)}</${nome}>`);
const decimal = (v) => num(v).toFixed(2);
/** Município do IBGE sem o código da UF (5 dígitos), ou ''. */
const municipio = (v) => { const d = soDigitos(v); return d.length === 7 ? d.slice(2) : ''; };

function identificacao(documento, ie = '') {
	const d = soDigitos(documento);
	return `<identificacao>${d.length > 11 ? tag('CNPJ', d) : tag('CPF', d)}${tag('IE', ie)}</identificacao>`;
}

/** Inscrição estadual que o portal aceita (2 a 16 dígitos), ou ''. ISENTO e zeros não vão. */
function inscricao(v) {
	const d = soDigitos(v);
	return /[a-z]/i.test(texto(v)) || !/^\d{2,16}$/.test(d) || !Number(d) ? '' : d;
}

/**
 * Uma guia (TDadosGNRE, do tipo Simples). `d`: { uf, emitente: { cnpj, razao, endereco, ibge, uf, cep, telefone }, receita, detalhamento, documento:
 * { tipo, valor }, produto, periodo, mes, ano, vencimento, valor, destinatario: { documento, ie, nome, ibge }, campoExtra: { codigo, valor } | null, identificador }.
 */
function guia(d) {
	const e = d.emitente;
	const x = d.destinatario;
	const tel = soDigitos(e.telefone);
	return `<TDadosGNRE versao="2.00">${tag('ufFavorecida', d.uf)}<tipoGnre>0</tipoGnre>`
		+ `<contribuinteEmitente>${identificacao(e.cnpj)}${tag('razaoSocial', limpo(e.razao, 60))}${tag('endereco', limpo(e.endereco, 60))}${tag('municipio', municipio(e.ibge))}${tag('uf', e.uf)}${tag('cep', soDigitos(e.cep))}${tel.length >= 6 && tel.length <= 11 ? tag('telefone', tel) : ''}</contribuinteEmitente>`
		+ `<itensGNRE><item>${tag('receita', d.receita)}${tag('detalhamentoReceita', d.detalhamento)}<documentoOrigem tipo="${escapar(d.documento.tipo)}">${escapar(d.documento.valor)}</documentoOrigem>${tag('produto', d.produto)}`
		+ `<referencia><periodo>${num(d.periodo)}</periodo><mes>${String(d.mes).padStart(2, '0')}</mes><ano>${d.ano}</ano><parcela>1</parcela></referencia>`
		+ `${tag('dataVencimento', d.vencimento)}<valor tipo="11">${decimal(d.valor)}</valor><valor tipo="21">${decimal(d.valor)}</valor>`
		+ `<contribuinteDestinatario>${identificacao(x.documento, inscricao(x.ie))}${tag('razaoSocial', limpo(x.nome, 60))}${tag('municipio', municipio(x.ibge))}</contribuinteDestinatario>`
		+ `${d.campoExtra ? `<camposExtras><campoExtra>${tag('codigo', num(d.campoExtra.codigo))}${tag('valor', limpo(d.campoExtra.valor, 100))}</campoExtra></camposExtras>` : ''}</item></itensGNRE>`
		+ `<valorGNRE>${decimal(d.valor)}</valorGNRE>${tag('dataPagamento', d.vencimento)}${tag('identificadorGuia', d.identificador)}</TDadosGNRE>`;
}

function envelope(acao, versao, corpo) {
	return `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">`
		+ `<soap12:Header><gnreCabecMsg xmlns="${acao}"><versaoDados>${versao}</versaoDados></gnreCabecMsg></soap12:Header>`
		+ `<soap12:Body><gnreDadosMsg xmlns="${acao}">${corpo}</gnreDadosMsg></soap12:Body></soap12:Envelope>`;
}

const lote = (guias) => envelope(ACOES.RECEPCAO, '2.00', `<TLote_GNRE xmlns="${NS}" versao="2.00"><guias>${guias.join('')}</guias></TLote_GNRE>`);

/** Consulta do resultado. O PDF só é pedido na impressão, porque deixa a resposta bem mais lenta (manual, 4.2.1). */
const consulta = ({ ambiente, recibo, pdf = false }) => envelope(ACOES.RESULTADO, '2.00',
	`<TConsLote_GNRE xmlns="${NS}"><ambiente>${Number(ambiente) === 1 ? 1 : 2}</ambiente><numeroRecibo>${soDigitos(recibo)}</numeroRecibo><incluirPDFGuias>${pdf ? 'S' : 'N'}</incluirPDFGuias></TConsLote_GNRE>`);

/** Erro do próprio serviço (SOAP Fault): a mensagem não foi aceita. */
class FalhaPortal extends Error {}

/** Elemento `nome` da resposta, venha ele direto no corpo ou como texto (XML escapado ou CDATA). { no, xml } */
function abrirResposta(xml, nome) {
	let atual = String(xml || '');
	for (let nivel = 0; nivel < 3; nivel += 1) {
		const raiz = ler(atual);
		const fault = primeiro(raiz, 'Fault');
		if (fault) throw new FalhaPortal(valor(primeiro(fault, 'Reason') || fault, 'Text') || valor(fault, 'faultstring') || 'falha no serviço');
		const no = raiz.nome === nome ? raiz : primeiro(raiz, nome);
		if (no) return { no, xml: atual };
		const comTexto = [];
		(function andar(n) { if (n.texto && n.texto.includes(nome) && n.texto.includes('<')) comTexto.push(n.texto); n.filhos.forEach(andar); }(raiz));
		if (!comTexto.length) break;
		atual = comTexto[0].trim();
	}
	throw new Error(`A resposta do Portal GNRE não tem ${nome}.`);
}

/** Recibo do envio: { ambiente, codigo, descricao, recibo }. */
function lerRecibo(xml) {
	const { no } = abrirResposta(xml, 'TRetLote_GNRE');
	return { ambiente: num(valor(no, 'ambiente')), codigo: texto(valor(no, 'situacaoRecepcao/codigo')), descricao: texto(valor(no, 'situacaoRecepcao/descricao')), recibo: soDigitos(valor(no, 'recibo/numero')) };
}

/** Primeira guia do resultado em texto, no formato que o desktop grava e imprime (sem prefixo, com a <guia> de fora). */
function xmlDaGuia(xml, identificador) {
	const lista = String(xml).match(/<(?:\w+:)?guia[\s>][\s\S]*?<\/(?:\w+:)?guia>/g) || [];
	const uma = lista.find((g) => identificador && new RegExp(`identificadorGuia>\\s*${identificador}\\s*<`).test(g)) || (lista.length === 1 ? lista[0] : '');
	if (!uma) return '';
	const semPrefixo = uma.replace(/<(\/?)\w+:/g, '<$1').replace(/^<guia[^>]*>/, '<guia versao="2.00">');
	return `<guia versao="2.00" xmlns="${NS}">${semPrefixo}</guia>`;
}

function textoDe(no) { return no ? no.texto + no.filhos.map(textoDe).join('') : ''; }

/** Resultado: { ambiente, codigo, descricao, guia: { situacao, motivos, xml } | null, pdf (Buffer) | null }. */
function lerResultado(xml, identificador = '') {
	const { no, xml: conteudo } = abrirResposta(xml, 'TResultLote_GNRE');
	const resultado = filho(no, 'resultado');
	const guias = todos(resultado, 'guia');
	const g = guias.find((x) => identificador && valor(x, 'identificadorGuia') === String(identificador)) || (guias.length === 1 ? guias[0] : null);
	const base64 = textoDe(filho(resultado, 'pdfGuias')).replace(/\s+/g, '');
	const pdf = base64 ? Buffer.from(base64, 'base64') : null;
	return {
		ambiente: num(valor(no, 'ambiente')), codigo: texto(valor(no, 'situacaoProcess/codigo')), descricao: texto(valor(no, 'situacaoProcess/descricao')),
		guia: g && {
			situacao: texto(valor(g, 'situacaoGuia')), xml: xmlDaGuia(conteudo, identificador),
			motivos: todos(filho(g, 'motivosRejeicao'), 'motivo').map((m) => ({ codigo: texto(valor(m, 'codigo')), descricao: texto(valor(m, 'descricao')), campo: texto(valor(m, 'campo')) })),
		},
		pdf: pdf && pdf.subarray(0, 4).toString('latin1') === '%PDF' ? pdf : null,
	};
}

/** Dados de pagamento guardados na resposta da guia autorizada. */
function pagamento(xmlResposta) {
	const t = String(xmlResposta || '');
	const de = (nome) => { const m = t.match(new RegExp(`<${nome}>([^<]*)</${nome}>`)); return m ? m[1].replace(/&amp;/g, '&').trim() : ''; };
	return { linha_digitavel: soDigitos(de('linhaDigitavel')), pix: de('qrcodePayload'), limite_pagamento: de('dataLimitePagamento') };
}

module.exports = { NS, ACOES, TAMANHO_MAXIMO, FalhaPortal, guia, lote, consulta, lerRecibo, lerResultado, pagamento, inscricao, municipio, limpo, soDigitos };
