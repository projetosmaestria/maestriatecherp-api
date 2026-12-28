const PDFDocument = require('pdfkit');
const bwip = require('bwip-js');
const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { logoEmpresa } = require('../../etiquetas/dados');

/*
 * Carta de correção da NF-e em PDF (A4, pdfkit), no lugar do EVENTOS.fr3 do desktop: emitente, nota, evento, condições de uso e correção.
 * Recebe o que carta_correcao.js devolve em imprimirPelaChave ou imprimirDaNota.
 */
const PRI = () => bancoEmpresa.banco('principal');
const texto = (v) => String(v ?? '').trim();

const CONDICOES = 'A Carta de Correção é disciplinada pelo § 1º-A do art. 7º do Convênio S/N, de 15 de dezembro de 1970 e pode ser utilizada para regularização de erro ocorrido na emissão de documento fiscal, desde que o erro não esteja relacionado com: '
	+ 'I - as variáveis que determinam o valor do imposto tais como: base de cálculo, alíquota, diferença de preço, quantidade, valor da operação ou da prestação; '
	+ 'II - a correção de dados cadastrais que implique mudança do remetente ou do destinatário; III - a data de emissão ou de saída.';

const cnpjFormatado = (v) => texto(v).replace(/\D/g, '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
const emGrupos = (chave) => chave.replace(/(\d{4})(?=\d)/g, '$1 ');

/** Data e hora de Brasília, qualquer que seja o fuso do servidor. */
function dataHoraBr(v) {
	const d = new Date(v);
	if (!v || Number.isNaN(d.getTime())) return 'Não informada';
	return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).replace(',', '');
}

async function emitente(filial) {
	const [e] = await b.consultar(`SELECT TRIM(RAZAO_SOCIAL) razao, TRIM(CNPJ) cnpj, TRIM(INSCRICAO) ie, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) uf, TRIM(TELEFONE) telefone
		FROM ${PRI()}.empresas WHERE FILIAL = :f LIMIT 1`, { f: Number(filial) || 0 });
	return e || {};
}

