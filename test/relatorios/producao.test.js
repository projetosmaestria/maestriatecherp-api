process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'demo';

const mockPermissao = jest.fn();
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: (...a) => mockPermissao(...a) }));
const mockFiliais = jest.fn();
jest.mock('../../utils/filiais_usuario', () => ({
	...jest.requireActual('../../utils/filiais_usuario'), permitidas: () => mockFiliais(), condicao: async (req, coluna) => ` AND ${coluna} IN (${(await mockFiliais()).join(',') || 0})`,
}));
jest.mock('../../services/ppcp/caracteristicas_producao', () => ({ temTexto: async () => true, textoNaBase: () => true }));

const fontes = require('../../services/relatorios/fontes');
const { comBanco } = require('../../services/relatorios/fontes/producao');
const { validar } = require('../../services/relatorios/definicao');
const { montar } = require('../../services/relatorios/consulta');
const { compilar, catalogoPublico, OPERADORES } = require('../../utils/filtro_avancado');

const CHAVES = ['ordens_producao', 'producao_etapas', 'producao_apontamentos'];
const CONSULTA = { ordens_producao: '424.01', producao_etapas: '400.01', producao_apontamentos: '400.01' };
const req = { userId: 4 };
// Tabela citada sem o banco: o gerador roda no banco principal e não a encontraria
const SEM_BANCO = /\b(FROM|JOIN)\s+[A-Za-z_]\w*\b(?!\s*[.(])/;

beforeEach(() => {
	mockPermissao.mockReset().mockResolvedValue(true);
	mockFiliais.mockReset().mockResolvedValue([1]);
});

test('comBanco só mexe nas tabelas sem banco', () => {
	expect(comBanco('SELECT 1 FROM apontamento a JOIN x_principal.cad_orca o')).toMatch(/FROM `?\w+_producao`?\.apontamento a JOIN x_principal\.cad_orca o/);
	const semTabela = "TRIM(TRAILING ',' FROM FORMAT(cp.VALOR, 2)) TRIM(LEADING '0' FROM cp.VALOR)";
	expect(comBanco(semTabela)).toBe(semTabela);
});

describe.each(CHAVES)('%s', (chave) => {
	const fonte = fontes.obter(chave);
	test('sem a permissão da tela é negado', async () => {
		mockPermissao.mockImplementation(async (codigo) => codigo !== CONSULTA[chave]);
		const r = await fonte.acesso(req);
		expect(r).toMatchObject({ permissao: CONSULTA[chave] });
		expect(r.negado).toContain(CONSULTA[chave]);
		expect(r.onde).toBeUndefined();
	});
	test('empresas liberadas e, sem a 400.12, só as próprias ordens, com aviso', async () => {
		expect(await fonte.acesso(req)).toEqual({ onde: ['p.FILIAL IN (1)'], aviso: null });
		mockPermissao.mockImplementation(async (codigo) => codigo !== '400.12');
		const r = await fonte.acesso(req);
		expect(r.onde).toEqual(['p.FILIAL IN (1) AND p.PRODUCAO_USUARIO_ID = 4']);
		expect(r.aviso).toContain('400.12');
	});
	test('todas as tabelas levam o banco: campos, junções e filtros', () => {
		const campos = fonte.campos();
		const precisa = new Set(Object.values(campos).map((x) => x.precisa).filter(Boolean));
		expect(fonte.de(precisa)).not.toMatch(SEM_BANCO);
		for (const [k, x] of Object.entries(campos)) expect([k, SEM_BANCO.test(`${x.sql} ${x.chave || ''} ${JSON.stringify(x.razao || '')}`)]).toEqual([k, false]);
		const valores = { texto: 'a', numero: 1, data: '2026-01-01', lista: ['1'] };
		for (const [k, x] of Object.entries(fonte.filtros())) {
			for (const operador of Object.keys(OPERADORES[x.tipo])) {
				const valor = operador === 'entre' ? [valores[x.tipo], valores[x.tipo]] : /dias/.test(operador) ? 30 : valores[x.tipo];
				const { sql } = compilar({ op: 'E', itens: [{ campo: k, operador, valor }] }, fonte.filtros());
				expect([k, operador, SEM_BANCO.test(sql)]).toEqual([k, operador, false]);
			}
		}
	});
	test('o último dia do período entra inteiro', () => {
		for (const d of Object.values(fonte.datas)) expect(d.sql).toMatch(/^DATE\(|d\.DATA_FIM/);
	});
});

describe('ordens de produção', () => {
	const fonte = fontes.obter('ordens_producao');
	const sql = (d) => montar(validar({ periodo: { data: 'inicio', tipo: 'mes_atual' }, ...d }, fonte, { hoje: '2026-12-24' }), fonte);
	test('as somas por ordem só entram quando um campo pede', () => {
		expect(fonte.de()).not.toMatch(/apontamento|ajuste_empenho/);
		expect(sql({ colunas: ['ordem'] }).linhas(10)).not.toContain('ajuste_empenho');
		const q = sql({ colunas: ['ordem', 'custo_unitario'] }).linhas(10);
		expect(q).toContain(') emp ON');
		expect(q).toContain(') ult ON');
		const usa = { ultima: /\bult\./, perdas: /\bper\./, custo: /\bemp\./ };
		for (const [k, x] of Object.entries(fonte.campos())) {
			const pede = [].concat(x.precisa || []);
			for (const [juncao, regra] of Object.entries(usa)) expect([k, juncao, regra.test(x.sql)]).toEqual([k, juncao, pede.includes(juncao)]);
		}
	});
	test('custo pede a 009.11 nas colunas e no filtro', () => {
		const deCusto = Object.entries(fonte.campos()).filter(([, x]) => /emp\./.test(x.sql));
		expect(deCusto.map(([k]) => k)).toEqual(['custo', 'custo_unitario', 'componentes_sem_custo']);
		expect(deCusto.every(([, x]) => x.permissao === '009.11')).toBe(true);
		expect(catalogoPublico(fonte.filtros(), (k, x) => !x.permissao).map((x) => x.campo)).not.toContain('componente_sem_custo');
	});
	test('dias não somam e o filtro com parâmetro fica de fora', () => {
		expect(() => sql({ grupos: [{ campo: 'produto' }], totais: [{ campo: 'dias_atraso', funcao: 'soma' }] })).toThrow(/não pode ser somado/);
		expect(Object.values(fonte.filtros()).some((x) => x.parametro)).toBe(false);
	});
});

test('os projetos são resolvidos uma vez só, e apenas quando um campo pede', () => {
	for (const chave of CHAVES) {
		const fonte = fontes.obter(chave);
		expect(fonte.campos().projetos).toMatchObject({ precisa: 'projetos' });
		expect(fonte.campos().projetos.sql).toContain('prj.TEXTO');
		expect(fonte.de()).not.toContain('prj');
		expect(fonte.de(new Set(['projetos'])).match(/\) prj ON prj\.PRODUCAO = p\.CODIGO/g)).toHaveLength(1);
	}
});

test('apontamentos: a etapa de código repetido não duplica o lançamento, e o lançamento vazio fica de fora', () => {
	const fonte = fontes.obter('producao_apontamentos');
	expect(fonte.de()).toMatch(/MIN\(Id\) Id[\s\S]*GROUP BY COD_BARRAS/);
	expect(fonte.condicoes()[0]).toContain('d.PRODUZIDO <> 0 OR d.PERDIDO <> 0');
	expect(fonte.filtros()).not.toHaveProperty('com_apontamento');
});
