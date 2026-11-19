const bwip = require('bwip-js');

/*
 * DANFE (Documento Auxiliar da NF-e) em retrato, A4, desenhado com pdfkit a partir dos dados de danfe/leitura.js.
 * Quadros na ordem do Manual de Orientação do Contribuinte (Anexo II): canhoto, emitente/DANFE/chave de acesso,
 * natureza e protocolo, inscrições, destinatário, fatura, cálculo do imposto, transportador, produtos, ISSQN e dados
 * adicionais. Os produtos continuam nas folhas seguintes (com o cabeçalho repetido); "Folha x/y" é escrita no fim.
 *
 *   const paginas = desenharDanfe(doc, dados)   // doc criado com { size: 'A4', margin: 0, bufferPages: true, autoFirstPage: false }
 *   numerarFolhas(doc, paginas)                  // depois de desenhar, antes de doc.end()
 */

const M = 14; // margem
const ROTULO = 5.2;
const VALOR = 7.6;
const ITEM = 6.3;
const CINZA = '#555555';

const COLUNAS = [
	{ c: 'codigo', t: 'CÓDIGO', w: 45 }, { c: 'descricao', t: 'DESCRIÇÃO DO PRODUTO / SERVIÇO', w: 150, esquerda: true },
	{ c: 'ncm', t: 'NCM/SH', w: 38 }, { c: 'cst', t: 'CST', w: 20 }, { c: 'cfop', t: 'CFOP', w: 22 }, { c: 'unidade', t: 'UN', w: 20 },
	{ c: 'quantidade', t: 'QUANT', w: 38, n: true }, { c: 'unitario', t: 'VALOR UNIT', w: 42, n: true }, { c: 'total', t: 'VALOR TOTAL', w: 42, n: true },
	{ c: 'base_icms', t: 'B.CÁLC ICMS', w: 40, n: true }, { c: 'valor_icms', t: 'VALOR ICMS', w: 32, n: true }, { c: 'valor_ipi', t: 'VALOR IPI', w: 30, n: true },
	{ c: 'aliq_icms', t: 'ALÍQ. ICMS', w: 23, n: true }, { c: 'aliq_ipi', t: 'ALÍQ. IPI', w: 23, n: true },
];

/** Quadro com rótulo pequeno em cima e o valor embaixo. */
function caixa(doc, x, y, w, h, rotulo, valor, { alinhar = 'left', tamanho = VALOR, negrito = false } = {}) {
	doc.lineWidth(0.5).strokeColor('#000').rect(x, y, w, h).stroke();
	doc.font('Helvetica').fontSize(ROTULO).fillColor(CINZA).text(rotulo, x + 2, y + 1.5, { width: w - 4, height: ROTULO + 1, ellipsis: true });
	doc.font(negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamanho).fillColor('#000')
		.text(String(valor ?? ''), x + 2, y + h - tamanho - 2.5, { width: w - 4, align: alinhar, lineBreak: false, ellipsis: true });
}

/** Linha de quadros com larguras proporcionais que ocupam a largura útil. */
function linha(doc, y, h, quadros) {
	const util = doc.page.width - 2 * M;
	const soma = quadros.reduce((s, q) => s + q.p, 0);
	let x = M;
	quadros.forEach((q, i) => {
		const w = i === quadros.length - 1 ? M + util - x : (util * q.p) / soma;
		caixa(doc, x, y, w, h, q.r, q.v, q);
		x += w;
	});
	return y + h;
}

const titulo = (doc, y, texto) => { doc.font('Helvetica-Bold').fontSize(6).fillColor('#000').text(texto, M, y + 1, { lineBreak: false }); return y + 8; };

/** Código de barras CODE-128 (C) da chave de acesso, em vetor. */
function codigoDeBarras(doc, chave, x, y, largura, altura) {
	const m = bwip.raw({ bcid: 'code128', text: chave })[0];
	const modulos = m.sbs.reduce((s, v) => s + v, 0);
	const mod = largura / modulos;
	let cx = x;
	doc.save().fillColor('#000');
	m.sbs.forEach((larg, i) => {
		if (i % 2 === 0) doc.rect(cx, y, larg * mod, altura);
		cx += larg * mod;
	});
	doc.fill().restore();
}

