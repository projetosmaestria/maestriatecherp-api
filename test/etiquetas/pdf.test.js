/*
 * Etiquetas: PDF (pdfkit + bwip-js) — tamanho da página em pontos, posição das etiquetas e dos elementos, quebra de
 * página, posição inicial, ajuste X/Y, rotação, códigos de barras (EAN com dígito), QR Code, acentos. Sem banco.
 * Rodar: npx jest test/etiquetas
 */
const { gerarPdf, posicoes, conferirCodigo, digitoGtin, textoDoElemento, MM } = require('../../services/etiquetas/pdf');
const layoutSvc = require('../../services/etiquetas/layout');
const gabaritos = require('../../services/etiquetas/gabaritos');
const variaveis = require('../../services/etiquetas/variaveis');
const { MODELOS } = require('../../services/etiquetas/modelos_sistema');

const midiaDe = (g) => layoutSvc.validarMidia(null, g).midia;
const lay = (elementos, origem = 'PEDIDO', unidade = 'DOCUMENTO') => {
	const r = layoutSvc.validarLayout({ elementos }, { origem, unidade });
	expect(r.problemas).toEqual([]);
	return r.layout;
};
/** Páginas e MediaBox do PDF (os dicionários das páginas não ficam comprimidos). */
function paginasDoPdf(buffer) {
	const texto = buffer.toString('latin1');
	return [...texto.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
}
const perto = (a, b) => expect(Math.abs(a - b)).toBeLessThan(0.01);

describe('posições na grade', () => {
	const pimaco = midiaDe('PIMACO_6183'); // 2 × 5 = 10 por folha
	test('posição inicial pula as já usadas e a quebra vai para a próxima folha', () => {
		const p = posicoes(pimaco, 3, 9);
		expect(p.map((x) => x.pagina)).toEqual([0, 0, 1]);
		perto(p[0].x, pimaco.margem.esquerda); // posição 9 = coluna 1, linha 5
		perto(p[0].y, pimaco.margem.superior + 4 * 50.8);
		perto(p[1].x, pimaco.margem.esquerda + 101.6 + 4.76);
		perto(p[2].x, pimaco.margem.esquerda);
		perto(p[2].y, pimaco.margem.superior);
	});
	test('ajuste X/Y desloca a grade inteira', () => {
		const [a] = posicoes(pimaco, 1, 1, { x: 1.5, y: -2 });
		perto(a.x, pimaco.margem.esquerda + 1.5);
		perto(a.y, pimaco.margem.superior - 2);
	});
	test('rolo de uma coluna: uma etiqueta por página', () => {
		expect(posicoes(midiaDe('ROLO_100X50'), 3).map((x) => x.pagina)).toEqual([0, 1, 2]);
		expect(posicoes(midiaDe('ROLO_2X50X30'), 3).map((x) => x.pagina)).toEqual([0, 0, 1]);
	});
});

describe('PDF', () => {
	test('rolo dos Correios: página de 106,36 × 138,11 mm em pontos, uma por etiqueta', async () => {
		const r = await gerarPdf({ midia: midiaDe('ROLO_CORREIOS_106X138'), layout: lay([{ tipo: 'texto', x: 3, y: 3, largura: 50, altura: 8, texto: '{pedido.numero}' }]), etiquetas: [{ 'pedido.numero': '1' }, { 'pedido.numero': '2' }] });
		expect(r.buffer.slice(0, 5).toString()).toBe('%PDF-');
		expect(r.paginas).toBe(2);
		const pags = paginasDoPdf(r.buffer);
		expect(pags).toHaveLength(2);
		perto(pags[0][0], 106.36 * MM);
		perto(pags[0][1], 138.11 * MM);
		perto(pags[0][0], 301.49);
	});
	test('folha A4 Pimaco: 25 etiquetas a partir da posição 30 de 33 → 2 folhas A4', async () => {
		const r = await gerarPdf({ midia: midiaDe('PIMACO_A4254'), layout: lay([]), etiquetas: Array(25).fill({}), posicaoInicial: 30 });
		const pags = paginasDoPdf(r.buffer);
		expect(pags).toHaveLength(2);
		perto(pags[0][0], 595.28);
		perto(pags[0][1], 841.89);
	});
	test('posição dos elementos em pontos (etiqueta + x/y do elemento), rotação 90 com a caixa trocada', async () => {
		const midia = midiaDe('PIMACO_6183');
		const r = await gerarPdf({
			midia, posicaoInicial: 2, ajuste: { x: 1, y: 0 }, registrar: true, etiquetas: [{ 'pedido.numero': '77' }],
			layout: lay([
				{ id: 'a', tipo: 'texto', x: 4, y: 3, largura: 40, altura: 10, texto: 'Pedido {pedido.numero}' },
				{ id: 'b', tipo: 'texto', x: 80, y: 2, largura: 10, altura: 40, texto: 'Lateral', rotacao: 90 },
				{ id: 'c', tipo: 'linha', x: 0, y: 20, largura: 101.6, espessura: 0.5 },
			]),
		});
		const etq = r.registro.find((o) => o.op === 'etiqueta');
		perto(etq.x, (midia.margem.esquerda + 101.6 + 4.76 + 1) * MM); // posição 2 = 2ª coluna, com o ajuste X
		perto(etq.y, midia.margem.superior * MM);
		const a = r.registro.find((o) => o.op === 'caixa' && o.id === 'a');
		perto(a.x, etq.x + 4 * MM);
		perto(a.y, etq.y + 3 * MM);
		perto(a.w, 40 * MM);
		expect(r.registro.find((o) => o.op === 'texto' && o.id === 'a').texto).toBe('Pedido 77');
		expect(r.registro.find((o) => o.op === 'caixa' && o.id === 'b').rotacao).toBe(90);
		const linha = r.registro.find((o) => o.op === 'linha');
		perto(linha.x2 - linha.x, 101.6 * MM);
	});
	test('texto: reduzir até caber, cortar com reticências, maiúsculas e acentos', async () => {
		const r = await gerarPdf({
			midia: midiaDe('ROLO_100X50'), registrar: true, etiquetas: [{ 'cliente.nome': 'Construções e Reformas São João da Conceição Ltda' }],
			layout: lay([
				{ id: 'r', tipo: 'texto', x: 2, y: 2, largura: 40, altura: 5, texto: '{cliente.nome}', tamanho: 14, ajuste: 'reduzir', linhas_max: 1 },
				{ id: 'c', tipo: 'texto', x: 2, y: 10, largura: 30, altura: 5, texto: '{cliente.nome}', tamanho: 10, ajuste: 'cortar' },
				{ id: 'm', tipo: 'variavel', x: 2, y: 20, largura: 90, altura: 6, chave: 'cliente.nome', prefixo: 'Cliente: ', maiusculas: true },
			]),
		});
		const reduzido = r.registro.find((o) => o.op === 'texto' && o.id === 'r');
		expect(reduzido.tamanho).toBeLessThan(14);
		const cortado = r.registro.find((o) => o.op === 'texto' && o.id === 'c');
		expect(cortado.texto.endsWith('…')).toBe(true);
		expect(r.registro.find((o) => o.op === 'texto' && o.id === 'm').texto).toBe('CLIENTE: CONSTRUÇÕES E REFORMAS SÃO JOÃO DA CONCEIÇÃO LTDA');
	});
	test('código de barras Code128 da chave (44 dígitos) e QR Code como vetor', async () => {
		const chave = '41261111222333000181550010000015231520001523';
		const r = await gerarPdf({
			midia: midiaDe('ROLO_100X50'), registrar: true, etiquetas: [{ 'nota.chave': chave }],
			layout: lay([
				{ id: 'b', tipo: 'barras', x: 2, y: 2, largura: 96, altura: 15, valor: '{nota.chave}' },
				{ id: 'q', tipo: 'qrcode', x: 2, y: 20, largura: 25, altura: 25, valor: '{nota.chave}' },
			], 'FATURAMENTO'),
		});
		const b = r.registro.find((o) => o.op === 'barras');
		expect(b.valor).toBe(chave);
		expect(b.modulos).toBe(277); // Code128 C: 22 pares + início, verificação e fim
		perto(b.largModulo * b.modulos, 96 * MM);
		expect(r.registro.find((o) => o.op === 'qrcode').modulos).toBeGreaterThanOrEqual(25);
		expect(r.avisos).toEqual([]);
	});
	test('EAN-13 com dígito errado não vira barra: aviso', async () => {
		const r = await gerarPdf({ midia: midiaDe('ROLO_50X30'), registrar: true, etiquetas: [{ 'item.codigo_barras': '7891234567890' }],
			layout: lay([{ id: 'e', tipo: 'barras', simbologia: 'ean13', x: 1, y: 1, largura: 45, altura: 20, valor: '{item.codigo_barras}' }], 'PEDIDO', 'ITEM') });
		expect(r.registro.find((o) => o.op === 'barras_invalido')).toBeTruthy();
		expect(r.avisos[0]).toMatch(/EAN13 com dígito verificador errado/);
	});
	test('folha de calibração: uma página com todas as posições', async () => {
		const midia = midiaDe('PIMACO_6180');
		const r = await gerarPdf({ midia, layout: { elementos: [] }, calibracao: true, registrar: true });
		expect(r.paginas).toBe(1);
		expect(r.registro.filter((o) => o.op === 'etiqueta')).toHaveLength(30);
	});
	test('todos os modelos prontos geram PDF com os dados de exemplo', async () => {
		for (const m of MODELOS) {
			const { dados } = layoutSvc.validarModelo({ nome: m.nome, origem: m.origem, unidade: m.unidade, gabarito: m.gabarito, layout: m.layout });
			const r = await gerarPdf({ midia: dados.midia, layout: dados.layout, etiquetas: [variaveis.exemplos(m.origem)] });
			expect([m.chave, r.paginas, r.avisos]).toEqual([m.chave, 1, []]);
		}
	});
});

describe('códigos', () => {
	test('dígito GTIN e conferência', () => {
		expect(digitoGtin('789123456789')).toBe('5');
		expect(conferirCodigo('ean13', '789123456789')).toEqual({ valor: '7891234567895' });
		expect(conferirCodigo('ean13', '7891234567895')).toEqual({ valor: '7891234567895' });
		expect(conferirCodigo('ean13', '7891234567890').erro).toMatch(/dígito verificador errado/);
		expect(conferirCodigo('ean13', 'ABC').erro).toMatch(/só aceita números/);
		expect(conferirCodigo('ean8', '1234567').valor).toHaveLength(8);
		expect(conferirCodigo('interleaved2of5', '123')).toEqual({ valor: '0123' });
		expect(conferirCodigo('code39', 'ab-1')).toEqual({ valor: 'AB-1' });
		expect(conferirCodigo('code128', '')).toEqual({ vazio: true });
	});
	test('texto do elemento troca as variáveis e respeita a quebra de linha', () => {
		expect(textoDoElemento({ tipo: 'texto', texto: 'Pedido {pedido.numero}\r\nVol. {volume.texto}' }, { 'pedido.numero': '9', 'volume.texto': '1/2' })).toBe('Pedido 9\nVol. 1/2');
	});
	test('ocultar se vazio: o texto fixo some quando as variáveis dele estão vazias', () => {
		const e = { tipo: 'texto', texto: 'Local: {item.local}', ocultar_vazio: true };
		expect(textoDoElemento(e, { 'item.local': '' })).toBe('');
		expect(textoDoElemento(e, { 'item.local': 'A3' })).toBe('Local: A3');
		expect(textoDoElemento({ ...e, ocultar_vazio: false }, {})).toBe('Local: ');
	});
	test('gabaritos: página = papel da folha', () => {
		expect(gabaritos.midia('PIMACO_6180').papel).toEqual({ largura: 215.9, altura: 279.4 });
	});
});
