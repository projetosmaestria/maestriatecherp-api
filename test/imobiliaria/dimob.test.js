/*
 * Testes da Consulta Dimob (services/imobiliaria/dimob.js e o controller), sem banco:
 *   - listagem: ano, filtros, empresas liberadas e os totais do ano pela regra do desktop (meses de outro locatário sem par);
 *   - leitura: 404 de empresa não liberada; meses do par; detalhes de um mês que não é do par (404);
 *   - notas fiscais: só as empresas liberadas; notas do mês com cliente e mês válidos (422);
 *   - alterar valores do mês: 403 sem 461.01 / 462.02, 422 com valores inválidos, 409 com geração em andamento, gravação
 *     dos 6 valores, auditoria (antes/depois) e o log do desktop com o mesmo texto.
 * Rodar: npx jest test/imobiliaria/dimob
 */
const mockEstado = { regras: [], executados: [] };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', config: () => '0' }));

const mockPermissoes = new Set(['461.01', '462.02']);
const mockFiliais = { lista: null };
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockFiliais.lista),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async () => true),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));
jest.mock('../../services/imobiliaria/imposto_renda_geracao', () => ({ geracaoEmAndamento: jest.fn(async () => false) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const geracao = require('../../services/imobiliaria/imposto_renda_geracao');
const dimob = require('../../services/imobiliaria/dimob');
const controller = require('../../controllers/imobiliaria/dimob');

const quando = (padrao, resposta) => mockEstado.regras.unshift([padrao, resposta]);
beforeEach(() => {
	mockEstado.regras = [];
	mockEstado.executados = [];
	mockPermissoes.clear();
	['461.01', '462.02'].forEach((p) => mockPermissoes.add(p));
	mockFiliais.lista = null;
	jest.clearAllMocks();
	geracao.geracaoEmAndamento.mockResolvedValue(false);
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const repl = opcoes.replacements || {};
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) {
			mockEstado.executados.push({ sql: sql.replace(/\s+/g, ' ').trim(), repl });
			return [{ affectedRows: 1 }, { affectedRows: 1 }];
		}
		const regra = mockEstado.regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		return typeof regra[1] === 'function' ? regra[1](repl, sql) : regra[1];
	});
});

function resposta() {
	const r = { statusCode: 200, corpo: null };
	r.status = jest.fn((s) => { r.statusCode = s; return r; });
	r.json = jest.fn((c) => { r.corpo = c; return r; });
	return r;
}
const req = (extra = {}) => ({ userId: 5, query: {}, params: {}, body: {}, ...extra });

const par = (x = {}) => ({ id: 10, filial: 1, empresa_nome: 'EXEMPLO', ano: 2025, exercicio_ir: 2026, proprietario: 31, proprietario_razao: 'Helena Prado Martins',
	proprietario_documento: '284.613.950-07', locatario: 44, locatario_razao: 'Comercial Exemplo Ltda', locacao: 137, imovel: 150, imovel_nome: 'Sala Demo 902', meses: 12,
	total_aluguel_dimob: 78000, total_taxa_dimob: 7800, total_ir_dimob: 5850, total_base_informe: 78000, total_taxa_informe: 7800, total_ir_informe: 5850,
	empresa_assume: 1, outro_locatario: 11, ...x });
const mes = (x = {}) => ({ id: 500, competencia: 5, locatario: 44, locatario_nome: 'Comercial Exemplo Ltda', imovel: 150, imovel_nome: 'Sala Demo 902',
	aluguel_dimob: 6500, taxa_dimob: 650, ir_dimob: 487.5, base_informe: 6500, taxa_informe: 650, ir_informe: 487.5, empresa_assume: 'S', ...x });
function cenarioPar() {
	quando(/SELECT EXERCICIO ano FROM mvto_irpf_cnpj WHERE ID_CONTROLE/, [{ ano: 2025 }]);
	quando(/FROM mvto_irpf_cnpj CN/, [par()]);
	quando(/FROM mvto_irpf_dimob a\s+LEFT JOIN boxes b/, [mes(), mes({ id: 501, competencia: 6, locatario: 7, locatario_nome: 'Construtora', empresa_assume: 'N' })]);
}

