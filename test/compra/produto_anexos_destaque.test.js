/*
 * Anexos do produto ("Anexar documentos..." do desktop: anexos_produto + anexos_produto_itens em partes de 2 MB) e
 * "Destacar" (cad_prod.DESTACAR_GRID, 009.44). Sem banco: as consultas são respondidas pelo mock.
 * Rodar: npx jest test/compra/produto_anexos_destaque
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('formidable', () => ({ IncomingForm: jest.fn() }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const formidable = require('formidable');
const publico = require('../../databases/sq_publico');
const auditoria = require('../../utils/auditoria');
const helper = require('../../utils/helper.util');
const regras = require('../../services/compras/produto_anexos_regras');
const anexos = require('../../controllers/compra/produto_anexos');
const destaque = require('../../controllers/compra/produto_destaque');

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 0x20), Buffer.from('%%EOF')]);
const sqls = [];
function responder(regrasSql) {
	publico.query.mockImplementation(async (sql, opcoes) => {
		sqls.push({ sql, repl: opcoes && opcoes.replacements });
		for (const [padrao, r] of regrasSql) if (padrao.test(sql)) return typeof r === 'function' ? r(sql, opcoes && opcoes.replacements) : r;
		return [];
	});
	publico.transaction.mockImplementation(async (fn) => fn({}));
}
function resposta() {
	const r = { statusCode: 200, headers: {} };
	r.status = jest.fn((c) => { r.statusCode = c; return r; });
	r.json = jest.fn((b) => { r.body = b; return r; });
	r.send = jest.fn((b) => { r.body = b; return r; });
	r.setHeader = jest.fn((k, v) => { r.headers[k] = v; });
	return r;
}
const req = (extra = {}) => ({ params: { id: '183' }, query: {}, body: {}, userId: 7, supervisor: 'N', headers: {}, ...extra });
const PRODUTO = [/FROM cad_prod WHERE CODIGO/, [{ codigo: 183, descricao: 'Tinta acrílica', destacar: 'N' }]];

beforeEach(() => {
	sqls.length = 0;
	publico.query.mockReset();
	auditoria.registrar.mockClear();
	helper.verificarPermissao.mockImplementation(async () => true);
});

describe('regras dos anexos (como u_cadastroAnexos.pas)', () => {
	test('divide em partes de 2 MB e junta de volta', () => {
		const grande = Buffer.alloc(regras.TAMANHO_PARTE * 2 + 10, 7);
		const partes = regras.dividir(grande);
		expect(partes.map((p) => p.length)).toEqual([regras.TAMANHO_PARTE, regras.TAMANHO_PARTE, 10]);
		expect(regras.juntar(partes).equals(grande)).toBe(true);
		expect(regras.dividir(PDF)).toHaveLength(1);
		expect(regras.juntar([null, Buffer.from('ab'), 'c']).toString()).toBe('abc');
	});
	test('descrição obrigatória, até 50 caracteres, sem forçar maiúsculas', () => {
		expect(regras.validarDescricao('   ').erro).toBe('Descrição: obrigatória.');
		expect(regras.validarDescricao('x'.repeat(51)).erro).toMatch(/até 50/);
		expect(regras.validarDescricao('  Ficha Técnica\n ').descricao).toBe('Ficha Técnica');
	});
	test('tipo pelo conteúdo, extensão gravada e nome do download', () => {
		expect(regras.tipoAnexo(PDF, 'ficha.pdf')).toEqual({ ext: '.PDF', mime: 'application/pdf' });
		expect(regras.tipoAnexo(Buffer.from('MZ\x90\x00programa executavel'), 'virus.pdf')).toBeNull();
		expect(regras.extensaoGravada('pdf')).toBe('.PDF');
		expect(regras.nomeDownload({ descricao: 'Ficha: técnica', tipo_arquivo: '.PDF' })).toBe('Ficha técnica.pdf');
		expect(regras.proximoItem(null)).toBe(1);
		expect(regras.proximoItem(3)).toBe(4);
		expect(regras.destacado('S')).toBe(true);
		expect(regras.destacado(null)).toBe(false);
	});
});

describe('anexos: permissões', () => {
	test('consultar exige 009.01 e gravar 009.03, com o caminho no aviso', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '009.01');
		const r1 = resposta();
		await anexos.listar(req(), r1);
		expect(r1.statusCode).toBe(403);
		expect(r1.body.message).toMatch(/009 - Cadastro &gt; Marcar Consultar - Acesso pelo Menu \(009\.01\)/);

		helper.verificarPermissao.mockImplementation(async (c) => c !== '009.03');
		const r2 = resposta();
		await anexos.remover(req({ params: { id: '183', anexo: '5' } }), r2);
		expect(r2.statusCode).toBe(403);
		expect(r2.body.message).toMatch(/Marcar Alterar \(009\.03\)/);
		expect(sqls.some((s) => /DELETE/.test(s.sql))).toBe(false);
	});
	test('produto inexistente: 404', async () => {
		responder([]);
		const r = resposta();
		await anexos.listar(req(), r);
		expect(r.statusCode).toBe(404);
	});
});

describe('anexos: gravação', () => {
	test('lista sem o conteúdo, com tamanho e nome do download', async () => {
		responder([PRODUTO, [/FROM \S+\.anexos_produto a/, [{ id: 9, item: 1, descricao: 'Manual', tipo_arquivo: '.PDF', data_cadastro: '2026-11-28', data_alteracao: '2026-11-28', tamanho: 120 }]]]);
		const r = resposta();
		await anexos.listar(req(), r);
		expect(r.body.itens).toEqual([expect.objectContaining({ id: 9, tipo: 'PDF', nome_arquivo: 'Manual.pdf', disponivel: true, tamanho: 120 })]);
		expect(sqls.find((s) => /anexos_produto a/.test(s.sql)).sql).not.toMatch(/SELECT[^]*CONTEUDO conteudo/);
	});

	test('inclui com o próximo ITEM, conteúdo em anexos_produto_itens e auditoria no produto', async () => {
		const arquivo = path.join(os.tmpdir(), `anexo-teste-${process.pid}.pdf`);
		fs.writeFileSync(arquivo, PDF);
		formidable.IncomingForm.mockImplementation(() => ({ parse: (r, cb) => cb(null, { descricao: ['Ficha técnica'] }, { arquivo: [{ filepath: arquivo, originalFilename: 'ficha.pdf' }] }) }));
		responder([PRODUTO, [/MAX\(ITEM\)/, [{ maior: 2 }]], [/INSERT INTO \S+\.anexos_produto \(/, [41]]]);
		const r = resposta();
		await anexos.incluir(req(), r);
		expect(r.statusCode).toBe(201);
		const cab = sqls.find((s) => /INSERT INTO \S+\.anexos_produto \(/.test(s.sql));
		expect(cab.repl).toEqual(expect.objectContaining({ produto: 183, item: 3, descricao: 'Ficha técnica', tipo: '.PDF' }));
		const item = sqls.find((s) => /INSERT INTO \S+\.anexos_produto_itens/.test(s.sql));
		expect(item.repl.anexo).toBe(41);
		expect(item.repl.conteudo.equals(PDF)).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'cad_prod', registroId: 183, acao: 'A', depois: { anexo_incluido: 'Ficha técnica (PDF)' },
		}));
		await new Promise((ok) => setTimeout(ok, 20));
		expect(fs.existsSync(arquivo)).toBe(false);
	});

	test('arquivo de tipo não aceito ou sem descrição: 422 e nada gravado', async () => {
		const arquivo = path.join(os.tmpdir(), `anexo-teste-${process.pid}.exe`);
		fs.writeFileSync(arquivo, Buffer.from('MZ\x90\x00programa executavel'));
		formidable.IncomingForm.mockImplementation(() => ({ parse: (r, cb) => cb(null, { descricao: [''] }, { arquivo: [{ filepath: arquivo, originalFilename: 'programa.pdf' }] }) }));
		responder([PRODUTO]);
		const r = resposta();
		await anexos.incluir(req(), r);
		expect(r.statusCode).toBe(422);
		expect(r.body.erros).toEqual(['Descrição: obrigatória.', expect.stringMatching(/^Arquivo: envie PDF/)]);
		expect(sqls.some((s) => /INSERT/.test(s.sql))).toBe(false);
	});

	test('baixa juntando as partes na ordem', async () => {
		responder([PRODUTO, [/FROM \S+\.anexos_produto WHERE ID/, [{ id: 9, item: 1, descricao: 'Manual', tipo_arquivo: '.PDF' }]],
			[/CONTEUDO conteudo/, [{ conteudo: PDF.subarray(0, 50) }, { conteudo: PDF.subarray(50) }]]]);
		const r = resposta();
		await anexos.baixar(req({ params: { id: '183', anexo: '9' }, query: { baixar: '1' } }), r);
		expect(r.body.equals(PDF)).toBe(true);
		expect(r.headers['Content-Type']).toBe('application/pdf');
		expect(r.headers['Content-Disposition']).toMatch(/^attachment; filename="Manual\.pdf"/);
	});

	test('altera a descrição e remove (partes e cabeçalho) com auditoria', async () => {
		responder([PRODUTO, [/FROM \S+\.anexos_produto WHERE ID/, [{ id: 9, item: 1, descricao: 'Manual', tipo_arquivo: '.PDF' }]]]);
		const r1 = resposta();
		await anexos.alterar(req({ params: { id: '183', anexo: '9' }, body: { descricao: 'Manual de instalação' } }), r1);
		expect(r1.body.message).toBe('Descrição do anexo alterada.');
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ antes: { anexo_descricao: 'Manual' }, depois: { anexo_descricao: 'Manual de instalação' } }));

		const r2 = resposta();
		await anexos.remover(req({ params: { id: '183', anexo: '9' } }), r2);
		expect(r2.body.message).toBe('Anexo removido.');
		expect(sqls.filter((s) => /^DELETE/.test(s.sql.trim())).map((s) => s.sql)).toEqual([
			expect.stringMatching(/anexos_produto_itens WHERE ANEXO_ID = :id/), expect.stringMatching(/anexos_produto WHERE ID = :id AND PRODUTO_ID/)]);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ antes: { anexo_removido: 'Manual (PDF)' } }));
	});
});

describe('base sem as tabelas de anexos do desktop', () => {
	const semTabela = () => { const e = new Error("Table 'x.anexos_produto' doesn't exist"); e.original = { errno: 1146, code: 'ER_NO_SUCH_TABLE' }; throw e; };
	test('a lista volta vazia com o aviso e a exclusão do produto segue', async () => {
		responder([PRODUTO, [/anexos_produto/, semTabela]]);
		const r = resposta();
		await anexos.listar(req(), r);
		expect(r.body.itens).toEqual([]);
		expect(r.body.indisponivel).toMatch(/não tem as tabelas de anexos/);
		await expect(anexos.apagarDoProduto(183, {})).resolves.toBeUndefined();
	});
});

describe('Destacar (009.44)', () => {
	test('sem a permissão: 403 com o caminho e nada gravado', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '009.44');
		responder([PRODUTO]);
		const r = resposta();
		await destaque.alternar(req(), r);
		expect(r.statusCode).toBe(403);
		expect(r.body.message).toMatch(/Marcar Destacar Produto \(009\.44\)/);
		expect(sqls.some((s) => /UPDATE/.test(s.sql))).toBe(false);
	});
	test('sem o campo inverte; grava S/N como o desktop e registra no histórico', async () => {
		responder([PRODUTO]);
		const r = resposta();
		await destaque.alternar(req(), r);
		expect(r.body).toEqual(expect.objectContaining({ destacado: true, destacar_grid: 'S' }));
		expect(sqls.find((s) => /UPDATE cad_prod SET DESTACAR_GRID/.test(s.sql)).repl).toEqual({ valor: 'S', codigo: 183 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ antes: { destacar_grid: 'Não' }, depois: { destacar_grid: 'Sim' } }));
	});
	test('valor pedido igual ao atual: não grava nem registra', async () => {
		responder([PRODUTO]);
		const r = resposta();
		await destaque.alternar(req({ body: { destacar: false } }), r);
		expect(r.body.destacado).toBe(false);
		expect(sqls.some((s) => /UPDATE/.test(s.sql))).toBe(false);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});
