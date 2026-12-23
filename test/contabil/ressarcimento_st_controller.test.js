process.env.MULTI_EMPRESA = 'N'; // os catálogos montam o nome dos bancos


jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../services/contabil/ressarcimento_st', () => {
	class ErroRessarcimento extends Error { constructor(tipo, m) { super(m); this.tipo = tipo; } }
	return { ErroRessarcimento, apurar: jest.fn(), informar: jest.fn(), fechar: jest.fn(), reabrir: jest.fn(), avisosDaApuracao: jest.fn() };
});
jest.mock('../../services/contabil/ressarcimento_st/consulta', () => ({ listar: jest.fn(), ler: jest.fn(), avisos: jest.fn(), itens: jest.fn(), compras: jest.fn(), opcoes: jest.fn() }));

const helper = require('../../utils/helper.util');
const servico = require('../../services/contabil/ressarcimento_st');
const consulta = require('../../services/contabil/ressarcimento_st/consulta');
const controller = require('../../controllers/contabil/ressarcimento_st');
const filtros = require('../../controllers/contabil/ressarcimento_st_filtros');

const chamar = async (acao, req = {}) => {
	const res = { codigo: 200, status(c) { this.codigo = c; return this; }, json(c) { this.corpo = c; return this; } };
	await controller[acao]({ userId: 7, params: {}, query: {}, body: {}, ...req }, res);
	return res;
};
beforeEach(() => { jest.clearAllMocks(); helper.verificarPermissao.mockResolvedValue(true); });

test.each([
	['index', '1066.01'], ['filtros', '1066.01'], ['opcoes', '1066.01'], ['read', '1066.01'], ['avisos', '1066.01'], ['itens', '1066.01'], ['compras', '1066.01'],
	['apurar', '1066.02'], ['informar', '1066.02'], ['fechar', '1066.03'], ['reabrir', '1066.03'],
])('%s exige %s', async (acao, codigo) => {
	helper.verificarPermissao.mockResolvedValue(false);
	const res = await chamar(acao);
	expect(helper.verificarPermissao).toHaveBeenCalledWith(codigo, 7);
	expect(res.codigo).toBe(403);
	expect(res.corpo.permissao).toBe(codigo);
	expect(res.corpo.message).toContain('1066 - Ressarcimento de ST');
	[...Object.values(consulta), servico.apurar, servico.informar, servico.fechar, servico.reabrir].forEach((f) => expect(f).not.toHaveBeenCalled());
});

test.each([['invalido', 422], ['nao_encontrado', 404], ['em_uso', 409]])('erro %s responde %i com a mensagem', async (tipo, status) => {
	servico.fechar.mockRejectedValue(new servico.ErroRessarcimento(tipo, 'motivo'));
	expect(await chamar('fechar')).toMatchObject({ codigo: status, corpo: { message: 'motivo' } });
});

test('erro inesperado responde 500 sem o detalhe', async () => {
	const log = jest.spyOn(console, 'error').mockImplementation(() => {});
	consulta.listar.mockRejectedValue(new Error('SELECT secreto'));
	const res = await chamar('index');
	expect(res.codigo).toBe(500);
	expect(JSON.stringify(res.corpo)).not.toContain('secreto');
	log.mockRestore();
});

test('apurar resume o resultado', async () => {
	servico.apurar.mockResolvedValue({ id: 3, ano: 2026, mes: 4, itens: [{}, {}], ITENS: 1, PENDENTES: 1, VALOR_TOTAL: 10.5, avisos: ['a'] });
	const { corpo } = await chamar('apurar', { body: { filial: 1 } });
	expect(corpo).toMatchObject({ codigo: 3, itens: 1, pendentes: 1, valor_total: 10.5, avisos: ['a'] });
	expect(corpo.message).toMatch(/^04\/2026 apurado: R\$\s10,50 a recuperar em 1 item\(ns\) e 1 com pendência\.$/);
	servico.apurar.mockResolvedValue({ id: 3, ano: 2026, mes: 4, itens: [], ITENS: 0, PENDENTES: 0, VALOR_TOTAL: 0, avisos: [] });
	expect((await chamar('apurar')).corpo.message).toBe('04/2026 apurado: Nenhuma saída com direito a ressarcimento.');
});

test('catálogos: toda coluna padrão tem rótulo e todo campo tem SQL', () => {
	const colunas = Object.values(filtros.colunas());
	expect(colunas.some((c) => c.padrao)).toBe(true);
	colunas.forEach((c) => expect(c.rotulo).toBeTruthy());
	Object.values(filtros.campos()).forEach((c) => { expect(c.rotulo).toBeTruthy(); expect(c.sql || c.expressao).toBeTruthy(); });
});
