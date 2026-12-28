/*
 * Etiquetas de ordem de serviço, recebimento, entrada, apontamento e ordem de produção: catálogo, valores, visibilidade
 * aplicada na consulta e permissão por origem. Sem banco. Rodar: npx jest test/etiquetas/operacionais
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x' }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, c) => ` AND ${c} IN (1)`), permitidas: jest.fn(async () => [1]), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/visibilidade_producao', () => ({ condicao: jest.fn(async (req, a, o) => ` AND ${a}.FILIAL IN (1)${o && o.proprias ? ` AND ${a}.PRODUCAO_USUARIO_ID = 7` : ''}`) }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({ visibilidade: jest.fn(async (req, a) => ` AND (${a}.FILIAL = 0 OR ${a}.FILIAL IN (1))`) }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({ acessoRecebimentos: jest.fn(async () => ({})), condicaoAcesso: jest.fn((a, r) => ` AND ${r}.VENDEDOR IN (7)`) }));

const principal = require('../../databases/sq_principal');
const variaveis = require('../../services/etiquetas/variaveis');
const { MODELOS } = require('../../services/etiquetas/modelos_sistema');
const layout = require('../../services/etiquetas/layout');
const op = require('../../services/etiquetas/dados_operacionais');

const ORIGENS = ['ORDEM_SERVICO', 'RECEBIMENTO', 'ENTRADA', 'APONTAMENTO', 'ORDEM_PRODUCAO'];
const req = { userId: 7 };
beforeEach(() => principal.query.mockReset().mockResolvedValue([]));

describe('catálogo', () => {
	test('as 5 origens existem, têm leitura e um modelo pronto padrão com variáveis do catálogo', () => {
		for (const o of ORIGENS) {
			expect([o, !!variaveis.ORIGENS[o], typeof op.CARREGAR[o]]).toEqual([o, true, 'function']);
			const m = MODELOS.filter((x) => x.origem === o);
			expect([o, m.length, m[0].padrao]).toEqual([o, 1, true]);
			for (const e of m[0].layout.elementos) for (const c of layout.chavesDoElemento(e)) expect([o, c, !!variaveis.variavel(o, c)]).toEqual([o, c, true]);
		}
	});
	test('código do desktop não se repete na origem', () => {
		for (const o of ORIGENS) {
			const codigos = variaveis.CATALOGO[o].map((x) => x.desktop).filter(Boolean);
			expect([o, codigos.filter((c, i) => codigos.indexOf(c) !== i)]).toEqual([o, []]);
		}
		expect(variaveis.variavel('ORDEM_SERVICO', 'empresa.razao_social').desktop).toBe('F5');
		expect(variaveis.variavel('RECEBIMENTO', 'empresa.razao_social').desktop).toBe('E0');
	});
});

describe('valores', () => {
	const semOrdem = { unidade: new Map(), produzido: new Map() };
	test('toda variável de documento sai no resultado da leitura', () => {
		const chaves = { ORDEM_SERVICO: op.valoresOs({ CODIGO: 1 }), RECEBIMENTO: op.valoresTitulo({ CODIGO: 1 }), ORDEM_PRODUCAO: op.valoresOrdem({ O_CODIGO: 1 }, semOrdem) };
		for (const [o, valores] of Object.entries(chaves)) {
			const faltam = variaveis.CATALOGO[o].filter((x) => x.nivel === 'documento' && !(x.chave in valores)).map((x) => x.chave);
			expect([o, faltam]).toEqual([o, []]);
		}
	});
	test('OS: equipamento do cliente ou, na locação, o produto da empresa; máquina e marca nos campos certos', () => {
		const r = { CODIGO: 9, COD_PROD_OS: 31, PC_DESCRICAO: 'Furadeira', PC_SERIE: 'S1', PC_PATRIMONIO: 'P1', MAQUINA_ID: 7, MAQUINA: 'Bancada', MARCA_ID: 3, MARCA: 'Exemplo', EXT_INT_OS: 'E' };
		expect(op.valoresOs(r)).toMatchObject({ 'equipamento.codigo': '31', 'equipamento.descricao': 'Furadeira', 'equipamento.serie': 'S1', 'equipamento.lote': '', 'equipamento.maquina': 'Bancada', 'equipamento.marca': 'Exemplo', 'os.local': 'EXTERNA' });
		expect(op.valoresOs({ ...r, COD_PROD_OS_LOCACAO: 50, LOC_DESCRICAO: 'Andaime', LOC_SERIE: 'S2', LOC_LOTE: 'L2', PATR_PROD_OS: 'P2' }))
			.toMatchObject({ 'equipamento.codigo': '50', 'equipamento.descricao': 'Andaime', 'equipamento.serie': 'S2', 'equipamento.patrimonio': 'P2', 'equipamento.lote': 'L2' });
	});
	test('descrição do produto em partes sem cortar palavra', () => {
		expect(op.dividirDescricao('Quadro de comando trifásico montado com disjuntores')).toEqual(['Quadro de comando trifásico', 'montado com disjuntores', '']);
		expect(op.dividirDescricao('A'.repeat(35))).toEqual(['A'.repeat(30), 'AAAAA', '']);
		expect(op.dividirDescricao('')).toEqual(['', '', '']);
	});
});

describe('visibilidade na consulta', () => {
	const sqlDe = async (origem) => { await op.CARREGAR[origem](req, [5]); return principal.query.mock.calls[0][0]; };
	test('OS: só TIPO 3 e a regra de Vendas', async () => {
		const sql = await sqlDe('ORDEM_SERVICO');
		expect(sql).toContain('CO.TIPO = 3 AND (CO.FILIAL = 0 OR CO.FILIAL IN (1))');
	});
	test('recebimento: empresas e a regra do contas a receber', async () => {
		const sql = await sqlDe('RECEBIMENTO');
		expect(sql).toContain('AND R.FILIAL IN (1) AND R.VENDEDOR IN (7)');
	});
	test.each(['ENTRADA', 'APONTAMENTO', 'ORDEM_PRODUCAO'])('%s: empresas e ordens próprias sem a 400.12', async (o) => {
		expect(await sqlDe(o)).toContain('AND O.FILIAL IN (1) AND O.PRODUCAO_USUARIO_ID = 7');
	});
	test('sem ids não consulta', async () => {
		for (const o of ORIGENS) expect(await op.CARREGAR[o](req, [])).toEqual([]);
		expect(principal.query).not.toHaveBeenCalled();
	});
});