function desenhar(doc, d, e, logo) {
	const M = 36;
	const W = doc.page.width - 2 * M;
	let y = M;
	const caixa = (x, largura, altura, rotulo, valor, { tamanho = 9.5, negrito = false } = {}) => {
		doc.lineWidth(0.6).strokeColor('#000').rect(x, y, largura, altura).stroke();
		doc.font('Helvetica').fontSize(6.5).fillColor('#444').text(rotulo, x + 4, y + 3, { width: largura - 8, lineBreak: false });
		doc.font(negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamanho).fillColor('#000').text(texto(valor) || '-', x + 4, y + 13, { width: largura - 8, height: altura - 14, ellipsis: true });
	};
	const linha = (altura, itens) => {
		let x = M;
		for (const [parte, rotulo, valor, opcoes] of itens) { caixa(x, W * parte, altura, rotulo, valor, opcoes); x += W * parte; }
		y += altura;
	};
	const titulo = (t) => { doc.font('Helvetica-Bold').fontSize(8).fillColor('#000').text(t, M, y + 8); y += 20; };

	// Emitente e título
	doc.lineWidth(0.6).rect(M, y, W, 84).stroke();
	let x = M + 8;
	if (logo) {
		try { doc.image(logo, x, y + 10, { fit: [100, 64] }); x += 110; } catch (erro) { /* logo inválido: sai sem */ }
	}
	const larguraEmitente = M + W * 0.6 - x;
	doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#000').text(texto(e.razao), x, y + 10, { width: larguraEmitente });
	doc.font('Helvetica').fontSize(8).text([
		[[e.endereco, e.numero].filter(Boolean).join(', '), e.bairro].filter(Boolean).join(' - '), [e.cidade, e.uf].filter(Boolean).join('/'),
		[e.cnpj && `CNPJ ${cnpjFormatado(e.cnpj)}`, e.ie && `IE ${e.ie}`].filter(Boolean).join('  '), e.telefone && `Telefone ${e.telefone}`,
	].filter(Boolean).join('\n'), x, doc.y + 3, { width: larguraEmitente, height: 48, ellipsis: true });
	const xt = M + W * 0.62;
	doc.font('Helvetica-Bold').fontSize(14).text('CARTA DE CORREÇÃO ELETRÔNICA', xt, y + 16, { width: W * 0.38 - 8, align: 'center' });
	doc.font('Helvetica').fontSize(7.5).text('Não possui valor fiscal. Simples representação do evento indicado abaixo. Consulte a autenticidade no portal nacional da NF-e: www.nfe.fazenda.gov.br/portal', xt, y + 52, { width: W * 0.38 - 8, align: 'center' });
	y += 84;

	if (d.carta.ambiente === 'homologacao') {
		doc.font('Helvetica-Bold').fontSize(11).fillColor('#b00020').text('EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO (TESTES) - SEM VALOR FISCAL', M, y + 8, { width: W, align: 'center' }).fillColor('#000');
		y += 24;
	}

	titulo('NOTA FISCAL ELETRÔNICA - NF-e');
	const [ano, mes] = d.emissao.split('-');
	linha(30, [[0.2, 'MODELO', '55'], [0.2, 'SÉRIE', String(d.serie)], [0.3, 'NÚMERO', String(d.numero)], [0.3, 'MÊS/ANO DA EMISSÃO', `${mes}/${ano}`]]);
	const m = bwip.raw({ bcid: 'code128', text: d.chave })[0];
	const modulo = (W * 0.42 - 16) / m.sbs.reduce((s, v) => s + v, 0);
	caixa(M, W * 0.58, 44, 'CHAVE DE ACESSO', emGrupos(d.chave), { tamanho: 9 });
	doc.rect(M + W * 0.58, y, W * 0.42, 44).stroke();
	let cx = M + W * 0.58 + 8;
	m.sbs.forEach((v, i) => { if (i % 2 === 0) doc.rect(cx, y + 6, v * modulo, 32); cx += v * modulo; });
	doc.fill('#000');
	y += 44;

	titulo('CARTA DE CORREÇÃO');
	linha(30, [[0.18, 'SEQUÊNCIA', String(d.carta.sequencia), { negrito: true }], [0.36, 'PROTOCOLO', d.carta.protocolo], [0.46, 'DATA E HORA DO REGISTRO (BRASÍLIA)', dataHoraBr(d.carta.data)]]);

	titulo('CONDIÇÕES DE USO');
	doc.font('Helvetica').fontSize(8.5);
	const altCondicoes = doc.heightOfString(CONDICOES, { width: W - 16, align: 'justify' }) + 14;
	doc.rect(M, y, W, altCondicoes).stroke();
	doc.text(CONDICOES, M + 8, y + 7, { width: W - 16, align: 'justify' });
	y += altCondicoes;

	titulo('CORREÇÃO');
	doc.font('Helvetica').fontSize(11);
	const altCorrecao = Math.max(doc.heightOfString(d.carta.correcao, { width: W - 20, lineGap: 2 }) + 20, 90);
	doc.rect(M, y, W, altCorrecao).stroke();
	doc.text(d.carta.correcao, M + 10, y + 10, { width: W - 20, lineGap: 2 });
	y += altCorrecao;
	doc.font('Helvetica').fontSize(7.5).fillColor('#444').text('Quando há mais de uma carta de correção para a mesma nota, vale a última: ela substitui as anteriores.', M, y + 8, { width: W });
}

/** { buffer, nome } */
async function pdf(d) {
	const [e, logo] = await Promise.all([emitente(d.filial), logoEmpresa(d.filial).catch(() => null)]);
	const doc = new PDFDocument({ size: 'A4', margin: 36, info: { Title: `Carta de correção ${d.carta.sequencia} da NF-e ${d.numero}`, Author: texto(e.razao) } });
	const partes = [];
	doc.on('data', (c) => partes.push(c));
	const fim = new Promise((ok) => doc.on('end', () => ok(Buffer.concat(partes))));
	desenhar(doc, d, e, logo);
	doc.end();
	return { buffer: await fim, nome: `CartaCorrecao_${d.chave}_${d.carta.sequencia}.pdf` };
}

module.exports = { pdf, dataHoraBr };
