process.env.MULTI_EMPRESA = 'N'; // os catálogos montam o nome dos bancos

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => (typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`), permitidas: jest.fn(async () => [1]) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (nome) => `demo_${nome}`, prefixo: () => 'demo' }));
jest.mock('../../controllers/contabil/competencia_filtros', () => ({ ...jest.requireActual('../../controllers/contabil/competencia_filtros'), empresas: jest.fn(async () => [{ valor: 1, texto: '1 - Matriz' }]) }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar } = require('../../utils/filtro_avancado');
const service = require('../../services/contabil/faturamento_detalhado');
const filtros = require('../../controllers/contabil/faturamento_detalhado_filtros');
const controller = require('../../controllers/contabil/faturamento_detalhado');

const req = { userId: 7 };
const MES = { data_inicial: '2026-12-01', data_final: '2026-12-31' };
const NOTA = {
	codigo: 10, empresa: 1, empresa_nome: 'Matriz', numero: '501', serie: 'NF', data: '2026-12-05', operacao: 'S', tipo: 'V', cfop: '5.102', cli_for: 'C', nome: 'Cliente Exemplo', cancelada: 'N',
	v_total: '110.00', v_ibs: null, v_cbs: null, n_icms: '18.00', i_icms: '18.00', n_ipi: '10.00', i_ipi: '0.00', n_pis: '1.65', i_pis: '1.35', n_base_icms: '100', i_base_icms: '90',
};
let consultas;
let tabelasIbsCbs = '2';
function banco(...respostas) {
	consultas = [];
	principal.query.mockImplementation(async (sql, { replacements } = {}) => {
		const t = sql.replace(/\s+/g, ' ').trim();
		if (/information_schema\.TABLES/.test(t)) return [{ n: tabelasIbsCbs }]; // tabelas de IBS e CBS, conferidas à parte
		consultas.push({ sql: t, replacements });
		const achada = respostas.find(([regra]) => regra.test(t));
		return achada ? achada[1] : [];
	});
}
const falhar = (p) => p.then(() => { throw new Error('era para falhar'); }, (e) => e);
const avancado = (campo, operador, valor) => JSON.stringify({ op: 'E', itens: [{ campo, operador, valor }] });
const daLista = () => consultas.find((c) => /^SELECT n\.CODIGO/.test(c.sql));
beforeEach(() => banco([/^SELECT COUNT/, [{ total: '3' }]], [/^SELECT n\.CODIGO/, [NOTA]], [/GROUP BY 1$/, [
	{ operacao: 'E', notas: '2', canceladas: '0', divergentes: '1', total: '50.10', icms: '6.00', ibs: null },
	{ operacao: 'S', notas: '3', canceladas: '1', divergentes: '0', total: '110.20', icms: '18.00', ibs: null }]]));

describe('impostos: itens, nota e diferença', () => {
	test('vale o dos itens; sem valor neles, o da nota; e só avisa quando os dois existem e são diferentes', async () => {
		const [n] = (await service.listar(req, MES)).data;
		expect(n).toMatchObject({ icms: 18, ipi: 10, pis: 1.35, base_icms: 90, diverge: 'S' });
		expect(n.divergencias).toEqual([{ chave: 'pis', rotulo: 'PIS/PASEP', nota: 1.65, itens: 1.35 }]);
	});
	test('diferença de até 5 centavos é arredondamento; imposto só nos itens é diferença', () => {
		const de = (l) => service.impostosDa(l).filter((i) => i.diverge).map((i) => i.chave);
		expect(de({ n_icms: 10, i_icms: 10.05 })).toEqual([]);
		expect(de({ n_icms: 10, i_icms: 10.06 })).toEqual(['icms']);
		expect(de({ n_icms: 0, i_icms: 3 })).toEqual(['icms']);
	});
	test('IBS e CBS: sem valor antes de 2027, e zero é diferente de sem valor', async () => {
		expect((await service.listar(req, MES)).data[0]).toMatchObject({ ibs: null, cbs: null });
		banco([/^SELECT n\.CODIGO/, [{ ...NOTA, v_ibs: '0', v_cbs: '9.30' }]]);
		expect((await service.listar(req, MES)).data[0]).toMatchObject({ ibs: 0, cbs: 9.3 });
		expect(filtros.VALOR.cbs).toContain("n.DATA_EMISSAO >= '2027-01-01'");
	});
	test('base sem as tabelas de IBS e CBS (desktop sem a atualização da reforma): consulta sem elas, em vez de dar erro', async () => {
		const prefixo = process.env.DB_PREFIX;
		try {
			process.env.DB_PREFIX = 'base_sem_reforma'; // outra empresa: a conferência das tabelas é guardada por empresa
			tabelasIbsCbs = '0';
			const [n] = (await service.listar(req, MES)).data;
			expect(consultas.some((c) => c.sql.includes('ibscbs'))).toBe(false);
			expect(daLista().sql).toContain('LEFT JOIN (SELECT 0 nota, 0 IBS, 0 CBS FROM DUAL WHERE 1 = 0) ib ON ib.nota = n.CODIGO');
			expect(n).toMatchObject({ ibs: null, cbs: null });
			tabelasIbsCbs = '2'; // a base foi atualizada com a API no ar
			banco([/^SELECT n\.CODIGO/, [NOTA]]);
			await service.listar(req, MES);
			expect(daLista().sql).toContain('JOIN mvto_produtos_ibscbs i');
		} finally {
			if (prefixo === undefined) delete process.env.DB_PREFIX; else process.env.DB_PREFIX = prefixo;
			tabelasIbsCbs = '2';
		}
	});
});

describe('listagem', () => {
	test('totais de entradas, saídas e geral; o SQL não soma as canceladas', async () => {
		const r = await service.listar(req, MES);
		expect(r.total).toBe(5);
		expect(r.totais.entradas).toMatchObject({ notas: 2, total: 50.1 });
		expect(r.totais.geral).toMatchObject({ notas: 5, canceladas: 1, divergentes: 1, total: 160.3, icms: 24, ibs: 0 });
		expect(consultas[0].sql).toContain("SUM(IF(n.CANCELADA <> 'S', n.TOTAL_NF, 0)) `total`");
	});
	test('parte da nota, sem exigir item de produto nem tirar conhecimento de transporte; só empresas liberadas', async () => {
		await service.listar(req, MES);
		expect(daLista().sql).toMatch(/FROM cad_nf n LEFT JOIN series/);
		expect(daLista().sql).not.toMatch(/T\.TIPO <> 'H'/i);
		consultas.forEach((c) => expect(c.sql).toContain('n.FILIAL IN (1)'));
		expect(daLista().sql).toMatch(/ORDER BY n.DATA_SAIDA_ENTRADA, n.NUMERO_NF, n.CODIGO LIMIT 100 OFFSET 0$/);
	});
	test.each([
		[{}, 'Informe a data inicial'], [{ data_inicial: '2026-02-30', data_final: '2026-03-01' }, 'Informe a data inicial'],
		[{ data_inicial: '2026-12-31', data_final: '2026-12-01' }, 'posterior'], [{ data_inicial: '2026-01-01', data_final: '2027-01-02' }, '366 dias'],
	])('período %j é recusado', async (q, mensagem) => {
		const e = await falhar(service.listar(req, q));
		expect(e).toMatchObject({ tipo: 'invalido' });
		expect(e.message).toContain(mensagem);
		expect(consultas).toHaveLength(0);
	});
	test('os filtros vão como valores, nunca no texto do SQL; valor desconhecido é ignorado', async () => {
		await service.listar(req, { ...MES, filial: '1', operacao: 'E', tipo: 'H', cancelada: 'N', texto: "50% d'água", codigos: '1,2,x' });
		expect(consultas[0].replacements).toMatchObject({ filial: 1, operacao: 'E', tipo: 'H', busca: "%50\\% d'água%", numero: -1, codigos: [1, 2] });
		expect(consultas[0].sql).not.toContain('água');
		await service.listar(req, { ...MES, tipo: 'constructor', operacao: "E' OR 1=1", ordem: '[{"campo":"SENHA"}]' });
		expect(Object.keys(consultas[2].replacements)).toEqual(['de', 'ate']);
	});
	test('busca por número e por CPF/CNPJ sem a pontuação', async () => {
		await service.listar(req, { ...MES, texto: '11.222.333' });
		expect(consultas[0].replacements).toMatchObject({ documento: '11222333%', numero: -1 });
		await service.listar(req, { ...MES, texto: '501' });
		expect(consultas[2].replacements).toMatchObject({ numero: 501 });
	});
	test('mais de 1.000 notas escolhidas é recusado', async () => {
		expect(await falhar(service.listar(req, { ...MES, codigos: Array.from({ length: 1001 }, (_, i) => i + 1).join(',') }))).toMatchObject({ tipo: 'invalido' });
	});
	test('contagem do filtro avançado faz uma consulta só', async () => {
		expect(await service.listar(req, { ...MES, avancado: avancado('diverge', 'sim'), somente_total: '1' })).toEqual({ total: 3 });
		expect(consultas).toHaveLength(1);
		expect(await falhar(service.listar(req, { ...MES, avancado: avancado('senha', 'igual', '1') }))).toMatchObject({ tipo: 'invalido' });
	});
});

describe('projeto e atividade das parcelas', () => {
	const sql = (...c) => compilar(avancado(...c), filtros.campos()).sql.replace(/\s+/g, ' ');
	test('parcelas a receber e a pagar da nota, e o projeto do próprio rateio', () => {
		const s = sql('projeto', 'em', ['5']);
		for (const parte of ['demo_financeiro.ct_receb r', 'demo_financeiro.ct_pagar r', 'r.FILIAL = n.FILIAL', 'r.ID_PROJETO IN (:fa0)', 'a.RECEBER_ID = r.CODIGO AND a.PROJETO_ID IN (:fa0)', 'a.PAGAR_ID = r.CODIGO']) expect(s).toContain(parte);
	});
	test('sem projeto = nenhuma parcela nem rateio com projeto', () => {
		expect(sql('projeto', 'vazio')).toMatch(/^\(\(NOT \(EXISTS .*r\.ID_PROJETO > 0 .*a\.PROJETO_ID > 0/);
	});
});

test('catálogos: todo valor é coluna, campo e ordem; nomes iguais', () => {
	const [campos, colunas] = [filtros.campos(), filtros.colunas()];
	for (const k of Object.keys(filtros.VALOR)) {
		expect(colunas[k]).toMatchObject({ tipo: 'moeda', dado: k, ordem: k });
		expect(campos[k].rotulo).toBe(colunas[k].rotulo);
	}
	expect(Object.keys(colunas).filter((c) => colunas[c].padrao)).toEqual(['nota', 'data', 'operacao', 'cfop', 'pessoa', 'produtos', 'servicos', 'desconto', 'total', 'situacao']);
	for (const a of filtros.ATALHOS) expect(() => compilar(a.definicao, campos)).not.toThrow();
});

describe('nota e permissão', () => {
	const resposta = () => { const r = { codigo: 200 }; r.status = (c) => { r.codigo = c; return r; }; r.json = (c) => { r.corpo = c; return r; }; return r; };
	const chamar = async (metodo, extra) => { const res = resposta(); await controller[metodo]({ ...req, query: {}, params: {}, ...extra }, res); return res; };
	test('impostos lado a lado e os itens de produto e de serviço', async () => {
		banco([/^SELECT n\.CODIGO/, [NOTA]], [/mvto_servicos m LEFT JOIN/, [{ tipo: 'P', codigo: 3, descricao: 'Chapa', quantidade: '2.0000', total: '100.0000' }]]);
		const { corpo } = await chamar('read', { params: { id: '10' } });
		expect(corpo.impostos.find((i) => i.chave === 'pis')).toEqual({ chave: 'pis', rotulo: 'PIS/PASEP', nota: 1.65, itens: 1.35, valor: 1.35, diverge: true });
		expect(corpo.itens).toEqual([expect.objectContaining({ codigo: 3, quantidade: 2, total: 100 })]);
	});
	test('404 para nota inexistente ou de outra empresa; 422 sem período', async () => {
		banco();
		expect((await chamar('read', { params: { id: '99' } })).codigo).toBe(404);
		expect(consultas[0].sql).toContain('n.FILIAL IN (1)');
		expect((await chamar('read', { params: { id: '1 OR 1=1' } })).codigo).toBe(404);
		expect((await chamar('index', {})).codigo).toBe(422);
	});
	test('403 com o caminho em todas as rotas, sem consultar o banco', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		for (const metodo of ['index', 'filtros', 'opcoes', 'read']) {
			const r = await chamar(metodo, { params: { id: '1' } });
			expect(r.codigo).toBe(403);
			expect(r.corpo).toMatchObject({ permissao: '021.01', message: expect.stringContaining('021 - Relatório Detalhado') });
		}
		expect(consultas).toHaveLength(0);
	});
});
