/*
 * Testes das etiquetas do produto (services/vendas/etiqueta_produto), sem banco: conferência do BMP (monocromático,
 * limite de 64 KB, arquivo completo), leitura da imagem enviada, conferência da tela e o catálogo.
 * Rodar: npx jest test/vendas/etiqueta_produto
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x' }));

const regras = require('../../services/vendas/etiqueta_produto/regras');
const catalogo = require('../../services/vendas/etiqueta_produto/catalogo');
const { compilar } = require('../../utils/filtro_avancado');

/** BMP de teste (1 bit com paleta preto/branco, ou 24 bits). */
function bmp(w, h, bits = 1) {
	const linha = bits === 1 ? Math.ceil(w / 32) * 4 : Math.ceil((w * 3) / 4) * 4;
	const off = 54 + (bits === 1 ? 8 : 0);
	const buf = Buffer.alloc(off + linha * h);
	buf.write('BM', 0, 'latin1'); buf.writeUInt32LE(buf.length, 2); buf.writeUInt32LE(off, 10); buf.writeUInt32LE(40, 14);
	buf.writeInt32LE(w, 18); buf.writeInt32LE(h, 22); buf.writeUInt16LE(1, 26); buf.writeUInt16LE(bits, 28);
	if (bits === 1) buf.writeUInt32LE(0x00ffffff, 58);
	return buf;
}

describe('conferência do BMP', () => {
	test('monocromático: devolve as medidas', () => {
		expect(regras.conferirBmp(bmp(40, 36))).toEqual({ largura: 40, altura: 36, bytes: 62 + 8 * 36 });
	});
	test('recusa o que a impressora não aceita', () => {
		expect(() => regras.conferirBmp(bmp(40, 36, 24))).toThrow('24 bits por pixel');
		expect(() => regras.conferirBmp(Buffer.from('GIF89a'.padEnd(80, '.')))).toThrow('não é um bitmap');
		expect(() => regras.conferirBmp(bmp(800, 700))).toThrow('o limite é 65.535');
		expect(() => regras.conferirBmp(bmp(40, 36).subarray(0, 100))).toThrow('incompleto');
	});
	test('medidas de cadastros antigos não lançam: marcam como não monocromática', () => {
		expect(regras.medidasGravadas(bmp(38, 35, 24))).toMatchObject({ largura: 38, altura: 35, monocromatica: false });
		expect(regras.medidasGravadas(bmp(40, 36))).toMatchObject({ monocromatica: true });
	});
});

describe('conferência da tela', () => {
	const uri = `data:image/bmp;base64,${bmp(10, 10).toString('base64')}`;
	test('nova: descrição em maiúsculas, nome do arquivo sem o caminho, imagem obrigatória', () => {
		const n = regras.normalizar({ descricao: ' lavar  a 30 ', nome_arquivo: 'C:\\pasta\\lavar.bmp', imagem: uri }, { novo: true });
		expect(n.colunas).toMatchObject({ DESCRICAO: 'LAVAR A 30', NOME_ARQUIVO: 'lavar.bmp' });
		expect(Buffer.isBuffer(n.colunas.ARQUIVO)).toBe(true);
		expect(() => regras.normalizar({ descricao: 'X' }, { novo: true })).toThrow('Envie a imagem');
	});
	test('alteração sem imagem nova mantém a gravada', () => {
		expect(regras.normalizar({ descricao: 'x' }, { novo: false }).colunas).toEqual({ DESCRICAO: 'X' });
	});
	test('todos os problemas de uma vez', () => {
		expect(() => regras.normalizar({ descricao: '', imagem: bmp(5, 5, 24).toString('base64') }, { novo: true })).toThrow('Informe a descrição. A imagem tem 24 bits');
		expect(() => regras.normalizar({ descricao: 'X', imagem: 'não é base64!' }, { novo: true })).toThrow('não é válida');
	});
});

describe('catálogo', () => {
	test('toda coluna que ordena tem a expressão; as sem dado têm SQL; os filtros prontos compilam', () => {
		for (const c of Object.values(catalogo.colunas())) {
			if (c.ordem) expect(catalogo.ORDENACOES()[c.ordem]).toBeDefined();
			if (!c.dado) expect(c.sql).toBeDefined();
		}
		for (const a of catalogo.ATALHOS) expect(compilar(a.definicao, catalogo.campos()).sql).toBeTruthy();
	});
});
