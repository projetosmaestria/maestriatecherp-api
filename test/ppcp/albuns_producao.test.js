/*
 * Álbuns da OP na pasta de produção (<PRODUCAO_DIR>/<cliente>/<OS>/<OP>/<álbum>) e a impressão de etiquetas por álbum
 * e por arquivo. A pasta é montada num diretório temporário; o banco e a fila são simulados.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../../databases/sq_producao', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `x_${s}`, multiEmpresa: () => true, porEmpresa: (c) => { const o = c(); return () => o; } }));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));
jest.mock('../../services/ppcp/fila_etiquetas', () => {
	const real = jest.requireActual('../../services/ppcp/fila_etiquetas');
	let proximo = 100;
	return { ...real, existeTabela: jest.fn(async () => true), enfileirar: jest.fn(async () => proximo++) };
});
jest.mock('../../services/ppcp/etiqueta_termica', () => {
	const real = jest.requireActual('../../services/ppcp/etiqueta_termica');
	return { ...real, enviar: jest.fn(async () => ({ host: '10.0.0.5', porta: 9100 })) };
});
jest.mock('../../utils/visibilidade_producao', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../controllers/ppcp/ordens_producao_consulta', () => ({
	interno: { lerPedidos: jest.fn(async () => [{ cliente: 6386, pedido: 126663 }]) },
}));

const db = require('../../databases/sq_producao');
const fila = require('../../services/ppcp/fila_etiquetas');
const etiqueta = require('../../services/ppcp/etiqueta_termica');
const visibilidade = require('../../utils/visibilidade_producao');
const albuns = require('../../services/ppcp/albuns_producao');
const controller = require('../../controllers/ppcp/celula_impressora');

let raiz;
const antes = process.env.PRODUCAO_DIR;

const arquivo = (...partes) => {
	const destino = path.join(raiz, ...partes);
	fs.mkdirSync(path.dirname(destino), { recursive: true });
	fs.writeFileSync(destino, 'x');
};

beforeAll(() => {
	raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'producao-'));
	process.env.PRODUCAO_DIR = raiz;
	const op = ['6386', '126663', '282697'];
	['a.jpg', 'B.PNG', 'c.jpeg', 'leia.txt', '.oculto.jpg', 'Thumbs.db'].forEach((f) => arquivo(...op, '001', f));
	['10.jpg', '2.jpg'].forEach((f) => arquivo(...op, '002', f));
	arquivo(...op, 'PDF', 'ordem.pdf');
	arquivo(...op, 'pdf', 'outra.pdf');
	fs.mkdirSync(path.join(raiz, ...op, '003'), { recursive: true }); // álbum sem arquivos
	fs.mkdirSync(path.join(raiz, ...op, '.oculta'), { recursive: true });
	arquivo(...op, 'solto.jpg'); // arquivo solto na pasta da OP: não é álbum
});

afterAll(() => {
	fs.rmSync(raiz, { recursive: true, force: true });
	if (antes === undefined) delete process.env.PRODUCAO_DIR; else process.env.PRODUCAO_DIR = antes;
});

const pedidos = [{ cliente: 6386, pedido: 126663 }];

describe('listar os álbuns da OP', () => {
	test('lista os álbuns (menos PDF e ocultos) e só as imagens JPG, JPEG e PNG, em ordem natural', async () => {
		const r = await albuns.listar(282697, pedidos);
		expect(r).toMatchObject({ configurada: true, existe: true, total_arquivos: 5 });
		expect(r.albuns.map((a) => a.nome)).toEqual(['001', '002', '003']);
		expect(r.albuns[0].arquivos).toEqual(['a.jpg', 'B.PNG', 'c.jpeg']);
		expect(r.albuns[1].arquivos).toEqual(['2.jpg', '10.jpg']);
		expect(r.albuns[2].arquivos).toEqual([]);
		expect(JSON.stringify(r)).not.toContain(raiz.replace(/\\/g, '\\\\')); // o caminho do servidor não sai da API
	});

	test('OP sem pasta no disco: existe=false', async () => {
		expect(await albuns.listar(999999, pedidos)).toMatchObject({ configurada: true, existe: false, albuns: [] });
	});

	test('sem cliente ou OS válidos nenhuma pasta é montada', async () => {
		expect(albuns.pastasDaOp(282697, [{ cliente: 0, pedido: 5 }, { cliente: '../x', pedido: 5 }, { cliente: 1, pedido: null }])).toEqual([]);
		expect(albuns.pastasDaOp(282697, [{ cliente: 6386, pedido: 126663 }, { cliente: 6386, pedido: 126663 }])).toHaveLength(1);
	});

	test('PRODUCAO_DIR vazio desliga a função', async () => {
		process.env.PRODUCAO_DIR = '';
		try {
			expect(await albuns.listar(282697, pedidos)).toMatchObject({ configurada: false, existe: false });
		} finally {
			process.env.PRODUCAO_DIR = raiz;
		}
	});

	test('link simbólico para fora da pasta da OP é ignorado', async () => {
		const fora = fs.mkdtempSync(path.join(os.tmpdir(), 'fora-'));
		fs.writeFileSync(path.join(fora, 'segredo.jpg'), 'x');
		const link = path.join(raiz, '6386', '126663', '282697', '009');
		try {
			fs.symlinkSync(fora, link, 'junction');
		} catch (e) {
			fs.rmSync(fora, { recursive: true, force: true });
			return; // sem permissão para criar link neste computador
		}
		try {
			const r = await albuns.listar(282697, pedidos);
			expect(r.albuns.map((a) => a.nome)).not.toContain('009');
		} finally {
			fs.rmSync(link, { recursive: true, force: true });
			fs.rmSync(fora, { recursive: true, force: true });
		}
	});
});

describe('etiquetas a imprimir (itens)', () => {
	let lista;
	beforeAll(async () => { lista = await albuns.listar(282697, pedidos); });

	test('uma por álbum', () => {
		expect(albuns.itens(lista, 'albuns')).toEqual([{ album: '001' }, { album: '002' }, { album: '003' }]);
	});
	test('só a etiqueta de um álbum', () => {
		expect(albuns.itens(lista, 'album', '002')).toEqual([{ album: '002' }]);
	});
	test('uma por arquivo do álbum', () => {
		expect(albuns.itens(lista, 'arquivos_album', '002')).toEqual([{ album: '002', arquivo: '2.jpg' }, { album: '002', arquivo: '10.jpg' }]);
	});
	test('uma por arquivo de todos os álbuns, sem limite de quantidade', () => {
		expect(albuns.itens(lista, 'arquivos_todos')).toHaveLength(5);
		const grande = { configurada: true, existe: true, albuns: [{ nome: '001', arquivos: Array.from({ length: 1500 }, (_, i) => `f${i}.jpg`) }] };
		expect(albuns.itens(grande, 'arquivos_album', '001')).toHaveLength(1500);
	});
	test('álbum que não existe na listagem é recusado (inclusive nomes de caminho)', () => {
		for (const nome of ['999', '../..', '001/../002', '', undefined, 'PDF']) {
			expect(() => albuns.itens(lista, 'album', nome)).toThrow(albuns.ErroAlbum);
		}
	});
	test('álbum sem arquivos não gera etiquetas por arquivo', () => {
		expect(() => albuns.itens(lista, 'arquivos_album', '003')).toThrow(/não tem arquivos/);
	});
	test('pasta não encontrada ou não configurada', () => {
		expect(() => albuns.itens({ configurada: true, existe: false, albuns: [] }, 'albuns')).toThrow(/não foi encontrada/);
		expect(() => albuns.itens({ configurada: false, existe: false, albuns: [] }, 'albuns')).toThrow(/PRODUCAO_DIR/);
	});
});

describe('layout da etiqueta com álbum', () => {
	const base = { produto: 'Lâmina 24x24', cliente: '6386 - ZANGRAF', os: '126663', op: '282697', cod_barras: '282697' };

	test('PPLA: nome da imagem na linha inteira; álbum, OS e OP ao lado do código de barras, sem operação', () => {
		const t = etiqueta.montar('PPLA', { ...base, album: '001', arquivo: 'IMG_1.jpg' }, 2).toString('ascii');
		expect(t).toContain('0950020IMG_1\r'); // linha própria, sem a extensão
		expect(t).toContain('Album 001\r');
		expect(t).not.toContain('Album 001 |');
		expect(t).toContain('OS 126663');
		expect(t).toContain('OP 282697');
		expect(t).toContain('Q0002\rE\r');
		expect(t).not.toMatch(/Prod\.|ID:/);
	});
	test('sem álbum a linha não existe', () => {
		const t = etiqueta.montar('PPLA', base, 1).toString('ascii');
		expect(t).not.toContain('Album');
		expect(etiqueta.linhaAlbum(base, 40)).toBe('');
	});
	test('o nome do arquivo sai sem a extensão e, se comprido, é cortado com ~', () => {
		expect(etiqueta.linhaAlbum({ album: '001', arquivo: 'IMG_0001.jpg' }, 48)).toBe('Álbum 001 | IMG_0001');
		expect(etiqueta.linhaAlbum({ album: '001', arquivo: 'foto.v2.PNG' }, 48)).toBe('Álbum 001 | foto.v2');
		const linha = etiqueta.linhaAlbum({ album: '001', arquivo: `${'A'.repeat(80)}.jpg` }, 48);
		expect(linha.length).toBeLessThanOrEqual(48);
		expect(linha.endsWith('~')).toBe(true);
		expect(linha).not.toContain('.jpg');
	});
	test('ZPL e ESC/POS levam o álbum e o nome da imagem em linhas separadas, OS e OP', () => {
		const dados = { ...base, album: '002', arquivo: 'foto.png' };
		const zpl = etiqueta.montar('ZPL', dados, 1).toString();
		expect(zpl).toContain('^FDÁlbum 002^FS');
		expect(zpl).toContain('^FO16,136^A0N,28,28^FB448,1,0,L,0^FDfoto^FS'); // largura toda, sem a extensão
		expect(zpl).toContain('^BQN,2,4^'); // QR menor para não encostar no nome
		expect(zpl).toContain('OS 126663   OP 282697');
		const esc = etiqueta.montar('ESCPOS', dados, 1).toString('latin1');
		expect(esc).toContain('Álbum 002\n');
		expect(esc).toContain('foto\n');
		expect(esc).not.toContain('Álbum 002 |');
		expect(esc).toContain('OS 126663   OP 282697');
	});

	test('ZPL: o nome da imagem não é cortado — a fonte diminui com o tamanho e, se preciso, usa 2 linhas', () => {
		expect(etiqueta.fonteArquivoZpl('IMG_0042')).toEqual({ h: 28, linhas: 1, texto: 'IMG_0042' });
		expect(etiqueta.fonteArquivoZpl('FORMATURA_TURMA_2026_IMG_0042')).toMatchObject({ h: 24, linhas: 1 });
		expect(etiqueta.fonteArquivoZpl('A'.repeat(40))).toMatchObject({ h: 18, linhas: 1, texto: 'A'.repeat(40) });
		expect(etiqueta.fonteArquivoZpl('A'.repeat(60))).toMatchObject({ h: 18, linhas: 2, texto: 'A'.repeat(60) });
		expect(etiqueta.fonteArquivoZpl('A'.repeat(120)).texto.endsWith('~')).toBe(true);
		const zpl = etiqueta.montar('ZPL', { ...base, album: '001', arquivo: 'FORMATURA_TURMA_2026_IMG_0042.JPG' }, 1).toString();
		expect(zpl).toContain('^FDFORMATURA_TURMA_2026_IMG_0042^FS');
		expect(zpl).not.toMatch(/\.JPG|~/);
	});

	test('sem álbum o ZPL mantém o layout anterior (QR com módulo 5)', () => {
		const zpl = etiqueta.montar('ZPL', base, 1).toString();
		expect(zpl).toContain('^BQN,2,5^');
		expect(zpl).not.toContain('Álbum');
	});
});

const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (b) => { r.corpo = b; return r; };
	return r;
};
const pedido = (extra = {}) => ({ userId: 9, body: { produto: 'Lâmina', cliente: '6386 - ZANGRAF', os: '126663', op: '282697', copias: 1, linguagem: 'ZPL', ...extra } });
const celula = (tipo, endereco, linguagem = 'PPLA') => db.query.mockResolvedValue([{ celula: 4, celula_nome: 'UV', impressora_tipo: tipo, impressora_endereco: endereco, impressora_linguagem: linguagem }]);

describe('imprimir por álbum (API de fila)', () => {
	beforeEach(() => { jest.clearAllMocks(); visibilidade.liberada.mockResolvedValue(true); });

	test('uma etiqueta por arquivo do álbum: uma linha na fila para cada, com a identificação', async () => {
		celula('API', 'UV');
		const res = resposta();
		await controller.imprimir(pedido({ modo: 'arquivos_album', producao_id: 282697, album: '001', copias: 2 }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ success: true, enfileirada: true, etiquetas: 3, total: 6 });
		expect(res.corpo.fila_ids).toHaveLength(3);
		expect(fila.enfileirar).toHaveBeenCalledTimes(3);
		const chamadas = fila.enfileirar.mock.calls.map((c) => c[0]);
		expect(chamadas.map((c) => c.etiqueta.operacao)).toEqual(['Álbum 001 | a.jpg', 'Álbum 001 | B.PNG', 'Álbum 001 | c.jpeg']);
		expect(chamadas[0]).toMatchObject({ servico: 'UV', linguagem: 'PPLA', copias: 2 });
		expect(chamadas[0].etiqueta.cod_barras).toBe('282697'); // o código é o ID da produção
		expect(chamadas[0].comandos.toString('ascii')).toContain('0950020a\r'); // nome da imagem em linha própria, sem a extensão
	});

	test('uma por álbum, de todos os álbuns', async () => {
		celula('API', 'UV');
		const res = resposta();
		await controller.imprimir(pedido({ modo: 'albuns', producao_id: 282697 }), res);
		expect(res.corpo.etiquetas).toBe(3);
		expect(fila.enfileirar.mock.calls.map((c) => c[0].etiqueta.operacao)).toEqual(['Álbum 001', 'Álbum 002', 'Álbum 003']);
	});

	test('todos os arquivos de todos os álbuns', async () => {
		celula('API', 'UV');
		const res = resposta();
		await controller.imprimir(pedido({ modo: 'arquivos_todos', producao_id: 282697 }), res);
		expect(res.corpo.etiquetas).toBe(5);
	});

	test('impressora IP: todas as etiquetas seguem juntas numa só conexão', async () => {
		celula('IP', '10.0.0.5', 'ZPL');
		const res = resposta();
		await controller.imprimir(pedido({ modo: 'arquivos_album', producao_id: 282697, album: '002' }), res);
		expect(res.statusCode).toBe(200);
		expect(etiqueta.enviar).toHaveBeenCalledTimes(1);
		const bytes = etiqueta.enviar.mock.calls[0][1].toString();
		expect(bytes.match(/\^XA/g)).toHaveLength(2);
		expect(bytes).toContain('^FDÁlbum 002^FS');
		expect(bytes).toContain('^FD10^FS'); // nome da imagem na linha de baixo
	});

	test('álbum inexistente, pasta inexistente e nome de caminho são recusados e nada vai para a fila', async () => {
		celula('API', 'UV');
		for (const extra of [{ album: '999' }, { album: '../..' }, { producao_id: 111 }]) {
			const res = resposta();
			await controller.imprimir(pedido({ modo: 'album', producao_id: 282697, ...extra }), res);
			expect(res.statusCode).toBe(404);
		}
		expect(fila.enfileirar).not.toHaveBeenCalled();
	});

	test('OP fora da visibilidade do usuário responde 404 sem ler a pasta', async () => {
		celula('API', 'UV');
		visibilidade.liberada.mockResolvedValueOnce(false);
		const res = resposta();
		await controller.imprimir(pedido({ modo: 'albuns', producao_id: 282697 }), res);
		expect(res.statusCode).toBe(404);
		expect(fila.enfileirar).not.toHaveBeenCalled();
	});

	test('modo inválido ou sem producao_id', async () => {
		celula('API', 'UV');
		let res = resposta();
		await controller.imprimir(pedido({ modo: 'tudo', producao_id: 282697 }), res);
		expect(res.statusCode).toBe(422);
		res = resposta();
		await controller.imprimir(pedido({ modo: 'albuns' }), res);
		expect(res.statusCode).toBe(422);
	});

	test('etiqueta única da OP continua igual (modo op)', async () => {
		celula('API', 'UV');
		const res = resposta();
		await controller.imprimir(pedido({ modo: 'op', cod_barras: '282697' }), res);
		expect(res.corpo).toMatchObject({ success: true, etiquetas: 1 });
		expect(fila.enfileirar.mock.calls[0][0].comandos.toString('ascii')).not.toContain('Album');
	});
});