function canhoto(doc, d, y) {
	const util = doc.page.width - 2 * M;
	const wNf = 92;
	const wTexto = util - wNf;
	doc.lineWidth(0.5).rect(M, y, wTexto, 22).stroke();
	doc.font('Helvetica').fontSize(5.6).fillColor('#000').text(
		`RECEBEMOS DE ${d.emitente.nome} OS PRODUTOS E/OU SERVIÇOS CONSTANTES DA NOTA FISCAL ELETRÔNICA INDICADA AO LADO. EMISSÃO: ${d.emissao} VALOR TOTAL: R$ ${d.totais.nota} DESTINATÁRIO: ${d.destinatario.nome} - ${d.destinatario.endereco} ${d.destinatario.bairro} ${d.destinatario.municipio}-${d.destinatario.uf}`,
		M + 2, y + 2, { width: wTexto - 4, height: 19, ellipsis: true },
	);
	caixa(doc, M, y + 22, 110, 22, 'DATA DE RECEBIMENTO', '');
	caixa(doc, M + 110, y + 22, wTexto - 110, 22, 'IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR', '');
	doc.rect(M + wTexto, y, wNf, 44).stroke();
	doc.font('Helvetica-Bold').fontSize(10).text('NF-e', M + wTexto, y + 5, { width: wNf, align: 'center' });
	doc.fontSize(8).text(`Nº ${d.numero}`, M + wTexto, y + 19, { width: wNf, align: 'center' });
	doc.text(`Série ${d.serie}`, M + wTexto, y + 30, { width: wNf, align: 'center' });
	const yCorte = y + 49;
	doc.save().dash(3, { space: 2 }).moveTo(M, yCorte).lineTo(M + util, yCorte).stroke().undash().restore();
	return yCorte + 5;
}

/** Emitente, quadro DANFE e chave de acesso; devolve { y, folha } (folha = posição de "FOLHA x/y"). */
function cabecalho(doc, d, y) {
	const util = doc.page.width - 2 * M;
	const h = 96;
	const wEmit = 220;
	const wDanfe = 92;
	const wChave = util - wEmit - wDanfe;
	// Emitente
	doc.lineWidth(0.5).rect(M, y, wEmit, h).stroke();
	doc.font('Helvetica').fontSize(ROTULO).fillColor(CINZA).text('IDENTIFICAÇÃO DO EMITENTE', M + 2, y + 2);
	doc.font('Helvetica-Bold').fontSize(9).fillColor('#000').text(d.emitente.nome, M + 4, y + 14, { width: wEmit - 8, align: 'center', height: 24, ellipsis: true });
	doc.font('Helvetica').fontSize(7).text(
		[d.emitente.endereco, `${d.emitente.bairro} - ${d.emitente.cep}`, `${d.emitente.municipio} - ${d.emitente.uf}`, d.emitente.fone ? `Fone: ${d.emitente.fone}` : ''].filter(Boolean).join('\n'),
		M + 4, y + 44, { width: wEmit - 8, align: 'center' },
	);
	// DANFE
	const xD = M + wEmit;
	doc.rect(xD, y, wDanfe, h).stroke();
	doc.font('Helvetica-Bold').fontSize(12).text('DANFE', xD, y + 4, { width: wDanfe, align: 'center' });
	doc.font('Helvetica').fontSize(6).text('Documento Auxiliar da\nNota Fiscal Eletrônica', xD + 2, y + 19, { width: wDanfe - 4, align: 'center' });
	doc.fontSize(6.5).text('0 - ENTRADA\n1 - SAÍDA', xD + 8, y + 38);
	doc.rect(xD + 62, y + 38, 16, 15).stroke();
	doc.font('Helvetica-Bold').fontSize(11).text(d.tipo, xD + 62, y + 40, { width: 16, align: 'center' });
	doc.fontSize(8).text(`Nº ${d.numero}`, xD, y + 58, { width: wDanfe, align: 'center' });
	doc.text(`SÉRIE ${d.serie}`, xD, y + 69, { width: wDanfe, align: 'center' });
	const folha = { x: xD, y: y + 80, w: wDanfe };
	// Código de barras e chave
	const xC = xD + wDanfe;
	doc.rect(xC, y, wChave, 38).stroke();
	if (/^\d{44}$/.test(d.chave)) codigoDeBarras(doc, d.chave, xC + 8, y + 5, wChave - 16, 28);
	caixa(doc, xC, y + 38, wChave, 20, 'CHAVE DE ACESSO', d.chave_formatada, { alinhar: 'center', tamanho: 7.4, negrito: true });
	doc.rect(xC, y + 58, wChave, h - 58).stroke();
	doc.font('Helvetica').fontSize(7).text(
		d.contingencia
			? 'DANFE em contingência: impresso em decorrência de problemas técnicos.'
			: 'Consulta de autenticidade no portal nacional da NF-e www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora',
		xC + 4, y + 63, { width: wChave - 8, align: 'center' },
	);
	y += h;
	y = linha(doc, y, 19, [{ p: 3, r: 'NATUREZA DA OPERAÇÃO', v: d.natureza }, { p: 2, r: 'PROTOCOLO DE AUTORIZAÇÃO DE USO', v: d.protocolo, alinhar: 'center' }]);
	y = linha(doc, y, 19, [{ p: 1, r: 'INSCRIÇÃO ESTADUAL', v: d.emitente.ie }, { p: 1, r: 'INSCRIÇÃO ESTADUAL DO SUBST. TRIBUT.', v: d.emitente.ie_st }, { p: 1, r: 'CNPJ / CPF', v: d.emitente.documento }]);
	return { y: y + 3, folha };
}

