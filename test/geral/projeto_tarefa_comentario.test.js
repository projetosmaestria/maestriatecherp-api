/*
 * Testes da linha do tempo das tarefas de projeto (etapa 2), sem banco: direitos de editar/apagar comentário (24 h,
 * gerente, supervisor), lista de menções, conferência do texto e das menções, conferência e gravação dos arquivos
 * (tipos, tamanho, quantidade, caminho dentro da pasta, imagem reduzida com miniatura) e os catálogos novos.
 * Rodar: npx jest test/geral/projeto_tarefa_comentario
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async (codigo, usuario) => Number(usuario) !== 5),
	verificarDecodificarPk: (v) => v,
}));

const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'projeto-anexos-'));
process.env.PROJETOS_ARQUIVOS_PASTA = PASTA;

const db = require('../../databases/sq_publico');
const F = require('../../controllers/geral/projeto_tarefa_filtros');
const { _interno: T } = require('../../controllers/geral/projeto_tarefa');
const { _interno: C } = require('../../controllers/geral/projeto_tarefa_comentario');
const anexos = require('../../services/geral/projeto_anexos');

const dataHora = (horasAtras) => new Date(Date.now() - horasAtras * 3600 * 1000).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ');
const TAREFA = { id: 6, projeto_id: 12, gerente_id: 9 };

afterAll(() => fs.rmSync(PASTA, { recursive: true, force: true }));

describe('direitos do comentário (decisão 10)', () => {
	const ac = (eu, supervisor = false) => ({ eu, supervisor });
	test('autor edita e apaga nas primeiras 24 horas', () => {
		expect(T.direitosComentario({ usuario_id: 2, data_hora: dataHora(1) }, TAREFA, ac(2))).toEqual({ editar: true, apagar: true });
	});
	test('depois de 24 horas o autor não edita nem apaga', () => {
		expect(T.direitosComentario({ usuario_id: 2, data_hora: dataHora(25) }, TAREFA, ac(2))).toEqual({ editar: false, apagar: false });
	});
	test('gerente do projeto e supervisor apagam a qualquer tempo, sem editar', () => {
		expect(T.direitosComentario({ usuario_id: 2, data_hora: dataHora(48) }, TAREFA, ac(9))).toEqual({ editar: false, apagar: true });
		expect(T.direitosComentario({ usuario_id: 2, data_hora: dataHora(1) }, TAREFA, ac(7, true))).toEqual({ editar: false, apagar: true });
	});
	test('outra pessoa não edita nem apaga', () => {
		expect(T.direitosComentario({ usuario_id: 2, data_hora: dataHora(1) }, TAREFA, ac(3))).toEqual({ editar: false, apagar: false });
	});
});

describe('menções', () => {
	test('lista de códigos aceita array, JSON, texto e objetos, sem repetir', () => {
		expect(C.codigos([3, '4', 3])).toEqual([3, 4]);
		expect(C.codigos('[2,{"codigo":5}]')).toEqual([2, 5]);
		expect(C.codigos('7, 8,x')).toEqual([7, 8]);
		expect(C.codigos(undefined)).toEqual([]);
		expect(C.codigos('')).toEqual([]);
	});
	test('só participantes do projeto com 1045.01 podem ser mencionados', async () => {
		db.query.mockImplementationOnce(async () => [
			{ codigo: 3, nome: 'Rafael ', apelido: 'Rafa' }, { codigo: 5, nome: 'Marcos', apelido: '' },
		]);
		expect(await C.mencionaveis(12)).toEqual([{ codigo: 3, nome: 'Rafael', apelido: 'Rafa' }]);
	});
	test('conferência: texto obrigatório sem arquivo, limite de tamanho e menção de quem não participa', async () => {
		db.query.mockImplementation(async () => [{ codigo: 3, nome: 'Rafael', apelido: '' }]);
		const vazio = await C.conferirTexto({ texto: '  ' }, TAREFA, true);
		expect(vazio.problemas).toEqual(['Escreva o comentário ou anexe um arquivo.']);
		const semTexto = await C.conferirTexto({ texto: '' }, TAREFA, false);
		expect(semTexto.problemas).toEqual([]);
		const longo = await C.conferirTexto({ texto: 'x'.repeat(C.MAX_TEXTO + 1) }, TAREFA, true);
		expect(longo.problemas[0]).toMatch(/passa de 5\.000 caracteres/);
		const fora = await C.conferirTexto({ texto: 'oi @Rafael', mencoes: [3, 99] }, TAREFA, true);
		expect(fora.problemas[0]).toMatch(/código 99/);
		expect(fora.mencoes.map((m) => m.codigo)).toEqual([3]);
		const ok = await C.conferirTexto({ texto: 'linha 1\r\nlinha 2 ', mencoes: '[3]' }, TAREFA, true);
		expect(ok).toEqual({ texto: 'linha 1\nlinha 2', mencoes: [{ codigo: 3, nome: 'Rafael', apelido: '' }], problemas: [] });
		db.query.mockImplementation(async () => []);
	});
});

describe('arquivos (decisão 9)', () => {
	const arquivo = (nome, size = 10) => ({ originalFilename: nome, size });
	test('tipos aceitos, tamanho, vazio e quantidade', () => {
		expect(anexos.conferir([arquivo('foto.JPG'), arquivo('orcamento.pdf'), arquivo('planta.dwg')])).toEqual([]);
		expect(anexos.conferir([arquivo('virus.exe')])[0]).toMatch(/tipo de arquivo não aceito/);
		expect(anexos.conferir([arquivo('grande.pdf', 21 * 1024 * 1024)])[0]).toMatch(/passa de 20 MB/);
		expect(anexos.conferir([arquivo('vazio.txt', 0)])[0]).toMatch(/vazio/);
		expect(anexos.conferir(Array.from({ length: 11 }, (_, i) => arquivo(`f${i}.pdf`)))[0]).toMatch(/no máximo 10/);
	});
	test('nome sem pastas nem caracteres de controle e extensão', () => {
		expect(anexos.nomeLimpo('../../etc/pass:wd.txt')).toBe('pass wd.txt');
		expect(anexos.nomeLimpo('')).toBe('arquivo');
		expect(anexos.extensaoDe('Relatório.Final.XLSX')).toBe('xlsx');
		expect(anexos.extensaoDe('sem_extensao')).toBe('');
	});
	test('caminho sempre dentro da pasta de arquivos', () => {
		expect(anexos.absoluto('dp/2026-12/a.jpg')).toBe(path.join(PASTA, 'dp', '2026-12', 'a.jpg'));
		expect(() => anexos.absoluto('../fora.txt')).toThrow(/inválido/);
		expect(() => anexos.absoluto('/etc/passwd')).toThrow(/inválido/);
	});
	test('imagem é reduzida e ganha miniatura; arquivo comum é copiado; temporário apagado', async () => {
		const sharp = require('sharp');
		const tmpImg = path.join(PASTA, 'entrada.png');
		await sharp({ create: { width: 3000, height: 1500, channels: 3, background: '#336699' } }).png().toFile(tmpImg);
		const img = await anexos.gravar({ filepath: tmpImg, originalFilename: 'loja.png', size: fs.statSync(tmpImg).size });
		expect(img).toMatchObject({ nome: 'loja.png', mime: 'image/jpeg', largura: 2560, altura: 1280 });
		expect(img.arquivo).toMatch(/^dp[\\/]\d{4}-\d{2}[\\/][0-9a-f]{32}\.jpg$/);
		const meta = await sharp(anexos.absoluto(img.miniatura)).metadata();
		expect(Math.max(meta.width, meta.height)).toBe(480);
		expect(fs.existsSync(tmpImg)).toBe(false);

		const tmpTxt = path.join(PASTA, 'entrada.txt');
		fs.writeFileSync(tmpTxt, 'orçamento');
		const txt = await anexos.gravar({ filepath: tmpTxt, originalFilename: 'orcamento.txt', size: 10 });
		expect(txt).toMatchObject({ nome: 'orcamento.txt', mime: 'text/plain', miniatura: null });
		expect(fs.readFileSync(anexos.absoluto(txt.arquivo), 'utf8')).toBe('orçamento');

		anexos.apagar([img.arquivo, img.miniatura, txt.arquivo]);
		await new Promise((ok) => setTimeout(ok, 50));
		expect(fs.existsSync(anexos.absoluto(img.arquivo))).toBe(false);
		expect(fs.existsSync(anexos.absoluto(txt.arquivo))).toBe(false);
	});
});

describe('catálogos da listagem', () => {
	test('comentários, arquivos e último comentário entram nas colunas e no filtro avançado', () => {
		const campos = F.campos();
		const colunas = F.colunas();
		for (const k of ['comentarios', 'anexos', 'ultimo_comentario']) {
			expect(campos[k]).toBeDefined();
			expect(colunas[k]).toBeDefined();
			expect(campos[k].sql).toMatch(/projeto_(registro|anexo)/);
		}
		expect(campos.ultimo_comentario.tipo).toBe('data');
	});
});
