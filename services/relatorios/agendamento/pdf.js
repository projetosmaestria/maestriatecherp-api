const PDFDocument = require('pdfkit');

/*
 * PDF do relatório enviado por e-mail (pdfkit), com o conteúdo do PDF da tela: gráfico em barras, linhas com as faixas
 * dos grupos ou a tabela de totais, total geral e numeração das páginas.
 */

const MARGEM = 32;
const COR = { titulo: '#375265', texto: '#1f2937', fraco: '#4b5563', faixa1: '#dfe6ee', faixa2: '#f3f6fa', zebra: '#fafbfc', linha: '#d8dee5', barra: '#257de0', outros: '#8a94a0', negativa: '#c2603f' };
const AMOSTRA = 300;
const PAUSA = 200;

// As fontes padrão do PDF só têm os caracteres do Windows-1252
const limpo = (t) => String(t ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[^\u0020-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac\u2122]/g, '?');
const registros = (n) => `${Number(n).toLocaleString('pt-BR')} ${Number(n) === 1 ? 'registro' : 'registros'}`;

/** Larguras das colunas pelo conteúdo, ocupando a página toda. */
function larguras(textos, util) {
	const pesos = textos[0].map((_, c) => {
		const tamanhos = textos.map((l) => l[c].length).sort((a, b) => a - b);
		return Math.min(Math.max(tamanhos[Math.floor((tamanhos.length - 1) * 0.9)], Math.min(textos[0][c].length, 12), 5), 40);
	});
	const soma = pesos.reduce((s, p) => s + p, 0);
	return pesos.map((p) => (p / soma) * util);
}

