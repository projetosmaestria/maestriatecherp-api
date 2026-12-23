/*
 * 2ª via do boleto em PDF (pdfkit + bwip-js), sem banco: recebe os dados já montados (cobranca/dados.js).
 *
 * O boleto foi gerado e registrado pelo SAX desktop (ACBr): aqui só é redesenhado a partir da linha digitável e do
 * nosso número gravados no título (ct_receb.LINHA_DIGITAVEL / NUM_BLOQUETO). O código de barras (ITF, 44 dígitos)
 * sai da própria linha digitável, então o boleto paga exatamente o que o banco registrou; valor e vencimento
 * impressos são os do código de barras.
 *
 * Layout padrão FEBRABAN em A4: recibo do pagador em cima e ficha de compensação embaixo, um boleto por página.
 */
const PDFDocument = require('pdfkit');
const bwip = require('bwip-js');

const MM = 72 / 25.4;
const pt = (mm) => mm * MM;

const BANCOS = {
	'001': ['Banco do Brasil', '9'], '033': ['Santander', '7'], '041': ['Banrisul', '8'], '070': ['BRB', '1'], '077': ['Banco Inter', '9'],
	'084': ['Uniprime', '1'], '085': ['Ailos', '1'], '097': ['CrediSIS', '3'], '104': ['Caixa', '0'], '133': ['Cresol', '3'],
	'136': ['Unicred', '8'], '208': ['BTG Pactual', '1'], '237': ['Bradesco', '2'], '246': ['ABC Brasil', '1'], '260': ['Nu Pagamentos', '8'],
	'336': ['C6 Bank', '0'], '341': ['Itaú', '7'], '389': ['Mercantil do Brasil', '1'], '399': ['HSBC', '9'], '422': ['Safra', '7'],
	'633': ['Rendimento', '1'], '707': ['Daycoval', '2'], '745': ['Citibank', '5'], '748': ['Sicredi', 'X'], '756': ['Sicoob', '0'],
};

const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const t = (v) => String(v === undefined || v === null ? '' : v).trim();

/** Linha digitável formatada: 00000.00000 00000.000000 00000.000000 0 00000000000000 */
function linhaFormatada(linha) {
	const d = String(linha || '').replace(/\D/g, '');
	if (d.length !== 47) return t(linha);
	return `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ${d.slice(21, 26)}.${d.slice(26, 32)} ${d[32]} ${d.slice(33)}`;
}

function bancoDoCodigo(codigoBarras) {
	const cod = String(codigoBarras || '').slice(0, 3);
	const [nome, dv] = BANCOS[cod] || ['', ''];
	return { codigo: cod, nome, rotulo: dv ? `${cod}-${dv}` : cod };
}

/** Desenha um campo com rótulo pequeno no canto e o valor abaixo. */
function campo(doc, x, y, w, h, rotulo, valor, opcoes = {}) {
	doc.lineWidth(0.5).strokeColor('#000').rect(x, y, w, h).stroke();
	doc.font('Helvetica').fontSize(5.5).fillColor('#333').text(rotulo, x + 2, y + 1.5, { width: w - 4, lineBreak: false, ellipsis: true });
	// Valor numa linha só: diminui a fonte até caber (mínimo 5,5) e corta com reticências se ainda passar
	const fonte = opcoes.negrito ? 'Helvetica-Bold' : 'Helvetica';
	let tamanho = opcoes.tamanho || 8;
	const texto = t(valor);
	doc.font(fonte).fontSize(tamanho);
	while (tamanho > 5.5 && doc.widthOfString(texto) > w - 4) { tamanho -= 0.5; doc.fontSize(tamanho); }
	doc.fillColor('#000').text(texto, x + 2, y + h - tamanho - 2.5, { width: w - 4, height: tamanho + 1, align: opcoes.alinhar || 'left', lineBreak: false, ellipsis: true });
}

/** Código de barras ITF (2 de 5 intercalado) dos 44 dígitos, em vetor, com a largura e a altura do padrão. */
function barras(doc, codigo, x, y, largura, altura) {
	const m = bwip.raw({ bcid: 'interleaved2of5', text: codigo, includecheck: false })[0];
	const modulos = m.sbs.reduce((s, v) => s + v, 0);
	const mod = largura / modulos;
	let cx = x;
	doc.fillColor('#000');
	m.sbs.forEach((larg, i) => {
		if (i % 2 === 0) doc.rect(cx, y, larg * mod, altura);
		cx += larg * mod;
	});
	doc.fill();
}