function destinatario(doc, d, y) {
	const x = d.destinatario;
	y = titulo(doc, y, 'DESTINATÁRIO / REMETENTE');
	y = linha(doc, y, 19, [{ p: 6, r: 'NOME / RAZÃO SOCIAL', v: x.nome }, { p: 2, r: 'CNPJ / CPF', v: x.documento }, { p: 1.3, r: 'DATA DA EMISSÃO', v: d.emissao, alinhar: 'center' }]);
	y = linha(doc, y, 19, [{ p: 4.5, r: 'ENDEREÇO', v: x.endereco }, { p: 2.3, r: 'BAIRRO / DISTRITO', v: x.bairro }, { p: 1.2, r: 'CEP', v: x.cep }, { p: 1.3, r: 'DATA DA SAÍDA/ENTRADA', v: d.saida, alinhar: 'center' }]);
	y = linha(doc, y, 19, [{ p: 3.5, r: 'MUNICÍPIO', v: x.municipio }, { p: 2, r: 'FONE / FAX', v: x.fone }, { p: 0.5, r: 'UF', v: x.uf, alinhar: 'center' }, { p: 2, r: 'INSCRIÇÃO ESTADUAL', v: x.ie }, { p: 1.3, r: 'HORA DA SAÍDA/ENTRADA', v: d.hora_saida, alinhar: 'center' }]);
	return y + 3;
}

function fatura(doc, d, y) {
	if (!d.duplicatas.length) return y;
	y = titulo(doc, y, 'FATURA / DUPLICATAS');
	const util = doc.page.width - 2 * M;
	const porLinha = 7;
	const w = util / porLinha;
	d.duplicatas.forEach((dup, i) => {
		const x = M + (i % porLinha) * w;
		const yy = y + Math.floor(i / porLinha) * 25;
		doc.lineWidth(0.5).rect(x, yy, w, 25).stroke();
		doc.font('Helvetica').fontSize(6).fillColor('#000')
			.text(`Num.: ${dup.numero}\nVenc.: ${dup.vencimento}\nValor: R$ ${dup.valor}`, x + 3, yy + 2.5, { width: w - 6, lineGap: -0.5 });
	});
	return y + Math.ceil(d.duplicatas.length / porLinha) * 25 + 3;
}

