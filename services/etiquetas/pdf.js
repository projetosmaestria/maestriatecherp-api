/*
 * PDF das etiquetas (pdfkit + bwip-js), sem banco. docs/etiquetas/02_fase1_api.md.
 *
 * - Página = papel da mídia: no rolo, o tamanho exato de uma linha de etiquetas (uma etiqueta por página quando há uma
 *   coluna); na folha, o papel inteiro com a grade do gabarito.
 * - Medidas em mm convertidas para pontos (1 mm = 72 / 25,4 pt); ajuste X/Y do modelo desloca a grade toda.
 * - Posição inicial: pula as primeiras etiquetas da primeira página (folha já usada em parte).
 * - Texto com acento nas fontes padrão do PDF (Helvetica, Times, Courier — codificação WinAnsi, cobre o português).
 * - Códigos de barras e QR Code desenhados como vetor a partir da matriz do bwip-js (nítidos em qualquer impressora).
 * - Cada elemento fica recortado na área da etiqueta (nada invade a vizinha).
 * - Seta (endereço do estoque): polígono vetorial centrado na caixa do elemento, girado conforme a direção
 *   (C 0°, CD 45°, D 90°, BD 135°, B 180°, BE 225°, E 270°, CE 315°, no sentido horário).
 */
const PDFDocument = require('pdfkit');
const bwip = require('bwip-js');
const variaveis = require('./variaveis');

const MM = 72 / 25.4;
const pt = (mm) => mm * MM;

const FONTES = {
	sans: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'],
	serif: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
	mono: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'],
};
const nomeFonte = (e) => (FONTES[e.fonte] || FONTES.sans)[(e.negrito ? 1 : 0) + (e.italico ? 2 : 0)];
const ALINHA = { esquerda: 'left', centro: 'center', direita: 'right', justificado: 'justify' };
const BCID = { code128: 'code128', ean13: 'ean13', ean8: 'ean8', code39: 'code39', itf14: 'itf14', interleaved2of5: 'interleaved2of5' };

/** Posição (página, x, y em mm) de cada etiqueta na grade, a partir da posição inicial (1 = primeira etiqueta). */
function posicoes(midia, quantidade, posicaoInicial = 1, ajuste = {}) {
	const porPagina = midia.colunas * midia.linhas;
	const pulo = Math.min(Math.max((Number(posicaoInicial) || 1) - 1, 0), porPagina - 1);
	const lista = [];
	for (let k = 0; k < quantidade; k++) {
		const g = k + pulo;
		const pagina = Math.floor(g / porPagina);
		const s = g % porPagina;
		const col = s % midia.colunas;
		const lin = Math.floor(s / midia.colunas);
		lista.push({
			pagina,
			x: midia.margem.esquerda + col * (midia.etiqueta.largura + midia.espaco.horizontal) + (Number(ajuste.x) || 0),
			y: midia.margem.superior + lin * (midia.etiqueta.altura + midia.espaco.vertical) + (Number(ajuste.y) || 0),
		});
	}
	return lista;
}