function cabecalhoBanco(doc, x, y, largura, banco, direita) {
	doc.font('Helvetica-Bold').fontSize(11).fillColor('#000').text(banco.nome || `Banco ${banco.codigo}`, x, y + 6, { width: pt(48), lineBreak: false, ellipsis: true });
	doc.moveTo(x + pt(50), y + 2).lineTo(x + pt(50), y + pt(8)).lineWidth(1).stroke();
	doc.font('Helvetica-Bold').fontSize(13).text(banco.rotulo, x + pt(51), y + 5, { width: pt(18), align: 'center', lineBreak: false });
	doc.moveTo(x + pt(70), y + 2).lineTo(x + pt(70), y + pt(8)).lineWidth(1).stroke();
	doc.font('Helvetica-Bold').fontSize(direita.length > 30 ? 10 : 9).text(direita, x + pt(72), y + 6, { width: largura - pt(72), align: 'right', lineBreak: false });
	doc.moveTo(x, y + pt(8)).lineTo(x + largura, y + pt(8)).lineWidth(1).stroke();
	return y + pt(8);
}

/** Texto livre do tipo de recebimento na área vazia do recibo do pagador (linhas e limites de texto_boleto/motor.js). */
function textoLivre(doc, linhas, x, y) {
	(linhas || []).forEach((trechos, i) => {
		let cx = x;
		trechos.forEach((trecho) => {
			doc.font(trecho.b ? 'Courier-Bold' : 'Courier').fontSize(7).fillColor('#000').text(trecho.t, cx, y + i * 7.8, { lineBreak: false });
			cx += trecho.t.length * 4.2;
		});
	});
}