function imposto(doc, d, y) {
	const t = d.totais;
	const n = { alinhar: 'right' };
	y = titulo(doc, y, 'CÁLCULO DO IMPOSTO');
	y = linha(doc, y, 19, [
		{ p: 1, r: 'BASE CÁLC. ICMS', v: t.base_icms, ...n }, { p: 1, r: 'VALOR DO ICMS', v: t.valor_icms, ...n }, { p: 1, r: 'BASE CÁLC. ICMS ST', v: t.base_st, ...n },
		{ p: 1, r: 'VALOR ICMS ST', v: t.valor_st, ...n }, { p: 1, r: 'V. IMP. IMPORTAÇÃO', v: t.importacao, ...n }, { p: 1, r: 'V. ICMS UF REMET.', v: t.icms_remet, ...n },
		{ p: 1, r: 'V. FCP UF DEST.', v: t.fcp_dest, ...n }, { p: 1, r: 'VALOR DO PIS', v: t.pis, ...n }, { p: 1.2, r: 'V. TOTAL PRODUTOS', v: t.produtos, ...n },
	]);
	y = linha(doc, y, 19, [
		{ p: 1, r: 'VALOR DO FRETE', v: t.frete, ...n }, { p: 1, r: 'VALOR DO SEGURO', v: t.seguro, ...n }, { p: 1, r: 'DESCONTO', v: t.desconto, ...n },
		{ p: 1, r: 'OUTRAS DESPESAS', v: t.outras, ...n }, { p: 1, r: 'VALOR TOTAL IPI', v: t.ipi, ...n }, { p: 1, r: 'V. ICMS UF DEST.', v: t.icms_dest, ...n },
		{ p: 1, r: 'V. TOT. TRIB.', v: t.tributos, ...n }, { p: 1, r: 'VALOR DA COFINS', v: t.cofins, ...n }, { p: 1.2, r: 'V. TOTAL DA NOTA', v: t.nota, negrito: true, ...n },
	]);
	return y + 3;
}

function transporte(doc, d, y) {
	const t = d.transporte;
	y = titulo(doc, y, 'TRANSPORTADOR / VOLUMES TRANSPORTADOS');
	y = linha(doc, y, 19, [{ p: 4, r: 'NOME / RAZÃO SOCIAL', v: t.nome }, { p: 2, r: 'FRETE', v: t.frete }, { p: 1.2, r: 'CÓDIGO ANTT', v: t.antt }, { p: 1.2, r: 'PLACA DO VEÍCULO', v: t.placa }, { p: 0.5, r: 'UF', v: t.uf_placa, alinhar: 'center' }, { p: 1.8, r: 'CNPJ / CPF', v: t.documento }]);
	y = linha(doc, y, 19, [{ p: 4.5, r: 'ENDEREÇO', v: t.endereco }, { p: 3, r: 'MUNICÍPIO', v: t.municipio }, { p: 0.5, r: 'UF', v: t.uf, alinhar: 'center' }, { p: 2, r: 'INSCRIÇÃO ESTADUAL', v: t.ie }]);
	y = linha(doc, y, 19, [{ p: 1.2, r: 'QUANTIDADE', v: t.quantidade, alinhar: 'right' }, { p: 2, r: 'ESPÉCIE', v: t.especie }, { p: 2, r: 'MARCA', v: t.marca }, { p: 2, r: 'NUMERAÇÃO', v: t.numeracao }, { p: 1.5, r: 'PESO BRUTO', v: t.peso_bruto, alinhar: 'right' }, { p: 1.5, r: 'PESO LÍQUIDO', v: t.peso_liquido, alinhar: 'right' }]);
	return y + 3;
}

/** Altura da linha do item (a descrição quebra em várias linhas). */
function alturaItem(doc, it) {
	doc.font('Helvetica').fontSize(ITEM);
	const hDesc = doc.heightOfString(it.descricao, { width: COLUNAS[1].w - 4 });
	const hCod = doc.heightOfString(it.codigo, { width: COLUNAS[0].w - 4 });
	return Math.max(hDesc, hCod, ITEM) + 3;
}