/** Dígito verificador GTIN (EAN-8/13, ITF-14) dos dígitos sem o verificador. */
function digitoGtin(base) {
	let soma = 0;
	for (let i = 0; i < base.length; i++) soma += Number(base[base.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
	return String((10 - (soma % 10)) % 10);
}

/** Valor a codificar ou o motivo de não imprimir (EAN errado nunca vira barra errada). */
function conferirCodigo(simbologia, valor) {
	const texto = String(valor || '').trim();
	if (!texto) return { vazio: true };
	const digitos = texto.replace(/\D/g, '');
	const gtin = { ean13: 13, ean8: 8, itf14: 14 }[simbologia];
	if (gtin) {
		if (digitos !== texto.replace(/[\s.-]/g, '')) return { erro: `${simbologia.toUpperCase()} só aceita números: ${texto}` };
		if (digitos.length === gtin - 1) return { valor: digitos + digitoGtin(digitos) };
		if (digitos.length !== gtin) return { erro: `${simbologia.toUpperCase()} precisa de ${gtin} dígitos: ${texto}` };
		if (digitoGtin(digitos.slice(0, -1)) !== digitos.slice(-1)) return { erro: `${simbologia.toUpperCase()} com dígito verificador errado: ${texto}` };
		return { valor: digitos };
	}
	if (simbologia === 'interleaved2of5') {
		if (!/^\d+$/.test(texto)) return { erro: `2 de 5 intercalado só aceita números: ${texto}` };
		return { valor: texto.length % 2 ? `0${texto}` : texto };
	}
	if (simbologia === 'code39') return { valor: texto.toUpperCase() };
	return { valor: texto };
}

// Direção da seta → ângulo (graus, sentido horário a partir de "para cima"). Aceita o código ou o texto do cadastro.
const ANGULOS_SETA = { C: 0, CD: 45, D: 90, BD: 135, B: 180, BE: 225, E: 270, CE: 315 };
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const TEXTOS_SETA = Object.fromEntries(Object.entries(variaveis.SETAS).map(([c, t]) => [semAcento(t).toUpperCase(), c]));
/** Código da direção (C, B, D, E, CD, CE, BD, BE), '' quando vazio ou null quando desconhecido. */
function direcaoSeta(valor) {
	const t = semAcento(String(valor ?? '').trim()).toUpperCase();
	if (!t) return '';
	if (ANGULOS_SETA[t] !== undefined) return t;
	return TEXTOS_SETA[t] || null;
}
// Seta apontando para cima num quadrado de lado 1 centrado na origem: ponta, cabeça e haste
const PONTOS_SETA = [[0, -0.5], [0.38, -0.08], [0.14, -0.08], [0.14, 0.5], [-0.14, 0.5], [-0.14, -0.08], [-0.38, -0.08]];

/** Texto final do elemento de texto/variável. */
function textoDoElemento(e, valores) {
	if (e.ocultar_vazio) {
		const chaves = e.tipo === 'variavel' ? [e.chave] : variaveis.usadas(e.texto);
		if (chaves.length && chaves.every((c) => valores[c] === undefined || valores[c] === null || String(valores[c]).trim() === '')) return '';
	}
	const bruto = e.tipo === 'variavel'
		? `${variaveis.aplicar(e.prefixo, valores)}${valores[e.chave] ?? ''}${variaveis.aplicar(e.sufixo, valores)}`
		: variaveis.aplicar(e.texto, valores);
	const t = bruto.replace(/\r\n?/g, '\n');
	return e.maiusculas ? t.toLocaleUpperCase('pt-BR') : t;
}

/** Desenha um elemento com a origem já na etiqueta; `caixa` = área interna (pt) já girada. */
function desenharConteudo(doc, e, valores, caixa, contexto) {
	const { w, h } = caixa;
	if (e.tipo === 'texto' || e.tipo === 'variavel') {
		const texto = textoDoElemento(e, valores);
		if (!texto.trim()) return;
		doc.font(nomeFonte(e)).fillColor(e.cor || '#000000');
		const base = { width: w, align: ALINHA[e.alinhamento] || 'left', horizontalScaling: e.escala || 100, lineGap: 0 };
		let tamanho = e.tamanho;
		doc.fontSize(tamanho);
		const linhaAltura = () => doc.currentLineHeight(true);
		const limiteLinhas = e.linhas_max > 0 ? e.linhas_max : Infinity;
		let opcoes = { ...base };
		let conteudo = texto;
		if (e.ajuste === 'reduzir') {
			const cabe = () => {
				const alt = doc.heightOfString(conteudo, base);
				return alt <= h + 0.01 && Math.round(alt / linhaAltura()) <= limiteLinhas;
			};
			while (tamanho > 4 && !cabe()) { tamanho = Math.max(4, tamanho - 0.5); doc.fontSize(tamanho); }
			opcoes = { ...base, height: Math.min(h, limiteLinhas * linhaAltura()) + 0.01, ellipsis: true };
		} else if (e.ajuste === 'cortar') {
			conteudo = conteudo.split('\n')[0];
			if (doc.widthOfString(conteudo, base) > w) {
				while (conteudo.length > 1 && doc.widthOfString(`${conteudo}…`, base) > w) conteudo = conteudo.slice(0, -1);
				conteudo = `${conteudo.trimEnd()}…`;
			}
			opcoes = { ...base, lineBreak: false };
		} else {
			opcoes = { ...base, height: Math.min(h, limiteLinhas * linhaAltura()) + 0.01, ellipsis: true };
		}
		const altura = Math.min(doc.heightOfString(conteudo, { ...base, lineBreak: opcoes.lineBreak }), opcoes.height || h);
		const dy = e.vertical === 'meio' ? (h - altura) / 2 : e.vertical === 'base' ? h - altura : 0;
		doc.text(conteudo, 0, Math.max(dy, 0), opcoes);
		contexto.registro && contexto.registro.push({ op: 'texto', id: e.id, texto: conteudo, tamanho, fonte: nomeFonte(e) });
	} else if (e.tipo === 'barras') {
		const valor = variaveis.aplicar(e.valor, valores);
		const c = conferirCodigo(e.simbologia, valor);
		if (c.vazio) return;
		let barras;
		if (!c.erro) {
			try { barras = bwip.raw({ bcid: BCID[e.simbologia], text: c.valor, ...(e.simbologia === 'code39' ? { includecheck: false } : {}) })[0]; } catch (erro) { c.erro = `Código de barras não gerado (${valor}): ${String(erro.message || erro).replace(/^bwipp\.\w+#\d+:\s*/, '')}`; }
		}
		if (c.erro) {
			contexto.avisos.add(c.erro);
			doc.font('Helvetica').fontSize(Math.min(7, h * 0.6)).fillColor('#000000').text(`[${c.erro}]`, 0, 0, { width: w, height: h, ellipsis: true });
			contexto.registro && contexto.registro.push({ op: 'barras_invalido', id: e.id, erro: c.erro });
			return;
		}
		const altTexto = e.mostrar_texto ? e.tamanho_texto * 1.15 : 0;
		const altBarras = Math.max(h - altTexto, h * 0.3);
		const modulos = barras.sbs.reduce((s, x) => s + x, 0);
		const largModulo = w / modulos;
		let x = 0;
		doc.fillColor('#000000');
		barras.sbs.forEach((larg, i) => {
			if (i % 2 === 0) doc.rect(x, 0, larg * largModulo, altBarras);
			x += larg * largModulo;
		});
		doc.fill();
		if (e.mostrar_texto) {
			doc.font('Helvetica').fontSize(e.tamanho_texto).text(c.valor, 0, altBarras + 0.5, { width: w, align: 'center', lineBreak: false });
		}
		contexto.registro && contexto.registro.push({ op: 'barras', id: e.id, valor: c.valor, modulos, largModulo, altBarras });
	} else if (e.tipo === 'qrcode' || e.tipo === 'datamatrix') {
		const valor = variaveis.aplicar(e.valor, valores).trim();
		if (!valor) return;
		let m;
		try { m = bwip.raw({ bcid: e.tipo, text: valor, ...(e.tipo === 'qrcode' ? { eclevel: e.correcao || 'M' } : {}) })[0]; } catch (erro) {
			contexto.avisos.add(`${e.tipo === 'qrcode' ? 'QR Code' : 'DataMatrix'} não gerado: ${String(erro.message || erro).replace(/^bwipp\.\w+#\d+:\s*/, '')}`);
			return;
		}
		const lado = Math.min(w, h);
		const mod = lado / Math.max(m.pixx, m.pixy);
		const x0 = (w - mod * m.pixx) / 2;
		const y0 = (h - mod * m.pixy) / 2;
		doc.fillColor('#000000');
		for (let lin = 0; lin < m.pixy; lin++) {
			let inicio = -1;
			for (let col = 0; col <= m.pixx; col++) {
				const preto = col < m.pixx && m.pixs[lin * m.pixx + col] === 1;
				if (preto && inicio < 0) inicio = col;
				if (!preto && inicio >= 0) { doc.rect(x0 + inicio * mod, y0 + lin * mod, (col - inicio) * mod + 0.01, mod + 0.01); inicio = -1; }
			}
		}
		doc.fill();
		contexto.registro && contexto.registro.push({ op: e.tipo, id: e.id, valor, modulos: m.pixx, mod });
	} else if (e.tipo === 'imagem') {
		// Logo da empresa do documento (valores._filial); sem ela, a logo geral (pré-visualização)
		const logos = contexto.imagens.logos || {};
		const img = e.origem === 'arquivo' ? contexto.imagemDoElemento(e) : (logos[valores._filial] || contexto.imagens.logo_empresa);
		if (!img) { contexto.registro && contexto.registro.push({ op: 'imagem_ausente', id: e.id }); return; }
		try {
			if (e.ajuste === 'preencher') doc.image(img, 0, 0, { width: w, height: h });
			else doc.image(img, 0, 0, { fit: [w, h], align: 'center', valign: 'center' });
			contexto.registro && contexto.registro.push({ op: 'imagem', id: e.id });
		} catch (erro) { contexto.avisos.add('Imagem não reconhecida (use PNG ou JPG)'); }
	} else if (e.tipo === 'seta') {
		const valor = variaveis.aplicar(e.valor, valores);
		const direcao = direcaoSeta(valor);
		if (direcao === '') return; // endereço sem seta
		if (direcao === null) {
			contexto.avisos.add(`Seta não desenhada: direção "${String(valor).trim()}" desconhecida (use C, B, D, E, CD, CE, BD ou BE)`);
			return;
		}
		const angulo = ANGULOS_SETA[direcao];
		// Na diagonal a seta encolhe para caber inteira no quadrado (a caixa não corta a ponta)
		const lado = Math.min(w, h) * (angulo % 90 ? 0.8 : 1);
		doc.save();
		doc.translate(w / 2, h / 2);
		if (angulo) doc.rotate(angulo);
		doc.polygon(...PONTOS_SETA.map(([x, y]) => [x * lado, y * lado]));
		doc.fillColor(e.cor || '#000000').fill();
		doc.restore();
		contexto.registro && contexto.registro.push({ op: 'seta', id: e.id, direcao, angulo, lado });
	} else if (e.tipo === 'retangulo') {
		const r = pt(e.raio || 0);
		if (r > 0) doc.roundedRect(0, 0, w, h, r); else doc.rect(0, 0, w, h);
		if (e.preenchido) doc.fillColor(e.cor || '#000000').fill();
		else doc.lineWidth(pt(e.espessura)).strokeColor(e.cor || '#000000').stroke();
		contexto.registro && contexto.registro.push({ op: 'retangulo', id: e.id, w, h });
	}
}

/** Desenha o elemento na etiqueta cujo canto está em (lx, ly) pt. */
function desenharElemento(doc, e, valores, lx, ly, contexto) {
	const x = lx + pt(e.x);
	const y = ly + pt(e.y);
	if (e.tipo === 'linha') {
		doc.save().moveTo(x, y).lineTo(x + pt(e.largura), y + pt(e.altura)).lineWidth(pt(e.espessura)).strokeColor(e.cor || '#000000').stroke().restore();
		contexto.registro && contexto.registro.push({ op: 'linha', id: e.id, x, y, x2: x + pt(e.largura), y2: y + pt(e.altura) });
		return;
	}
	const W = pt(e.largura);
	const H = pt(e.altura);
	const deitado = e.rotacao === 90 || e.rotacao === 270;
	const caixa = { w: deitado ? H : W, h: deitado ? W : H };
	contexto.registro && contexto.registro.push({ op: 'caixa', id: e.id, tipo: e.tipo, x, y, w: W, h: H, rotacao: e.rotacao });
	doc.save();
	doc.translate(x + W / 2, y + H / 2);
	if (e.rotacao) doc.rotate(e.rotacao);
	doc.translate(-caixa.w / 2, -caixa.h / 2);
	desenharConteudo(doc, e, valores, caixa, contexto);
	doc.restore();
}

/**
 * Gera o PDF. Devolve { buffer, paginas, avisos, registro? }.
 *   midia, layout (validados por layout.js), etiquetas (valores de cada uma), posicaoInicial, ajuste { x, y },
 *   imagens { logo_empresa: Buffer PNG/JPG, logos: { [filial]: Buffer } }, calibracao (só bordas e cruzes), titulo, registrar (lista do que foi desenhado, testes)
 */
function gerarPdf({ midia, layout, etiquetas = [], posicaoInicial = 1, ajuste = {}, imagens = {}, calibracao = false, titulo = 'Etiquetas', registrar = false }) {
	return new Promise((resolve, reject) => {
		try {
			const doc = new PDFDocument({ size: [pt(midia.papel.largura), pt(midia.papel.altura)], margin: 0, autoFirstPage: false, info: { Title: titulo, Author: 'MaestriaTech', Creator: 'MaestriaTech - etiquetas' } });
			const partes = [];
			doc.on('data', (p) => partes.push(p));
			const contexto = {
				avisos: new Set(),
				imagens,
				registro: registrar ? [] : null,
				cacheImagens: new Map(),
				imagemDoElemento(e) {
					if (!this.cacheImagens.has(e.id)) this.cacheImagens.set(e.id, Buffer.from(String(e.dados).split(',')[1] || '', 'base64'));
					return this.cacheImagens.get(e.id);
				},
			};
			const quantidade = calibracao ? midia.colunas * midia.linhas : etiquetas.length;
			const lista = posicoes(midia, quantidade, calibracao ? 1 : posicaoInicial, ajuste);
			let paginaAtual = -1;
			lista.forEach((p, i) => {
				while (paginaAtual < p.pagina) { doc.addPage({ size: [pt(midia.papel.largura), pt(midia.papel.altura)], margin: 0 }); paginaAtual++; }
				const lx = pt(p.x);
				const ly = pt(p.y);
				const lw = pt(midia.etiqueta.largura);
				const lh = pt(midia.etiqueta.altura);
				contexto.registro && contexto.registro.push({ op: 'etiqueta', indice: i, pagina: p.pagina, x: lx, y: ly, w: lw, h: lh });
				if (calibracao) {
					doc.save().lineWidth(0.3).strokeColor('#000000').rect(lx, ly, lw, lh).stroke();
					doc.moveTo(lx + lw / 2 - pt(3), ly + lh / 2).lineTo(lx + lw / 2 + pt(3), ly + lh / 2).moveTo(lx + lw / 2, ly + lh / 2 - pt(3)).lineTo(lx + lw / 2, ly + lh / 2 + pt(3)).stroke();
					doc.font('Helvetica').fontSize(Math.min(7, lh / 4)).fillColor('#000000')
						.text(`${i + 1}  (${midia.etiqueta.largura} × ${midia.etiqueta.altura} mm)`, lx + pt(1), ly + pt(1), { width: lw - pt(2), lineBreak: false });
					doc.restore();
					return;
				}
				doc.save();
				doc.rect(lx, ly, lw, lh).clip();
				for (const e of layout.elementos) desenharElemento(doc, e, etiquetas[i], lx, ly, contexto);
				doc.restore();
			});
			if (paginaAtual < 0) doc.addPage({ size: [pt(midia.papel.largura), pt(midia.papel.altura)], margin: 0 });
			doc.on('end', () => resolve({ buffer: Buffer.concat(partes), paginas: Math.max(paginaAtual + 1, 1), avisos: [...contexto.avisos], registro: contexto.registro }));
			doc.end();
		} catch (erro) {
			reject(erro);
		}
	});
}

module.exports = { gerarPdf, posicoes, conferirCodigo, digitoGtin, textoDoElemento, direcaoSeta, ANGULOS_SETA, MM, pt };