describe('listagem', () => {
	test('403 sem a 461.01, com o caminho da permissão', async () => {
		mockPermissoes.clear();
		const r = resposta();
		await controller.index(req(), r);
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toMatch(/Imposto de Renda &gt; 461 - Dimob &gt; Marcar Acessar \(461\.01\)/);
	});

	test('filtros, empresas liberadas e os totais do ano pela regra do desktop', async () => {
		mockFiliais.lista = [2];
		quando(/FROM mvto_irpf_cnpj CN/, [par({ filial: 2 })]);
		quando(/SELECT COUNT\(\*\) total, SUM/, [{ total: 1, proprietarios: 1, aluguel_dimob: 78000, ir_informe: 5850 }]);
		const r = resposta();
		await controller.index(req({ query: { ano: '2025', proprietario: '31', imovel: '150', texto: 'Helena' } }), r);
		expect(r.statusCode).toBe(200);
		expect(r.corpo.totais).toMatchObject({ aluguel_dimob: 78000, ir_informe: 5850, proprietarios: 1 });
		expect(r.corpo.data[0]).toMatchObject({ id: 10, proprietario_nome: 'Helena Prado Martins', locatario_nome: 'Comercial Exemplo Ltda', outro_locatario: 11 });
		const [sql, op] = principal.query.mock.calls.find(([s]) => /SELECT COUNT\(\*\) total, SUM/.test(s));
		expect(sql).toMatch(/CN\.LIG_ID_FILIAL IN \(2\)/);
		expect(sql).toMatch(/WHERE C2\.EXERCICIO = 2025/);
		expect(sql).toMatch(/D\.LIG_ID_LOCATARIO = C2\.LIG_ID_LOCATARIO OR NOT EXISTS/);
		expect(op.replacements).toMatchObject({ ano: 2025, prop: 31, imovel: 150, texto: '%Helena%' });
	});

	test('filtro avançado inválido: 422', async () => {
		const r = resposta();
		await controller.index(req({ query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } }), r);
		expect(r.statusCode).toBe(422);
	});
});

describe('leitura e detalhes', () => {
	test('404: par de empresa não liberada', async () => {
		mockFiliais.lista = [3];
		quando(/SELECT EXERCICIO ano FROM mvto_irpf_cnpj WHERE ID_CONTROLE/, [{ ano: 2025 }]);
		quando(/FROM mvto_irpf_cnpj CN/, (repl, sql) => (/IN \(3\)/.test(sql) ? [] : [par()]));
		const r = resposta();
		await controller.resumo(req({ params: { id: '10' } }), r);
		expect(r.statusCode).toBe(404);
	});

	test('meses do par: também os de outro locatário sem par próprio', async () => {
		cenarioPar();
		const r = resposta();
		await controller.meses(req({ params: { id: '10' } }), r);
		expect(r.statusCode).toBe(200);
		expect(r.corpo.data.map((m) => [m.competencia, m.outro_locatario])).toEqual([[5, false], [6, true]]);
		const [sql, op] = principal.query.mock.calls.find(([s]) => /FROM mvto_irpf_dimob a\s+LEFT JOIN boxes b/.test(s));
		expect(sql).toMatch(/a\.LIG_ID_LOCATARIO = :locatario OR NOT EXISTS/);
		expect(op.replacements).toMatchObject({ ano: 2025, filial: 1, prop: 31, loc: 137, locatario: 44 });
	});

	test('detalhe de um mês que não é do par: 404; recebimentos do mês pela ligação da geração', async () => {
		cenarioPar();
		const r = resposta();
		await controller.recebimentos(req({ params: { id: '10', mes: '999' } }), r);
		expect(r.statusCode).toBe(404);
		quando(/FROM `dp_principal`\.locacao_ct_receb pp\s+LEFT JOIN `dp_financeiro`\.ct_receb r/, [{ titulo: 77, documento: 'IRPF01/31/5', valor_aluguel: 6500, valor: 6500, data_pgto: '2025-05-10', observacao: Buffer.from('Sala 902 PROPRIETÁRIA', 'latin1') }]);
		const r2 = resposta();
		await controller.recebimentos(req({ params: { id: '10', mes: '500' } }), r2);
		expect(r2.statusCode).toBe(200);
		expect(r2.corpo.data[0]).toMatchObject({ titulo: 77, valor_aluguel: 6500, observacao: 'Sala 902 PROPRIETÁRIA' });
		const [, op] = principal.query.mock.calls.find(([s]) => /LEFT JOIN `dp_financeiro`\.ct_receb r/.test(s));
		expect(op.replacements).toEqual({ ano: 2025, idMes: 500 });
	});

	test('notas fiscais do ano só das empresas liberadas; notas do mês exigem cliente e mês do ano', async () => {
		cenarioPar();
		mockFiliais.lista = [1];
		quando(/FROM `dp_principal`\.cad_nf a\s+INNER JOIN `dp_principal`\.prenota_servico b ON b\.LIG_CODIGO_NF = a\.CODIGO\s+WHERE a\.TOTAL_SERVICOS/, [{ cliente: 90, mes_ano: '05/2025', servicos: 650, irrf: 9.75 }]);
		const r = resposta();
		await controller.notas(req({ params: { id: '10' } }), r);
		expect(r.corpo.data[0]).toMatchObject({ cliente: 90, mes_ano: '05/2025', servicos: 650, irrf: 9.75 });
		const sql = principal.query.mock.calls.find(([s]) => /WHERE a\.TOTAL_SERVICOS/.test(s))[0];
		expect(sql).toMatch(/a\.FILIAL IN \(1\)/);
		const r2 = resposta();
		await controller.notasDoMes(req({ params: { id: '10' }, query: { cliente: '90', mes: '2024-05' } }), r2);
		expect(r2.statusCode).toBe(422);
	});
});