function cabecalhoItens(doc, y) {
	y = titulo(doc, y, 'DADOS DOS PRODUTOS / SERVIÇOS');
	let x = M;
	doc.lineWidth(0.5);
	COLUNAS.forEach((c) => {
		doc.rect(x, y, c.w, 14).stroke();
		doc.font('Helvetica').fontSize(4.8).fillColor('#000').text(c.t, x + 1, y + 2.5, { width: c.w - 2, align: 'center', height: 11 });
		x += c.w;
	});
	return y + 14;
}

/** Desenha os itens a partir de `inicio` até `limite` (y). Devolve o índice do próximo item. */
function desenharItens(doc, itens, inicio, y, limite) {
	let i = inicio;
	const yInicio = y;
	while (i < itens.length) {
		const h = alturaItem(doc, itens[i]);
		if (y + h > limite) break;
		let x = M;
		COLUNAS.forEach((c) => {
			doc.font('Helvetica').fontSize(ITEM).fillColor('#000')
				.text(String(itens[i][c.c] ?? ''), x + 2, y + 1.5, { width: c.w - 4, align: c.n ? 'right' : c.esquerda ? 'left' : 'center', lineBreak: c.c === 'descricao' || c.c === 'codigo' });
			x += c.w;
		});
		y += h;
		doc.save().lineWidth(0.2).strokeColor('#bbbbbb').moveTo(M, y).lineTo(x, y).stroke().restore();
		i += 1;
	}
	// Moldura e divisões das colunas até o fim da área (como o DANFE: a grade ocupa o quadro todo)
	let x = M;
	doc.lineWidth(0.5).strokeColor('#000');
	COLUNAS.forEach((c) => { doc.moveTo(x, yInicio).lineTo(x, limite).stroke(); x += c.w; });
	doc.moveTo(x, yInicio).lineTo(x, limite).stroke();
	doc.moveTo(M, limite).lineTo(x, limite).stroke();
	return i;
}

function issqn(doc, d, y) {
	if (!d.issqn) return y;
	y = titulo(doc, y, 'CÁLCULO DO ISSQN');
	return linha(doc, y, 19, [
		{ p: 1, r: 'INSCRIÇÃO MUNICIPAL', v: d.issqn.im }, { p: 1, r: 'VALOR TOTAL DOS SERVIÇOS', v: d.issqn.servicos, alinhar: 'right' },
		{ p: 1, r: 'BASE DE CÁLCULO DO ISSQN', v: d.issqn.base, alinhar: 'right' }, { p: 1, r: 'VALOR DO ISSQN', v: d.issqn.valor, alinhar: 'right' },
	]) + 3;
}

/** Dados adicionais no rodapé da folha; devolve o texto que não coube (continua na folha seguinte). */
function dadosAdicionais(doc, texto, y, h) {
	const util = doc.page.width - 2 * M;
	const wInfo = util * 0.68;
	titulo(doc, y - 8, 'DADOS ADICIONAIS');
	doc.lineWidth(0.5).rect(M, y, wInfo, h).stroke();
	doc.rect(M + wInfo, y, util - wInfo, h).stroke();
	doc.font('Helvetica').fontSize(ROTULO).fillColor(CINZA).text('INFORMAÇÕES COMPLEMENTARES', M + 2, y + 1.5);
	doc.text('RESERVADO AO FISCO', M + wInfo + 2, y + 1.5);
	doc.font('Helvetica').fontSize(6.3).fillColor('#000');
	const opcoes = { width: wInfo - 6 };
	const alturaLivre = h - 10;
	if (doc.heightOfString(texto, opcoes) <= alturaLivre) {
		doc.text(texto, M + 3, y + 9, opcoes);
		return '';
	}
	// Corta pelo número de palavras que cabem
	const palavras = texto.split(/\s+/);
	let cabe = palavras.length;
	while (cabe > 0 && doc.heightOfString(`${palavras.slice(0, cabe).join(' ')} (continua)`, opcoes) > alturaLivre) cabe -= Math.max(1, Math.ceil(cabe / 20));
	doc.text(`${palavras.slice(0, cabe).join(' ')} (continua)`, M + 3, y + 9, opcoes);
	return palavras.slice(cabe).join(' ');
}

