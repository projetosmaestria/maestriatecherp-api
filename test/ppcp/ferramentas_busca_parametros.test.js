/*
 * PPCP > Cadastros: parâmetros lidos pelos cadastros auxiliares no desktop (Ferramentas.pas, CadFerramentas.pas e
 * TFRM_ConsultaPadrao) e busca de ferramentas/produtos por todos os códigos de COD_PROD_PRODUCAO. Sem banco. Dados fictícios.
 * Rodar: npx jest test/ppcp/ferramentas_busca_parametros
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, ehSupervisor: jest.fn(async () => true) }));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));
jest.mock('../../services/precos', () => ({}));
jest.mock('../../services/estoque/movimento', () => ({}));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/parametros_cliente', () => ({ sistema: jest.fn(async () => ({})), empresaDoLogin: jest.fn(async () => null) }));

const producao = require('../../databases/sq_producao');
const publico = require('../../databases/sq_publico');
const { ASSUNTOS, todos } = require('../../utils/parametros_catalogo');
const cadastros = require('../../controllers/ppcp/cadastros');
const produtos = require('../../controllers/compra/produto_cadastro');

const resposta = () => { const r = { json: jest.fn(() => r), status: jest.fn(() => r), send: jest.fn(() => r) }; return r; };

async function listar(controlador, banco, query) {
	const sqls = [];
	banco.query.mockReset();
	banco.query.mockImplementation(async (sql, o = {}) => { sqls.push({ sql, repl: o.replacements }); return /COUNT\(\*\) total/.test(sql) ? [{ total: 0 }] : []; });
	const res = resposta();
	await controlador.index({ query, headers: {}, params: {} }, res);
	return { res, total: sqls.find((s) => /COUNT\(\*\) total/.test(s.sql)) };
}

test('ferramentas: a busca procura por todos os códigos do produto e pelas referências', async () => {
	const { res, total } = await listar(cadastros.controlador('ferramentas'), producao, { texto: 'AZ-40', somente_total: '1' });
	expect(res.status).not.toHaveBeenCalled();
	for (const c of ['p.DESCRICAO', 'f.REFERENCIA', 'p.NUM_ORIGINAL', 'p.NUM_FABRICANTE', 'p.OUTRO_COD']) expect(total.sql).toContain(`${c} LIKE :texto`);
	expect(total.sql).toMatch(/OR EXISTS \(SELECT 1 FROM \S*cad_prod_referencia pr WHERE pr\.LIG_COD_PRODUTO = f\.PRODUTO AND pr\.REFERENCIA LIKE :texto\)/);
	expect(total.repl.texto).toBe('%AZ-40%');
});

test('ferramentas: a busca por números continua achando pelo código, junto com os demais', async () => {
	const { total } = await listar(cadastros.controlador('ferramentas'), producao, { texto: '12', somente_total: '1' });
	expect(total.sql).toMatch(/REFERENCIA LIKE :texto\) OR f\.CODIGO = :codigo_busca OR f\.PRODUTO = :codigo_busca\)/);
});

test('os outros cadastros seguem com a busca de antes', async () => {
	const { res, total } = await listar(cadastros.controlador('motivos_perda'), producao, { texto: 'risco', somente_total: '1' });
	expect(res.status).not.toHaveBeenCalled();
	expect(total.sql).not.toContain('cad_prod_referencia');
});

test('produtos: cada palavra também pode estar nas referências do produto', async () => {
	const { total } = await listar(produtos, publico, { texto: 'broca AZ-40' });
	expect(total.sql.match(/pr\.LIG_COD_PRODUTO = p\.CODIGO AND pr\.REFERENCIA LIKE :t\d/g)).toHaveLength(2);
	expect(total.repl).toMatchObject({ t0: '%broca%', t1: '%AZ-40%' });
});

test('catálogo: parâmetros dos cadastros do PPCP no nível em que o desktop grava', () => {
	const { sistema, empresa } = ASSUNTOS.ppcp;
	expect(Object.keys(sistema.EXECUTA_PESQUISA_NOVA_CONSULTA.opcoes)).toEqual(['DIGITAR', 'ENTER']);
	expect(sistema.EXECUTA_PESQUISA_NOVA_CONSULTA.ajuda).toContain('Só no MaestriaTech desktop');
	expect(sistema.COD_PROD_PRODUCAO.ajuda).toContain('busca de ferramentas');
	expect(empresa.DECIMAL_PROD_UNIT.ajuda).toContain('custo por hora');
	expect(todos('sistema').EXECUTA_PESQUISA_NOVA_CONSULTA).toBeTruthy();
	expect(todos('empresa').DECIMAL_PROD_UNIT).toMatchObject({ tipo: 'numero', min: 0, max: 7 });
});
