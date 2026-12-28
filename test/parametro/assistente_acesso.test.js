/* O que o usuário deixa de ver nas consultas do assistente de IA (services/parametro/assistente_acesso.js). Só leitura; sem banco. */
const mockEmpresas = [{ codigo: 1, nome: 'Matriz' }, { codigo: 2, nome: 'Filial' }];
let mockSetores = [];
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => mockEmpresas) }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async (sql) => (sql.includes('setores_vendedor') ? mockSetores : [{ nome: 'Ana' }])) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn() }));
let mockCodigos = [];
jest.mock('../../utils/helper.util', () => ({ ehSupervisor: (v) => v === 'S', verificarPermissao: jest.fn(async (c) => mockCodigos.includes(c)) }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({ acessoRecebimentos: jest.fn() }));
jest.mock('../../controllers/financeiro/contas_pagar', () => ({ origemVisivel: jest.fn() }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({ modo: jest.fn(async () => 'FILIAL') }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ regra: jest.fn() }));
jest.mock('../../utils/aprovacao_pagar', () => ({ restricao: jest.fn() }));

const filiais = require('../../utils/filiais_usuario');
const receber = require('../../controllers/financeiro/contas_receber');
const pagar = require('../../controllers/financeiro/contas_pagar');
const parametros = require('../../controllers/vendas/pedido_venda_parametros');
const fornecedores = require('../../utils/fornecedor_colaborador');
const aprovacao = require('../../utils/aprovacao_pagar');
const { FERRAMENTAS } = require('../../mcp/ferramentas');
const { ROTAS } = require('../../mcp/rotas');
const { restricoes, meuAcesso, CONSULTAS, AREAS } = require('../../services/parametro/assistente_acesso');

const req = (d) => ({ userId: 7, supervisor: 'N', tipo: 'V', ...d });
const acesso = (d) => ({ permitido: true, todos: false, restritoAoProprio: false, vendedores: null, origem: 'todos', ocultarBaixados: false, ...d });
const permissoes = (l) => l.map((r) => r.permissao);

beforeEach(() => {
	mockCodigos = [];
	mockSetores = [];
	filiais.permitidas.mockReset().mockResolvedValue([1, 2]);
	receber.acessoRecebimentos.mockReset().mockResolvedValue(acesso());
	pagar.origemVisivel.mockReset().mockResolvedValue('todos');
	parametros.modo.mockReset().mockResolvedValue('FILIAL');
	fornecedores.regra.mockReset().mockResolvedValue(null);
	aprovacao.restricao.mockReset().mockResolvedValue(null);
});

test('supervisor e acesso restrito não têm restrição', async () => {
	filiais.permitidas.mockResolvedValue([]);
	for (const area of Object.keys(AREAS)) {
		expect(await restricoes(req({ supervisor: 'S' }), area)).toEqual([]);
		expect(await restricoes(req({ restrito: true }), area)).toEqual([]);
	}
});

test('toda área citada nas rotas existe e toda ferramenta aparece em meu_acesso', () => {
	expect(ROTAS.filter((r) => r.area && !AREAS[r.area])).toEqual([]);
	const nomes = CONSULTAS.map(([nome]) => nome);
	expect(FERRAMENTAS.map((f) => f.nome).filter((n) => !nomes.includes(n))).toEqual(['meu_acesso', 'meus_avisos', 'detalhar_registro']);
	expect(CONSULTAS.filter(([, rota]) => !ROTAS.some((r) => r.caminho === rota))).toEqual([]);
});

describe('empresas', () => {
	test('nenhuma liberada: nada aparece', async () => {
		filiais.permitidas.mockResolvedValue([]);
		expect(await restricoes(req(), 'empresas')).toEqual([expect.objectContaining({ dado: 'empresas', nada_aparece: true, como_liberar: expect.stringContaining('Liberação de filial') })]);
	});

	test('parte delas: diz quais entram; com a empresa escolhida ou todas liberadas, nada falta', async () => {
		filiais.permitidas.mockResolvedValue([1]);
		const [r] = await restricoes(req(), 'empresas');
		expect(r.motivo).toContain('1 - Matriz');
		expect(r).not.toHaveProperty('nada_aparece');
		expect(await restricoes(req(), 'empresas', { filial: '1' })).toEqual([]);
		filiais.permitidas.mockResolvedValue([1, 2]);
		expect(await restricoes(req(), 'empresas')).toEqual([]);
	});
});

describe('contas a receber', () => {
	const ver = (d, q) => { receber.acessoRecebimentos.mockResolvedValue(acesso(d)); return restricoes(req(), 'contasReceber', q); };

	test('só com a 102.01 (o caso do relatório de teste): avisa a origem, que esconde tudo, e os outros vendedores', async () => {
		const r = await ver({ origem: 'nenhum', restritoAoProprio: true, vendedores: [7] });
		expect(permissoes(r)).toEqual(['141.07 e 154.01', '102.14 e 102.39']);
		expect(r[0].nada_aparece).toBe(true);
		expect(r[0].como_liberar).toContain('141 - Provenientes de faturamento');
	});

	test.each([[{ origem: 'faturamento' }, ['154.01']], [{ origem: 'manuais' }, ['141.07']], [{ vendedores: [7, 8] }, ['102.39']], [{}, []], [{ todos: true }, []]])('%j', async (d, codigos) => {
		const r = await ver(d);
		expect(permissoes(r)).toEqual(codigos);
		expect(r.some((x) => x.nada_aparece)).toBe(false);
	});

	test('142.04 esconde os recebidos: não importa nos pendentes e esconde tudo nos recebidos', async () => {
		expect(await ver({ ocultarBaixados: true }, { situacao: 'pendentes' })).toEqual([]);
		expect((await ver({ ocultarBaixados: true }, { situacao: 'todos' }))[0]).toMatchObject({ permissao: '142.04', como_liberar: expect.stringContaining('desmarcar') });
		expect((await ver({ ocultarBaixados: true }, { situacao: 'recebidos' }))[0].nada_aparece).toBe(true);
	});

	test('detalhe do cliente: avisa sem esconder o cadastro', async () => {
		receber.acessoRecebimentos.mockResolvedValue(acesso({ origem: 'nenhum' }));
		const [r] = await restricoes(req(), 'detalheCliente');
		expect(r).toMatchObject({ permissao: '141.07 e 154.01', motivo: expect.stringContaining('zerados') });
		expect(r).not.toHaveProperty('nada_aparece');
	});
});

test('contas a pagar: origem, fornecedores da lista e aprovação', async () => {
	pagar.origemVisivel.mockResolvedValue('nenhum');
	fornecedores.regra.mockResolvedValue({ modo: 'L', lista: [3] });
	aprovacao.restricao.mockResolvedValue({ todas: true });
	const r = await restricoes(req(), 'contasPagar');
	expect(r.map((x) => [x.dado, x.permissao, !!x.nada_aparece])).toEqual([['origem dos títulos', '143.07 e 162.01', true], ['fornecedores', undefined, false], ['títulos não aprovados', '115.23', false]]);
	fornecedores.regra.mockResolvedValue({ modo: 'L', lista: [] });
	expect((await restricoes(req(), 'fornecedores'))[0].nada_aparece).toBe(true);
});

test('clientes: só o vendedor sem a 001.18 fica na própria carteira', async () => {
	expect(permissoes(await restricoes(req(), 'clientes'))).toEqual(['001.18']);
	expect(await restricoes(req(), 'clientes', { meus: '1' })).toEqual([]);
	expect(await restricoes(req({ tipo: 'C' }), 'clientes')).toEqual([]);
	mockCodigos = ['001.18'];
	expect(await restricoes(req(), 'clientes')).toEqual([]);
});

test('vendas: outros vendedores conforme a tela, origem do pedido e setor', async () => {
	mockCodigos = ['019.03'];
	parametros.modo.mockResolvedValue('SETOR');
	expect(permissoes(await restricoes(req(), 'vendas', { tela: 'pedidos' }))).toEqual(['019.09', '019.04', undefined]);
	parametros.modo.mockResolvedValue('FILIAL');
	expect(permissoes(await restricoes(req(), 'vendas', { tela: 'os' }))).toEqual(['017.13']);
});

test('produção sem a 400.12 e estoque pelos setores do usuário', async () => {
	expect(permissoes(await restricoes(req(), 'producao'))).toEqual(['400.12']);
	mockSetores = [{ setor: 4 }];
	expect(await restricoes(req(), 'produtos')).toEqual([expect.objectContaining({ dado: 'estoque' })]);
	filiais.permitidas.mockResolvedValue([]);
	expect((await restricoes(req(), 'produtos'))[0]).not.toHaveProperty('nada_aparece');
});

test('meu acesso: colaborador, só as empresas liberadas e a situação de cada consulta', async () => {
	filiais.permitidas.mockResolvedValue([2]);
	mockCodigos = ['102.01', '019.04'];
	const r = await meuAcesso(req());
	expect(r.colaborador).toEqual({ codigo: 7, nome: 'Ana', supervisor: false });
	expect(r.empresas).toEqual([{ codigo: 2, nome: 'Filial' }]);
	const c = (nome, tipo) => r.consultas.find((x) => x.consulta === nome && x.tipo === tipo);
	expect(c('contas_a_receber')).toMatchObject({ liberada: true, restricoes: [expect.objectContaining({ dado: 'empresas' })] });
	expect(c('contas_a_pagar')).toEqual({ consulta: 'contas_a_pagar', permissao: '115.01', liberada: false, como_liberar: expect.stringContaining('(115.01)') });
	expect(c('vendas', 'pedidos').liberada).toBe(true);
	expect(c('vendas', 'orcamentos').liberada).toBe(false);
});