describe('alterar valores do mês', () => {
	const corpo = { valor_aluguel_dimob: '6.400,00', valor_taxa_dimob: 640, valor_ir_dimob: 480, base_calculo: 6400, valor_taxa: 640, valor_ir: 480 };

	test('403 sem a 462.02', async () => {
		mockPermissoes.delete('462.02');
		const r = resposta();
		await controller.alterarMes(req({ params: { id: '10', mes: '500' }, body: corpo }), r);
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toMatch(/462 - Informe de Rendimentos &gt; Marcar Alterar Valores \(462\.02\)/);
		expect(mockEstado.executados).toHaveLength(0);
	});

	test('422 com valores inválidos (todos listados)', async () => {
		cenarioPar();
		const r = resposta();
		await controller.alterarMes(req({ params: { id: '10', mes: '500' }, body: { ...corpo, valor_ir: -1, base_calculo: 'abc' } }), r);
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toHaveLength(2);
		expect(mockEstado.executados).toHaveLength(0);
	});

	test('409 com a geração do ano em andamento', async () => {
		cenarioPar();
		geracao.geracaoEmAndamento.mockResolvedValue(true);
		const r = resposta();
		await controller.alterarMes(req({ params: { id: '10', mes: '500' }, body: corpo }), r);
		expect(r.statusCode).toBe(409);
		expect(mockEstado.executados).toHaveLength(0);
	});

	test('grava os 6 valores, com a auditoria e o log do desktop', async () => {
		cenarioPar();
		const r = resposta();
		await controller.alterarMes(req({ params: { id: '10', mes: '500' }, body: corpo }), r);
		expect(r.statusCode).toBe(200);
		expect(mockEstado.executados).toEqual([expect.objectContaining({
			sql: 'UPDATE mvto_irpf_dimob SET VALOR_ALUGUEL_DIMOB = :valor_aluguel_dimob, VALOR_TAXA_DIMOB = :valor_taxa_dimob, VALOR_IR_DIMOB = :valor_ir_dimob, BASE_CALCULO = :base_calculo, VALOR_TAXA = :valor_taxa, VALOR_IR = :valor_ir WHERE ID_CONTROLE = :id',
			repl: { valor_aluguel_dimob: 6400, valor_taxa_dimob: 640, valor_ir_dimob: 480, base_calculo: 6400, valor_taxa: 640, valor_ir: 480, id: 500 },
		})]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'mvto_irpf_cnpj', registroId: 10, acao: 'A',
			antes: expect.objectContaining({ valor_aluguel_dimob: '6.500,00', valor_ir: '487,50' }),
			depois: expect.objectContaining({ valor_aluguel_dimob: '6.400,00', valor_ir: '480,00' }),
		}));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', 'ALTEROU VALORES DO IRPF MANUALMENTE. EXERCÍCIO (ANO CALENDÁRIO): 2025 MES: 05 '
			+ ', Proprietário: 0031/Helena Prado Martins , Locatário: 0044/Comercial Exemplo Ltda , Base Calculo de= 6.500,00 para= 6.400,00 '
			+ ', Taxa de= 650,00 para= 640,00 , Valor IR de= 487,50 para= 480,00 ');
	});

	test('valor: aceita "1.234,56" e número', () => {
		expect(dimob._interno.valor('1.234,56')).toBe(1234.56);
		expect(dimob._interno.valor(10)).toBe(10);
		expect(dimob._interno.valor('x')).toBeNull();
	});
});