async function gerar(r, { titulo, empresa, descricao, quando }, { formatar, numerico }) {
	const colunas = r.detalhe
		? r.colunas.map((c) => ({ rotulo: c.rotulo, direita: numerico(c.tipo) }))
		: [{ rotulo: r.grupos.map((g) => g.rotulo).join(' / ') || 'Total' }, ...r.totais.map((t) => ({ rotulo: t.rotulo, direita: true }))];
	const doc = new PDFDocument({ size: 'A4', layout: colunas.length > 5 ? 'landscape' : 'portrait', margin: MARGEM, bufferPages: true, info: { Title: limpo(titulo) } });
	const pedacos = [];
	doc.on('data', (p) => pedacos.push(p));
	const pronto = new Promise((ok, falha) => { doc.on('end', () => ok(Buffer.concat(pedacos))); doc.on('error', falha); });
	const util = doc.page.width - 2 * MARGEM;
	const fim = () => doc.page.height - MARGEM - 16;
	const fonte = colunas.length > 14 ? 6 : colunas.length > 8 ? 7 : 8;

	doc.font('Helvetica').fontSize(8).fillColor(COR.fraco).text(limpo(empresa), MARGEM, MARGEM, { width: util });
	doc.font('Helvetica-Bold').fontSize(14).fillColor(COR.titulo).text(limpo(titulo), { width: util });
	doc.font('Helvetica').fontSize(8).fillColor(COR.fraco).text(limpo(`${descricao} · ${registros(r.geral.quantidade)} · Emitido em ${quando.slice(0, 10).split('-').reverse().join('/')} às ${quando.slice(11, 16)}`), { width: util });
	let y = doc.y + 8;

	if (r.grafico && r.grafico.pontos.length) {
		const g = r.grafico;
		const maior = Math.max(...g.pontos.map((p) => Math.abs(p.valor))) || 1;
		doc.font('Helvetica-Bold').fontSize(9).fillColor(COR.texto).text(limpo(`${g.rotulo} por ${g.grupo.toLowerCase()}`), MARGEM, y, { width: util });
		y = doc.y + 4;
		const [nome, valor] = [util * 0.3, util * 0.17];
		for (const p of g.pontos) {
			if (y + 12 > fim()) { doc.addPage(); y = MARGEM; }
			doc.font('Helvetica').fontSize(7.5).fillColor(COR.texto).text(limpo(p.texto), MARGEM, y + 1, { width: nome - 6, height: 9, align: 'right', ellipsis: true, lineBreak: false });
			doc.rect(MARGEM + nome, y, Math.max((Math.abs(p.valor) / maior) * (util - nome - valor), 1), 9).fill(p.outros ? COR.outros : p.valor < 0 ? COR.negativa : COR.barra);
			doc.fillColor(COR.texto).text(limpo(formatar(p.valor, g.tipo_valor, true)), MARGEM + util - valor, y + 1, { width: valor, align: 'right', lineBreak: false });
			y += 12;
		}
		if (g.nota) { doc.fontSize(7).fillColor(COR.fraco).text(limpo(`${g.nota}.`), MARGEM, y + 1, { width: util }); y = doc.y; }
		y += 8;
	}

	const textosLinha = (l) => l.valores.map((v, i) => limpo(formatar(v, r.colunas[i].tipo)));
	const textosTotal = (s) => [limpo(s.textos[s.nivel - 1]), ...s.totais.map((v, i) => limpo(formatar(v, r.totais[i].tipo, true) || '–'))];
	const amostra = r.detalhe ? r.linhas.slice(0, AMOSTRA).map(textosLinha) : r.subtotais.slice(0, AMOSTRA).map(textosTotal);
	const larg = larguras([colunas.map((c) => limpo(c.rotulo)), ...amostra], util);

	function linha(textos, { negrito = false, fundo = null, cor = COR.texto, recuo = 0, maximo = 3 } = {}) {
		doc.font(negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(fonte);
		const uma = doc.currentLineHeight();
		const altura = Math.min(Math.max(...textos.map((t, i) => doc.heightOfString(t || ' ', { width: larg[i] - 6 - (i ? 0 : recuo) }))), uma * maximo + 0.5);
		if (y + altura + 5 > fim()) novaPagina();
		doc.font(negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(fonte);
		if (fundo) doc.rect(MARGEM, y, util, altura + 5).fill(fundo);
		let x = MARGEM;
		textos.forEach((t, i) => {
			const r0 = i ? 0 : recuo;
			if (t) doc.fillColor(cor).text(t, x + 3 + r0, y + 3, { width: larg[i] - 6 - r0, height: altura, align: colunas[i].direita ? 'right' : 'left', ellipsis: true });
			x += larg[i];
		});
		y += altura + 5;
		doc.moveTo(MARGEM, y).lineTo(MARGEM + util, y).lineWidth(0.4).strokeColor(COR.linha).stroke();
	}
	const cabecalho = () => linha(colunas.map((c) => limpo(c.rotulo)), { negrito: true, fundo: COR.titulo, cor: '#ffffff' });
	function novaPagina() { doc.addPage(); y = MARGEM; cabecalho(); }

	/** Faixa do grupo: nome à esquerda e totais à direita, em duas linhas quando não cabem numa só. */
	function faixa(rotulo, nome, totais, { fundo, cor = COR.texto }) {
		doc.font('Helvetica-Bold').fontSize(fonte + 0.5);
		const esquerda = limpo([rotulo, nome].filter(Boolean).join(': '));
		const direita = limpo(totais);
		const juntas = doc.widthOfString(esquerda) + doc.widthOfString(direita) + 24 <= util;
		const larguraTexto = util - 12;
		const altura = juntas ? doc.currentLineHeight() : doc.heightOfString(esquerda, { width: larguraTexto }) + doc.heightOfString(direita, { width: larguraTexto }) + 1;
		if (y + altura + 7 > fim()) novaPagina();
		doc.font('Helvetica-Bold').fontSize(fonte + 0.5);
		doc.rect(MARGEM, y, util, altura + 7).fill(fundo);
		doc.fillColor(cor).text(esquerda, MARGEM + 6, y + 4, { width: larguraTexto });
		doc.text(direita, MARGEM + 6, juntas ? y + 4 : doc.y + 1, { width: larguraTexto, align: 'right' });
		y += altura + 7;
	}
	const textoTotais = (valores) => r.totais.map((t, i) => `${t.rotulo}: ${formatar(valores[i], t.tipo, true) || '–'}`).join('    ');
	// Relatório grande: devolve a vez às outras requisições da API de tempos em tempos
	let feitas = 0;
	const respirar = () => (++feitas % PAUSA ? null : new Promise((ok) => { setImmediate(ok); }));

	if (r.detalhe ? r.linhas.length : r.subtotais.length) cabecalho();
	const niveis = r.grupos.length;
	if (r.detalhe) {
		const escrever = async (lista) => { let i = 0; for (const l of lista) { linha(textosLinha(l), { fundo: i++ % 2 ? COR.zebra : null }); await respirar(); } };
		if (!niveis) await escrever(r.linhas);
		else {
			const porGrupo = new Map();
			for (const l of r.linhas) { const k = JSON.stringify(l.grupos); if (!porGrupo.has(k)) porGrupo.set(k, []); porGrupo.get(k).push(l); }
			for (const s of r.subtotais) {
				faixa(r.grupos[s.nivel - 1].rotulo, s.textos[s.nivel - 1], textoTotais(s.totais) || registros(s.quantidade), { fundo: s.nivel === 1 ? COR.faixa1 : COR.faixa2 });
				if (s.nivel === niveis) await escrever(porGrupo.get(JSON.stringify(s.chaves)) || []);
			}
		}
	} else {
		for (const s of r.subtotais) {
			const grupo = s.nivel < niveis;
			linha(textosTotal(s), { negrito: grupo, fundo: grupo ? (s.nivel === 1 ? COR.faixa1 : COR.faixa2) : null, recuo: (s.nivel - 1) * 10 });
			await respirar();
		}
	}
	faixa('', `Total geral · ${registros(r.geral.quantidade)}`, textoTotais(r.geral.totais), { fundo: COR.titulo, cor: '#ffffff' });

	const { count } = doc.bufferedPageRange();
	for (let i = 0; i < count; i++) {
		doc.switchToPage(i);
		doc.page.margins.bottom = 0; // o rodapé fica na margem sem abrir outra página
		doc.font('Helvetica').fontSize(7).fillColor(COR.fraco).text(`Página ${i + 1} de ${count}`, MARGEM, doc.page.height - MARGEM - 6, { width: util, align: 'right', lineBreak: false });
	}
	doc.end();
	return pronto;
}

module.exports = { gerar };
