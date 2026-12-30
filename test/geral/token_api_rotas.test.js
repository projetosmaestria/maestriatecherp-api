/*
 * Tokens de integração: rotas e permissões (utils/token_api_rotas.js e token_api_rotas_telas.js) e a conferência em
 * middlewares/verificarjwt.js: sem a permissão responde 403 e a rota não é chamada (nada é gravado). Sem banco.
 * Rodar: npx jest test/geral/token_api_rotas
 */
const mockReg = { ID: 5, TIPO: 'INTEGRACAO', DESCRICAO: 'Oficina', COLABORADOR_ID: 7, V_NOME: 'INTEGRACAO', V_SUPERVISOR: 'N' };
jest.mock('../../databases/sq_publico', () => ({ define: jest.fn(() => new Proxy({}, { get: () => jest.fn() })), query: jest.fn(async () => []) }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/permissoes', () => ({ findAll: jest.fn(), findOne: jest.fn() }));
jest.mock('../../models/vendas/permissoes_item', () => ({}));
jest.mock('../../services/geral/api_sax', () => ({ token: jest.fn() }));
jest.mock('../../services/geral/token_integracao', () => ({
	disponivel: jest.fn(async () => true), porId: jest.fn(async () => mockReg), porTexto: jest.fn(async () => null),
	conferir: jest.fn(), limitar: jest.fn(), registrarUso: jest.fn(), ErroToken: class extends Error {},
}));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, prefixo: () => 'teste', banco: (s) => `teste_${s}`,
	porEmpresa: (criar) => { const v = criar(); return () => v; },
}));

const jwt = require('jsonwebtoken');
const helper = require('../../utils/helper.util');
const verificarjwt = require('../../middlewares/verificarjwt');
const { permissaoDaRota, listar } = require('../../utils/token_api_rotas');

function chamar(metodo, url) {
	const req = { method: metodo, originalUrl: url, headers: { 'x-access-token': jwt.sign({ tipo: 'integracao', token_id: 5, codigo: 7 }, 'segredo') }, ip: '1', emit: jest.fn() };
	const res = { statusCode: 200, headersSent: false, set: jest.fn() };
	return new Promise((fim) => {
		res.status = (s) => { res.statusCode = s; return res; };
		res.json = (corpo) => fim({ status: res.statusCode, corpo, passou: false });
		verificarjwt(req, res, () => fim({ status: 200, req, passou: true }));
	});
}

beforeEach(() => {
	process.env.SECRET = 'segredo';
	helper.verificarPermissao.mockReset();
	jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const LIBERADAS = [
	['GET', '/veiculos', '006.01'], ['GET', '/veiculos/12', '006.01'], ['GET', '/veiculos/12/ordens_servico', '006.01'],
	['GET', '/agenda?inicio=2026-12-30&fim=2027-01-02', '578.01'], ['GET', '/agenda/9', '578.01'], ['GET', '/agenda/opcoes', '578.01'],
	['POST', '/agenda', '578.02'],
	['POST', '/pedidos_venda/', '017.05'],
	['POST', '/veiculos/12/ordens_servico', '006.03'],
	['GET', '/servico/busca?texto=revisao', '013.01'],
	['POST', '/veiculos', '006.02'], ['PUT', '/tipo_os', '058.03'], ['POST', '/sysnf/nfe/10/emitir', '033.20'],
];

describe('veículos, agenda e ordens de serviço com token de integração', () => {
	test.each(LIBERADAS)('%s %s sem a permissão %s: 403 com o código e a rota não é chamada', async (metodo, url, codigo) => {
		helper.verificarPermissao.mockResolvedValue(false);
		const r = await chamar(metodo, url);
		expect(r).toMatchObject({ status: 403, passou: false, corpo: { codigo: 'sem_permissao', permissao: codigo } });
		expect(r.corpo.message).toContain(codigo);
		expect(helper.verificarPermissao).toHaveBeenCalledWith(codigo, 7);
	});

	test.each(LIBERADAS)('%s %s com a permissão %s: segue como o usuário de integração', async (metodo, url, codigo) => {
		helper.verificarPermissao.mockImplementation(async (c) => c === codigo);
		const r = await chamar(metodo, url);
		expect(r.passou).toBe(true);
		expect(r.req).toMatchObject({ userId: 7, supervisor: 'N', restrito: false, integracao: { id: 5 } });
	});

	test.each([
		['PUT', '/veiculos/12', ['006.02', '006.03']], ['PUT', '/agenda/9', ['578.02', '578.03']], ['PUT', '/pedidos_venda/10', ['017.05']],
	])('%s %s: basta uma das permissões da tela para chegar ao controller, que confere a exata', async (metodo, url, codigos) => {
		helper.verificarPermissao.mockResolvedValue(false);
		const negada = await chamar(metodo, url);
		expect(negada).toMatchObject({ status: 403, passou: false, corpo: { codigo: 'sem_permissao' } });
		for (const codigo of codigos) {
			expect(negada.corpo.message).toContain(codigo);
			helper.verificarPermissao.mockImplementation(async (c) => c === codigo);
			expect((await chamar(metodo, url)).passou).toBe(true);
		}
	});

	test.each([
		['DELETE', '/pedidos_venda/10'], ['DELETE', '/agenda/9'], ['DELETE', '/veiculos/12'],
		['POST', '/parametros_api'], ['GET', '/parametros_api'], ['POST', '/auth/alt_senha'], ['GET', '/atualizar_banco'], ['POST', '/assistentes'],
		['GET', '/agenda_publico/abrir'], ['POST', '/implantacao'], ['GET', '/rota_que_nao_existe'], ['GET', '/veiculos/../parametros_api'], ['GET', '/veiculos/%2e%2e/parametros_api'],
	])('%s %s fica fora, mesmo com todas as permissões', async (metodo, url) => {
		helper.verificarPermissao.mockResolvedValue(true);
		expect(await chamar(metodo, url)).toMatchObject({ status: 403, passou: false, corpo: { codigo: 'rota_nao_liberada' } });
	});
});

describe('lista de rotas', () => {
	test('as de antes continuam valendo por prefixo', () => {
		expect(permissaoDaRota('GET', '/produto/10?x=1')).toMatchObject({ permitido: true, codigo: '009.01' });
		expect(permissaoDaRota('GET', '/pedidos_venda/10/resumo').codigos).toContain('019.03');
		expect(permissaoDaRota('GET', '/cliente_contato')).toMatchObject({ recurso: 'Contatos de clientes' });
		expect(permissaoDaRota('GET', '/auth/acesso')).toMatchObject({ permitido: true, codigo: null });
		expect(permissaoDaRota('GET', '/agenda_publico/abrir').permitido).toBe(false);
	});
	test('a tela recebe uma linha por caminho, sem os marcadores internos', () => {
		const linhas = listar();
		expect(new Set(linhas.map((l) => l.prefixo)).size).toBe(linhas.length);
		expect(linhas.some((l) => /\$|:numero/.test(l.prefixo))).toBe(false);
		expect(linhas.find((l) => l.prefixo === '/veiculos').metodos).toMatchObject({ GET: '006.01', POST: '006.02' });
		expect(linhas.find((l) => l.prefixo === '/tipo_os').metodos).toEqual({ GET: 'livre', POST: '058.02', PUT: '058.03' });
	});
});
