/*
 * Cadastro de produtos, etapa 5 (CadProdutos.pas): "Controla lote/série" e prazo de validade do lote
 * (controllers/compra/produto_lote.js) e fotos pelo parâmetro GRAVAR_FOTO (controllers/compra/produto_fotos.js).
 * Sem banco: só as regras puras e a gravação de arquivos numa pasta temporária.
 * Rodar: npx jest test/compra/produto_lote_fotos
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const lote = require('../../controllers/compra/produto_lote');
const fotos = require('../../controllers/compra/produto_fotos');

const cfgLote = { tipo: 'L', exigirValidade: false };
const sit = (o = {}) => ({ estoque: 0, identificados: 0, total: 0, grade: 0, ...o });
const conferir = (antes, dados, s = sit(), cfg = cfgLote) => {
	const problemas = [];
	const r = lote.conferir({ antes, dados: { prazo_dias_lote_mont: 0, ...dados }, sit: s, cfg }, problemas);
	return { ...r, problemas };
};

describe('Controla lote/série no cadastro (CadProdutos.pas)', () => {
	test('ligar sem estoque: permitido e marca "ligou"', () => {
		const r = conferir({ codigo: 1, contr_lote_serie: 'N' }, { contr_lote_serie: 'S' });
		expect(r.problemas).toEqual([]);
		expect(r.ligou).toBe(true);
	});
	test('com estoque maior que zero não muda (nos dois sentidos)', () => {
		expect(conferir({ codigo: 1, contr_lote_serie: 'N' }, { contr_lote_serie: 'S' }, sit({ estoque: 3 })).problemas[0]).toMatch(/estoque maior que zero/);
		expect(conferir({ codigo: 1, contr_lote_serie: 'S' }, { contr_lote_serie: 'N' }, sit({ estoque: 0.5 })).problemas[0]).toMatch(/estoque maior que zero/);
	});
	test('estoque negativo não bloqueia (o desktop só olha estoque > 0)', () => {
		expect(conferir({ codigo: 1, contr_lote_serie: 'N' }, { contr_lote_serie: 'S' }, sit({ estoque: -2 })).problemas).toEqual([]);
	});
	test('produto de grade não muda', () => {
		expect(conferir({ codigo: 1, contr_lote_serie: 'N' }, { contr_lote_serie: 'S' }, sit({ grade: 7 })).problemas[0]).toMatch(/grade/);
	});
	test('desligar com lote identificado é recusado; só com o lote vazio, permitido', () => {
		expect(conferir({ codigo: 1, contr_lote_serie: 'S' }, { contr_lote_serie: 'N' }, sit({ identificados: 2, total: 3 })).problemas[0]).toMatch(/já possua lançamentos/);
		const r = conferir({ codigo: 1, contr_lote_serie: 'S' }, { contr_lote_serie: 'N' }, sit({ total: 1 }));
		expect(r.problemas).toEqual([]);
		expect(r.desligou).toBe(true);
	});
	test('sem mudança da marca, estoque não importa', () => {
		const r = conferir({ codigo: 1, contr_lote_serie: 'S' }, { contr_lote_serie: 'S', prazo_dias_lote_mont: 30 }, sit({ estoque: 10, identificados: 2 }));
		expect(r.problemas).toEqual([]);
		expect(r.mudou).toBe(false);
	});
	test('produto novo não liga o lote vazio', () => {
		expect(conferir(null, { contr_lote_serie: 'S' }).ligou).toBe(false);
	});
	test('prazo obrigatório só com controle por lote, EXIGIR = S e a marca editável', () => {
		const exigir = { tipo: 'L', exigirValidade: true };
		expect(conferir(null, { contr_lote_serie: 'S' }, sit(), exigir).problemas[0]).toMatch(/prazo de validade/);
		expect(conferir(null, { contr_lote_serie: 'S', prazo_dias_lote_mont: 90 }, sit(), exigir).problemas).toEqual([]);
		expect(conferir(null, { contr_lote_serie: 'S' }, sit(), { tipo: 'A', exigirValidade: true }).problemas).toEqual([]);
		expect(conferir(null, { contr_lote_serie: 'N' }, sit(), exigir).problemas).toEqual([]);
		// Com estoque a marca fica travada no desktop e o prazo não é exigido
		expect(conferir({ codigo: 1, contr_lote_serie: 'S' }, { contr_lote_serie: 'S' }, sit({ estoque: 5 }), exigir).problemas).toEqual([]);
	});
	test('prazo acima do limite', () => {
		expect(conferir(null, { contr_lote_serie: 'S', prazo_dias_lote_mont: 100000 }).problemas[0]).toMatch(/até/);
	});
});

describe('Fotos pelo parâmetro GRAVAR_FOTO (CadProdutos.pas)', () => {
	const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20, 1)]);
	const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20, 2)]);
	let pasta;
	beforeEach(() => { pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'fotos-')); });
	afterEach(() => fs.rmSync(pasta, { recursive: true, force: true }));

	test('nomes como o desktop: arquivo 4698-001.jpg e cópias 4698.JPG, 4698(1).JPG', () => {
		expect(fotos.nomeArquivo(4698, 1, '.jpg')).toBe('4698-001.jpg');
		expect(fotos.nomeArquivo(4698, 12, '.png')).toBe('4698-012.png');
		expect(fotos.nomeCopia(4698, 1)).toBe('4698.JPG');
		expect(fotos.nomeCopia(4698, 3)).toBe('4698(2).JPG');
	});
	test('conteúdo de fotos_prod.FOTO: imagem ou nome de arquivo', () => {
		expect(fotos.conteudoFoto(JPG).tipo).toBe('imagem');
		expect(fotos.conteudoFoto(Buffer.from('4698-001.jpg', 'latin1'))).toEqual({ tipo: 'arquivo', nome: '4698-001.jpg' });
		expect(fotos.conteudoFoto(null).tipo).toBe('vazia');
	});
	test('formatos que o desktop abre: no banco só JPG; na pasta JPG e PNG', () => {
		expect(fotos.formatosAceitos({ modo: 'I' })).toEqual(['image/jpeg']);
		expect(fotos.formatosAceitos({ modo: 'C' })).toEqual(['image/jpeg', 'image/png']);
	});
	test('modo C com pasta: grava o arquivo e devolve o nome; sem pasta: a imagem vai para o banco', () => {
		const r = fotos.gravarNova({ modo: 'C', acessivel: true, pasta }, { produto: 10, seq: 2, buffer: PNG, mime: 'image/png' });
		expect(r).toEqual({ valor: '10-002.png', arquivo: '10-002.png', noBanco: false });
		expect(fs.readFileSync(path.join(pasta, '10-002.png')).equals(PNG)).toBe(true);
		const semPasta = fotos.gravarNova({ modo: 'C', acessivel: false, pasta: '' }, { produto: 10, seq: 3, buffer: JPG, mime: 'image/jpeg' });
		expect(semPasta.noBanco).toBe(true);
		expect(fotos.gravarNova({ modo: 'I', acessivel: true, pasta }, { produto: 10, seq: 1, buffer: JPG, mime: 'image/jpeg' }).noBanco).toBe(true);
	});
	test('renumerar troca os nomes dos arquivos sem colidir (como o Renumerar do desktop)', () => {
		fs.writeFileSync(path.join(pasta, '10-001.jpg'), 'a');
		fs.writeFileSync(path.join(pasta, '10-002.png'), 'b');
		fs.writeFileSync(path.join(pasta, 'outro.jpg'), 'c');
		const mud = fotos.renomearArquivos({ acessivel: true, pasta }, 10, [
			{ codigo: 2, seq: 1, foto: '10-002.png' }, { codigo: 1, seq: 2, foto: '10-001.jpg' }, { codigo: 3, seq: 3, foto: 'outro.jpg' },
		]);
		expect(mud).toEqual([{ codigo: 2, nome: '10-001.png' }, { codigo: 1, nome: '10-002.jpg' }]);
		expect(fs.readFileSync(path.join(pasta, '10-001.png'), 'utf8')).toBe('b');
		expect(fs.readFileSync(path.join(pasta, '10-002.jpg'), 'utf8')).toBe('a');
		expect(fs.existsSync(path.join(pasta, 'outro.jpg'))).toBe(true);
	});
	test('apagar só o arquivo com o nome dado pelo cadastro', () => {
		fs.writeFileSync(path.join(pasta, '10-001.jpg'), 'a');
		fs.writeFileSync(path.join(pasta, 'compartilhada.jpg'), 'b');
		expect(fotos.apagarArquivo({ acessivel: true, pasta }, 10, '10-001.jpg')).toBe(true);
		expect(fotos.apagarArquivo({ acessivel: true, pasta }, 10, 'compartilhada.jpg')).toBe(false);
		expect(fotos.apagarArquivo({ acessivel: true, pasta }, 10, '../../etc/passwd')).toBe(false);
		expect(fs.existsSync(path.join(pasta, 'compartilhada.jpg'))).toBe(true);
	});
	test('pasta: CAMINHO_FOTOS do .env; parametros.FOTOS do Windows não é usado quando não existe no servidor', () => {
		process.env.CAMINHO_FOTOS = pasta;
		expect(fotos.resolverPasta('C:/MaestriaTech-MaestriaTech/IMAGENSPRODUTOS/')).toBe(pasta);
		delete process.env.CAMINHO_FOTOS;
		// Pasta do parâmetro que não existe no servidor (uma que existisse nesta máquina, como C:/XKEY-SAX, mudaria o resultado).
		expect(fotos.resolverPasta(path.join(pasta, 'sem-pasta-no-servidor', 'IMAGENSPRODUTOS'))).toBe('');
		expect(fotos.resolverPasta(Buffer.from(`${pasta}\0`, 'latin1'))).toBe(pasta);
	});
	test('situação para a tela: aviso no modo C sem pasta', () => {
		expect(fotos.situacao({ modo: 'C', acessivel: false }).aviso).toMatch(/não as exibe/);
		expect(fotos.situacao({ modo: 'C', acessivel: true }).aviso).toBe('');
		expect(fotos.situacao({ modo: 'I', copia: true, acessivel: false }).aviso).toMatch(/cópia em disco/);
		expect(fotos.situacao({ modo: 'I', copia: false, acessivel: false }).aviso).toBe('');
	});
});
