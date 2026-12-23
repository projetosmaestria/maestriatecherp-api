/*
 * Características (services/ppcp/caracteristicas_producao.js) e imagens (imagens_producao.js) da ordem de produção, sem
 * banco: leitura dos números do cadastro, conferência da entrada, gravação na ordem, regra da OP nova (as do produto) e da
 * alteração (só mudam se enviadas), formatos, limite, OP encerrada, renumeração e exclusão junto com a OP.
 * Rodar: npx jest test/ppcp/caracteristicas_imagens
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn(), transaction: jest.fn(async (f) => f({})) }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const db = require('../../databases/sq_producao');
const auditoria = require('../../utils/auditoria');
const fotosCadastro = require('../../services/geral/fotos_cadastro');
const carac = require('../../services/ppcp/caracteristicas_producao');
const imagens = require('../../services/ppcp/imagens_producao');

const MAPA = new Map([[1, { descricao: 'Comprimento', unidade: 'MM', tipo: 'NUMERO' }], [5, { descricao: 'Tensão', unidade: 'V', tipo: 'TEXTO' }]]);
const PDF = Buffer.from('%PDF-1.4\n%fim da linha\n%%EOF');

describe('características', () => {
	test('números do cadastro do produto, da tela e inválidos', () => {
		expect(carac.numero('6000,0000000')).toBe(6000);
		expect(carac.numero('1.190,5')).toBe(1190.5);
		expect(carac.numero('2.5')).toBe(2.5);
		expect(carac.numero('-3')).toBe(-3);
		expect(carac.numero('abc')).toBeNaN();
	});

	test('confere tudo de uma vez: não encontrada, repetida, número inválido e texto longo', () => {
		const { problemas } = carac.validar([{ caracteristica: 1, valor: 'x' }, { caracteristica: 1, valor: 2 }, { caracteristica: 9, valor: 1 }, { caracteristica: 5, valor: 'a'.repeat(21) }], MAPA);
		expect(problemas).toHaveLength(4);
		expect(problemas.join(' ')).toMatch(/informe um número.*mais de uma vez.*código 9 não encontrado.*até 20 caracteres/);
	});

	test('valor vazio de número vira zero; texto só com a coluna nova na base', () => {
		expect(carac.validar([{ caracteristica: 1, valor: '' }], MAPA)).toMatchObject({ problemas: [], lista: [{ valor: 0, tipo: 'NUMERO' }] });
		expect(carac.validar([{ caracteristica: 5, valor: 'Bivolt' }], MAPA, { comTexto: false }).problemas[0]).toMatch(/atualização do banco/);
	});

	test('gravar: apaga as da OP e inclui na ordem 1..n; só as de texto usam VALOR_TEXTO', async () => {
		db.query.mockReset();
		db.query.mockResolvedValue([0, 1]);
		await carac.gravar(7, carac.validar([{ caracteristica: 5, valor: 'Bivolt' }, { caracteristica: 1, valor: '1.190,5' }], MAPA).lista, {});
		const [apaga, a, b] = db.query.mock.calls;
		expect(apaga[0]).toMatch(/DELETE FROM .*carac_prod WHERE PRODUCAO = :producao/);
		expect(a[1].replacements).toMatchObject({ producao: 7, carac: 5, item: 1, valor: 0, texto: 'Bivolt' });
		expect(b[1].replacements).toMatchObject({ carac: 1, item: 2, valor: 1190.5, texto: null });
		db.query.mockClear();
		await carac.gravar(7, carac.validar([{ caracteristica: 1, valor: 2 }], MAPA).lista, {});
		expect(db.query.mock.calls[1][0]).not.toMatch(/VALOR_TEXTO/);
	});
});

describe('imagens', () => {
	let banco; let situacaoOp; let temporario;
	beforeEach(() => {
		banco = []; situacaoOp = 'A';
		auditoria.registrar.mockClear();
		jest.spyOn(fotosCadastro, 'lerFormulario').mockImplementation(async () => ({ campos: { descricao: 'Desenho' }, arquivo: { filepath: temporario, originalFilename: 'desenho.pdf' } }));
		db.query.mockReset();
		db.query.mockImplementation(async (sql, { replacements: r = {} } = {}) => {
			if (/FROM producoes/.test(sql)) return [{ situacao: situacaoOp }];
			if (/COUNT\(\*\) qtd/.test(sql)) return [{ qtd: banco.length, seq: Math.max(0, ...banco.map((x) => x.seq)) + 1 }];
			if (/FOTO = :foto/.test(sql)) return banco.filter((x) => x.foto.equals(r.foto)).map((x) => ({ seq: x.seq }));
			if (/^\s*INSERT/.test(sql)) { banco.push({ codigo: banco.length + 1, seq: r.seq, descricao: r.descricao, ext: r.ext, foto: r.foto }); return [1, 1]; }
			if (/^\s*DELETE/.test(sql)) { banco = banco.filter((x) => x.codigo !== r.codigo); return [0, 1]; }
			if (/^\s*UPDATE .*SEQ/.test(sql)) { banco.find((x) => x.codigo === r.codigo).seq = r.seq; return [0, 1]; }
			if (/^\s*SELECT CODIGO codigo/.test(sql)) return banco.map((x) => ({ ...x, tamanho: x.foto.length, curto: null }));
			return [];
		});
	});
	afterEach(() => jest.restoreAllMocks());
	let envio = 0;
	// Um nome por envio: o serviço apaga o temporário sem esperar
	const enviar = (conteudo) => { envio += 1; temporario = path.join(os.tmpdir(), `op-imagem-${process.pid}-${envio}.bin`); fs.writeFileSync(temporario, conteudo); return imagens.incluir({}, 7); };

	test('PDF fica como foi enviado; PNG vira JPG; outro tipo é recusado', async () => {
		expect(await imagens.preparar(PDF)).toEqual({ ext: 'PDF', buffer: PDF });
		const png = await require('sharp')({ create: { width: 20, height: 10, channels: 3, background: '#375265' } }).png().toBuffer();
		const r = await imagens.preparar(png);
		expect(r.ext).toBe('JPG');
		expect(r.buffer.slice(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
		await expect(imagens.preparar(Buffer.from('<script>alert(1)</script>'))).rejects.toMatchObject({ status: 422 });
	});

	test('inclui com a sequência seguinte e o log; o mesmo arquivo de novo: 409', async () => {
		const r = await enviar(PDF);
		expect(r.itens).toMatchObject([{ seq: 1, descricao: 'Desenho', tipo: 'PDF' }]);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		await expect(enviar(PDF)).rejects.toMatchObject({ status: 409 });
	});

	test('ordem encerrada: 409 sem gravar; máximo de 10: 422', async () => {
		situacaoOp = 'E';
		await expect(enviar(PDF)).rejects.toMatchObject({ status: 409 });
		expect(banco).toHaveLength(0);
		situacaoOp = 'A';
		for (let i = 0; i < imagens.MAXIMO; i += 1) await enviar(Buffer.concat([PDF, Buffer.from(String(i))]));
		await expect(enviar(Buffer.concat([PDF, Buffer.from('mais')]))).rejects.toMatchObject({ status: 422 });
	});

	test('remover renumera as demais', async () => {
		for (let i = 0; i < 3; i += 1) await enviar(Buffer.concat([PDF, Buffer.from(String(i))]));
		await imagens.remover({}, 7, 1);
		expect(banco.map((x) => x.seq)).toEqual([1, 2]);
	});
});
