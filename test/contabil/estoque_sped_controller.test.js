process.env.MULTI_EMPRESA = 'N'; // os catálogos montam o nome dos bancos

jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../services/contabil/estoque_sped', () => {
	class ErroEstoqueSped extends Error { constructor(tipo, m) { super(m); this.tipo = tipo; } }
	return { ErroEstoqueSped, apurar: jest.fn(), incluir: jest.fn(), fechar: jest.fn(), reabrir: jest.fn() };
});
jest.mock('../../services/contabil/estoque_sped/consulta', () => ({ listar: jest.fn(), ler: jest.fn(), saldos: jest.fn(), correcoes: jest.fn(), producao: jest.fn(), reclassificacoes: jest.fn(), opcoes: jest.fn() }));
jest.mock('../../services/contabil/estoque_sped/reclassificacao', () => ({ incluir: jest.fn(), excluir: jest.fn() }));

const helper = require('../../utils/helper.util');
const servico = require('../../services/contabil/estoque_sped');
const reclassificacao = require('../../services/contabil/estoque_sped/reclassificacao');
const consulta = require('../../services/contabil/estoque_sped/consulta');
const controller = require('../../controllers/contabil/estoque_sped');
const filtros = require('../../controllers/contabil/estoque_sped_filtros');
const { compilar } = require('../../utils/filtro_avancado');

const chamar = async (acao, req = {}) => {
	const res = { codigo: 200, status(c) { this.codigo = c; return this; }, json(c) { this.corpo = c; return this; } };
	await controller[acao]({ userId: 7, params: {}, query: {}, body: {}, ...req }, res);
	return res;
};
beforeEach(() => { jest.clearAllMocks(); helper.verificarPermissao.mockResolvedValue(true); });

test.each([
	['index', '1067.01'], ['filtros', '1067.01'], ['opcoes', '1067.01'], ['read', '1067.01'], ['saldos', '1067.01'], ['correcoes', '1067.01'], ['producao', '1067.01'], ['reclassificacoes', '1067.01'],
	['reclassificar', '1067.02'], ['excluirReclassificacao', '1067.02'],
	['apurar', '1067.02'], ['incluir', '1067.02'], ['fechar', '1067.03'], ['reabrir', '1067.03'],
])('%s exige %s', async (acao, codigo) => {
	helper.verificarPermissao.mockResolvedValue(false);
	const res = await chamar(acao);
	expect(helper.verificarPermissao).toHaveBeenCalledWith(codigo, 7);
	expect(res).toMatchObject({ codigo: 403, corpo: { permissao: codigo } });
	expect(res.corpo.message).toContain('1067 - Estoque do bloco K');
	[...Object.values(consulta), ...Object.values(reclassificacao), servico.apurar, servico.incluir, servico.fechar, servico.reabrir].forEach((f) => expect(f).not.toHaveBeenCalled());
});

test.each([['invalido', 422], ['nao_encontrado', 404], ['em_uso', 409]])('erro %s responde %i com a mensagem', async (tipo, status) => {
	servico.fechar.mockRejectedValue(new servico.ErroEstoqueSped(tipo, 'motivo'));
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

test.each([
	[{ ITENS: 1151, NEGATIVOS: 2 }, '11/2026 apurado: 1.151 saldos para o arquivo e 2 negativos, que não vão no arquivo.'],
	[{ ITENS: 1, NEGATIVOS: 0 }, '11/2026 apurado: 1 saldo para o arquivo.'],
	[{ ITENS: 5, NEGATIVOS: 0, PRODUCOES: 3 }, '11/2026 apurado: 5 saldos para o arquivo e 3 ordens de produção.'],
	[{ ITENS: 0, NEGATIVOS: 0 }, '11/2026 apurado: nenhum produto do bloco K com estoque.'],
])('apurar resume %j', async (x, message) => {
	servico.apurar.mockResolvedValue({ id: 3, ano: 2026, mes: 11, CORRECOES: 0, avisos: [], ...x });
	expect((await chamar('apurar')).corpo).toMatchObject({ codigo: 3, message });
});

test('atalhos do filtro avançado compilam e as colunas têm origem', () => {
	filtros.ATALHOS.forEach((a) => expect(compilar(JSON.stringify(a.definicao), filtros.campos(), { permitido: () => true }).sql).toBeTruthy());
	Object.values(filtros.colunas()).forEach((c) => expect(c.dado || c.sql).toBeTruthy());
});