/** Uma página: recibo do pagador + ficha de compensação. */
function desenharBoleto(doc, b) {
	const x = pt(10);
	const largura = doc.page.width - pt(20);
	const banco = bancoDoCodigo(b.codigo_barras);
	const linha = linhaFormatada(b.linha_digitavel);
	const pagador = [b.pagador.nome, b.pagador.documento ? `CNPJ/CPF ${b.pagador.documento}` : ''].filter(Boolean).join(' - ');
	const beneficiario = [b.beneficiario.nome, b.beneficiario.documento ? `CNPJ ${b.beneficiario.documento}` : ''].filter(Boolean).join(' - ');

	// ---- Recibo do pagador
	let y = pt(10);
	doc.font('Helvetica').fontSize(7).fillColor('#555').text('2ª via emitida pelo MaestriaTech', x, y, { width: largura, align: 'right' });
	y = cabecalhoBanco(doc, x, y + 6, largura, banco, 'Recibo do Pagador');
	const h = pt(8.5);
	const c1 = largura * 0.5;
	campo(doc, x, y, c1, h, 'Beneficiário', beneficiario);
	campo(doc, x + c1, y, largura * 0.25, h, 'Agência / Código do beneficiário', b.agencia_codigo);
	campo(doc, x + c1 + largura * 0.25, y, largura * 0.25, h, 'Vencimento', dataBr(b.vencimento), { negrito: true, alinhar: 'right' });
	y += h;
	campo(doc, x, y, c1, h, 'Pagador', pagador);
	campo(doc, x + c1, y, largura * 0.25, h, 'Nosso número', b.nosso_numero, { alinhar: 'right' });
	campo(doc, x + c1 + largura * 0.25, y, largura * 0.25, h, '(=) Valor do documento', moeda(b.valor), { negrito: true, alinhar: 'right' });
	y += h;
	campo(doc, x, y, largura * 0.25, h, 'Nº do documento', b.documento);
	campo(doc, x + largura * 0.25, y, largura * 0.25, h, 'Data do documento', dataBr(b.data_documento));
	campo(doc, x + c1, y, largura * 0.5, h, 'Endereço do beneficiário', b.beneficiario.endereco, { tamanho: 7 });
	y += h + 4;
	doc.font('Helvetica-Bold').fontSize(9).fillColor('#000').text(linha, x, y, { width: largura, align: 'right' });
	doc.font('Helvetica').fontSize(6).fillColor('#555').text('Autenticação mecânica', x, y + 14, { width: largura, align: 'right' });

	textoLivre(doc, b.texto_livre, x, y + 24);

	// Linha de corte
	y = pt(100);
	doc.save().dash(3, { space: 3 }).moveTo(x, y).lineTo(x + largura, y).lineWidth(0.5).strokeColor('#777').stroke().restore();
	doc.font('Helvetica').fontSize(6).fillColor('#777').text('Corte na linha pontilhada', x, y + 2, { width: largura, align: 'right' });

	// ---- Ficha de compensação
	y = pt(108);
	y = cabecalhoBanco(doc, x, y, largura, banco, linha);
	const cE = largura * 0.72;
	const cD = largura - cE;
	campo(doc, x, y, cE, h, 'Local de pagamento', b.local_pagamento || 'Pagável em qualquer banco até o vencimento');
	campo(doc, x + cE, y, cD, h, 'Vencimento', dataBr(b.vencimento), { negrito: true, alinhar: 'right' });
	y += h;
	campo(doc, x, y, cE, h, 'Beneficiário', beneficiario);
	campo(doc, x + cE, y, cD, h, 'Agência / Código do beneficiário', b.agencia_codigo, { alinhar: 'right' });
	y += h;
	const q = cE / 5;
	campo(doc, x, y, q, h, 'Data do documento', dataBr(b.data_documento));
	campo(doc, x + q, y, q * 1.2, h, 'Nº do documento', b.documento);
	campo(doc, x + q * 2.2, y, q * 0.8, h, 'Espécie doc.', b.especie_documento || 'DM');
	campo(doc, x + q * 3, y, q * 0.6, h, 'Aceite', b.aceite || 'N');
	campo(doc, x + q * 3.6, y, q * 1.4, h, 'Data do processamento', dataBr(b.data_processamento));
	campo(doc, x + cE, y, cD, h, 'Nosso número', b.nosso_numero, { alinhar: 'right' });
	y += h;
	campo(doc, x, y, q, h, 'Uso do banco', '');
	campo(doc, x + q, y, q * 1.2, h, 'Carteira', b.carteira);
	campo(doc, x + q * 2.2, y, q * 0.8, h, 'Espécie', 'R$');
	campo(doc, x + q * 3, y, q * 0.6, h, 'Quantidade', '');
	campo(doc, x + q * 3.6, y, q * 1.4, h, 'Valor', '');
	campo(doc, x + cE, y, cD, h, '(=) Valor do documento', moeda(b.valor), { negrito: true, alinhar: 'right' });
	y += h;

	// Instruções (bloco alto à esquerda) e os campos de desconto/acréscimos à direita
	const altInstr = h * 5;
	doc.lineWidth(0.5).rect(x, y, cE, altInstr).stroke();
	doc.font('Helvetica').fontSize(5.5).fillColor('#333').text('Instruções (texto de responsabilidade do beneficiário)', x + 2, y + 1.5, { width: cE - 4 });
	doc.font('Helvetica').fontSize(7.5).fillColor('#000').text(t(b.instrucoes), x + 3, y + 10, { width: cE - 6, height: altInstr - 12, ellipsis: true });
	['(-) Desconto / Abatimento', '(-) Outras deduções', '(+) Mora / Multa', '(+) Outros acréscimos', '(=) Valor cobrado']
		.forEach((r, i) => campo(doc, x + cE, y + h * i, cD, h, r, ''));
	y += altInstr;

	// Pagador
	const altPag = h * 2;
	doc.lineWidth(0.5).rect(x, y, largura, altPag).stroke();
	doc.font('Helvetica').fontSize(5.5).fillColor('#333').text('Pagador', x + 2, y + 1.5);
	doc.font('Helvetica').fontSize(8).fillColor('#000').text(pagador, x + 3, y + 9, { width: largura - 6, lineBreak: false, ellipsis: true })
		.text(t(b.pagador.endereco), x + 3, y + 19, { width: largura - 6, lineBreak: false, ellipsis: true });
	doc.font('Helvetica').fontSize(5.5).fillColor('#333').text('Sacador/Avalista', x + 2, y + altPag - 8);
	y += altPag + 3;

	doc.font('Helvetica').fontSize(6).fillColor('#555').text('Autenticação mecânica - Ficha de Compensação', x, y, { width: largura, align: 'right' });
	barras(doc, b.codigo_barras, x, y + 10, pt(103), pt(13));
}

/** Gera o PDF (Buffer) com um boleto por página. */
function gerar(boletos, { titulo = 'Boleto' } = {}) {
	return new Promise((resolve, reject) => {
		const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false, info: { Title: titulo, Producer: 'MaestriaTech' } });
		const partes = [];
		doc.on('data', (p) => partes.push(p));
		doc.on('end', () => resolve(Buffer.concat(partes)));
		doc.on('error', reject);
		try {
			boletos.forEach((b) => { doc.addPage(); desenharBoleto(doc, b); });
			doc.end();
		} catch (erro) {
			reject(erro);
		}
	});
}

module.exports = { gerar, desenharBoleto, linhaFormatada, bancoDoCodigo };
