/*
 * Importar holerites, parte HTTP (controllers/financeiro/holerite.js), sem banco: permissões da importação da folha.
 *   138.02 (Novo) sempre e 138.04 (Excluir) para substituir os holerites que já existem; sem elas, 403 com o caminho da
 *   permissão, sem ler o arquivo, sem gravar e sem auditoria.
 * As regras e a gravação ficam em holerite_importacao.test.js.
 * Rodar: npx jest test/financeiro/holerite_importacao_controller.test.js
 */
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../utils/filtro_avancado', () => ({ catalogoPublico: jest.fn() }));
jest.mock('../../services/parametro/textos_empresa', () => ({ ErroTexto: class ErroTexto extends Error {} }));
jest.mock('../../services/financeiro/baixa/banco', () => ({ ErroBaixa: class ErroBaixa extends Error {}, moeda: (v) => String(v) }));
jest.mock('../../services/financeiro/holerite', () => ({
	ErroHolerite: jest.requireActual('../../services/financeiro/holerite/regras').ErroHolerite,
	regrasImportacao: jest.requireActual('../../services/financeiro/holerite/importacao/regras'),
	opcoesImportacao: jest.fn(), analisarImportacao: jest.fn(), importar: jest.fn(),
}));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const holerite = require('../../services/financeiro/holerite');
const controller = require('../../controllers/financeiro/holerite');

const USUARIO = 7;
let liberadas;

const corpo = (extra = {}) => ({
	sistema: 2, competencia: '06/2026', arquivo: { nome: 'folha.xls', conteudo: Buffer.from('folha').toString('base64') }, conferencia: 'abc', ...extra,
});
async function pedir(fn, body) {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	await controller[fn]({ userId: USUARIO, headers: {}, params: {}, query: {}, body }, res);
	return { status: res.statusCode, corpo: res.corpo };
}

function conferirRecusa(r, codigo, funcao) {
	expect(r.status).toBe(403);
	expect(r.corpo.permissao).toBe(codigo);
	expect(r.corpo.message).toContain('Aba Financeiro &gt; Pagamentos &gt; Holerites &gt; 138 - Cadastro');
	expect(r.corpo.message).toContain(`Marcar ${funcao}`);
	expect(helper.verificarPermissao).toHaveBeenLastCalledWith(codigo, USUARIO);
	for (const servico of [holerite.opcoesImportacao, holerite.analisarImportacao, holerite.importar]) expect(servico).not.toHaveBeenCalled();
	for (const log of [auditoria.registrar, auditoria.registrarLote, auditoria.logDesktop]) expect(log).not.toHaveBeenCalled();
}

beforeEach(() => {
	jest.clearAllMocks();
	liberadas = ['138.02', '138.04'];
	helper.verificarPermissao.mockImplementation(async (codigo) => liberadas.includes(codigo));
	holerite.opcoesImportacao.mockResolvedValue({ sistemas: [] });
	holerite.analisarImportacao.mockResolvedValue({ pessoas: [], conferencia: 'abc' });
	holerite.importar.mockResolvedValue({ competencia: '06/2026', observacao: 'Importação', incluidos: [{ numero: 901, funcionario: 1, funcionario_nome: 'Ana', competencia: '06/2026', itens: [] }], excluidos: [] });
});

describe('sem a permissão: 403 com o caminho e nada gravado', () => {
	test.each([
		['importar', 'POST /holerite/importacao'],
		['analisarImportacao', 'POST /holerite/importacao/previa'],
		['opcoesImportacao', 'GET /holerite/importacao/opcoes'],
	])('%s (%s) sem a 138.02, mesmo com a 138.04', async (fn) => {
		liberadas = ['138.04'];
		conferirRecusa(await pedir(fn, corpo()), '138.02', 'Novo (138.02)');
	});

	test.each(['importar', 'analisarImportacao'])('%s substituindo os que já existem sem a 138.04, mesmo com a 138.02', async (fn) => {
		liberadas = ['138.02'];
		conferirRecusa(await pedir(fn, corpo({ existentes: 'substituir' })), '138.04', 'Excluir (138.04)');
	});

	test('a permissão vem antes dos campos: corpo inválido também responde 403', async () => {
		liberadas = [];
		conferirRecusa(await pedir('importar', {}), '138.02', 'Novo (138.02)');
	});
});

describe('com a permissão', () => {
	test('importar sem substituir pede só a 138.02, grava e registra a auditoria', async () => {
		liberadas = ['138.02'];
		const r = await pedir('importar', corpo());
		expect(r).toMatchObject({ status: 201, corpo: { importados: 1, substituidos: 0 } });
		expect(helper.verificarPermissao.mock.calls).toEqual([['138.02', USUARIO]]);
		expect(holerite.importar).toHaveBeenCalledWith(expect.objectContaining({ existentes: 'pular' }), 'abc');
		expect(auditoria.registrarLote).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ tabela: 'holerites', acao: 'I', registroId: 901 })]);
	});

	test('importar substituindo com as duas permissões grava', async () => {
		expect((await pedir('importar', corpo({ existentes: 'substituir' }))).status).toBe(201);
		expect(helper.verificarPermissao.mock.calls).toEqual([['138.02', USUARIO], ['138.04', USUARIO]]);
		expect(holerite.importar).toHaveBeenCalledWith(expect.objectContaining({ existentes: 'substituir' }), 'abc');
	});

	test('opções sem a 138.04 abrem com o aviso de que não pode substituir', async () => {
		liberadas = ['138.02'];
		const r = await pedir('opcoesImportacao');
		expect(r.status).toBe(200);
		expect(r.corpo.aviso_substituir).toContain('Marcar Excluir (138.04)');
	});
});