function marcaDagua(doc, d) {
	const textos = [d.cancelada && 'NF-e CANCELADA', d.homologacao && 'SEM VALOR FISCAL'].filter(Boolean);
	if (!textos.length) return;
	doc.save();
	doc.rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
	doc.font('Helvetica-Bold').fontSize(52).fillColor(d.cancelada ? '#cc0000' : '#999999').opacity(0.18);
	textos.forEach((t, i) => doc.text(t, 0, doc.page.height / 2 - 40 + i * 60, { width: doc.page.width, align: 'center' }));
	doc.restore();
	if (d.homologacao) doc.font('Helvetica-Bold').fontSize(7).fillColor('#000').opacity(1).text('NF-e EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL', M, 4, { width: doc.page.width - 2 * M, align: 'center' });
}

/**
 * Desenha o DANFE no doc (uma ou mais folhas). Devolve { paginas: [índices das páginas], folhas: [posições] } para
 * numerarFolhas.
 */
function desenharDanfe(doc, d) {
	const paginas = [];
	const folhas = [];
	const novaFolha = () => { doc.addPage({ size: 'A4', margin: 0 }); paginas.push(doc.bufferedPageRange().start + doc.bufferedPageRange().count - 1); marcaDagua(doc, d); };
	const ALTURA_ADICIONAIS = 78;
	const fimArea = () => doc.page.height - M;

	novaFolha();
	let y = canhoto(doc, d, M);
	const cab = cabecalho(doc, d, y);
	folhas.push(cab.folha);
	y = destinatario(doc, d, cab.y);
	y = fatura(doc, d, y);
	y = imposto(doc, d, y);
	y = transporte(doc, d, y);
	y = cabecalhoItens(doc, y);
	const reservaRodape = (d.issqn ? 30 : 0) + ALTURA_ADICIONAIS + 10;
	let proximo = desenharItens(doc, d.itens, 0, y, fimArea() - reservaRodape);
	let yRodape = fimArea() - reservaRodape + 3;
	yRodape = issqn(doc, d, yRodape);
	let resto = dadosAdicionais(doc, d.informacoes, yRodape + 8, ALTURA_ADICIONAIS - 8);

	// Folhas seguintes: cabeçalho repetido, os itens que faltam e o resto das informações complementares
	while (proximo < d.itens.length || resto) {
		novaFolha();
		const c = cabecalho(doc, d, M);
		folhas.push(c.folha);
		y = c.y;
		if (proximo < d.itens.length) {
			y = cabecalhoItens(doc, y);
			const limite = resto ? fimArea() - ALTURA_ADICIONAIS - 10 : fimArea();
			proximo = desenharItens(doc, d.itens, proximo, y, limite);
			if (resto) resto = dadosAdicionais(doc, resto, fimArea() - ALTURA_ADICIONAIS + 8, ALTURA_ADICIONAIS - 8);
		} else {
			resto = dadosAdicionais(doc, resto, y + 8, fimArea() - y - 8);
		}
	}
	return { paginas, folhas };
}

/** Escreve "FOLHA x/y" em cada folha do DANFE (o doc precisa de bufferPages: true). */
function numerarFolhas(doc, { paginas, folhas }) {
	paginas.forEach((p, i) => {
		doc.switchToPage(p);
		const f = folhas[i];
		doc.font('Helvetica-Bold').fontSize(7).fillColor('#000').opacity(1).text(`FOLHA ${i + 1}/${paginas.length}`, f.x, f.y, { width: f.w, align: 'center', lineBreak: false });
	});
}

module.exports = { desenharDanfe, numerarFolhas };
