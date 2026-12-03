/*
 * Gerador de comissões (controllers/vendas/comissao_gerador.js): 403 sem 344.01, 422 do período e da seleção, filial não
 * liberada (fora da consulta e 404 sem nenhuma), simulação sem gravar, geração na hora com o resultado detalhado e em
 * segundo plano acima de 1.000 notas (202 + sino). O motor é simulado: o cálculo tem os próprios testes em comissao_motor.test.js.
 * Rodar: npx jest test/vendas/comissao_gerador.test.js
 */
const mockMemoria = { sqls: [], visiveis: [10, 11], total: 2 };

function mockPrincipal(sql, r = {}) {
	mockMemoria.sqls.push({ sql, r });
	if (/SELECT COUNT\(\*\) AS quantidade/.test(sql)) return [{ quantidade: mockMemoria.total, total_nf: 3000 }];
	if (/SELECT COUNT\(\*\) AS q /.test(sql)) return [{ q: mockMemoria.total }];
	if (/AS comissao, IFNULL\(SUM\(IF/.test(sql)) return [{ comissao: 150, paga: 50 }];
	if (/AS cliente_fantasia/.test(sql)) {
		return [{ codigo: 10, filial: 1, empresa: 'Matriz Fictícia', serie: '1', numero_nf: 501, emissao: '2026-11-02', saida: '2026-11-02', cliente: 77,
			cli_for: 'C', cliente_nome: 'Cliente Fictício', cliente_fantasia: 'Fictício', transacao: 'Venda', transacao_tipo: 'S', nf_devolvida: 0,
			cancelada: 'N', total_nf: 1000, total_produtos: 1000, total_servicos: 0, vendedores: 'Ana', qtde_vendedores: 1, comissao: 50, comissoes: 1, pagas: 0 }];
	}
	if (/SELECT N\.CODIGO AS codigo FROM principal\.cad_nf N WHERE N\.CODIGO IN/.test(sql)) return r.pedidas.filter((c) => mockMemoria.visiveis.includes(c)).map((codigo) => ({ codigo }));
	if (/SELECT DISTINCT N\.CODIGO AS codigo FROM principal\.comis_pgto/.test(sql)) return r.pedidas.map((c) => c + 9).filter((c) => mockMemoria.visiveis.includes(c)).map((codigo) => ({ codigo }));
	if (/SELECT N\.CODIGO AS codigo FROM/.test(sql)) return mockMemoria.visiveis.map((codigo) => ({ codigo }));
	if (/AS cliente_nome, N\.FILIAL AS filial/.test(sql)) return r.lista.map((c) => ({ codigo: c, cliente_nome: 'Cliente Fictício', filial: 1, serie: '1', numero_nf: 500 + c, saida: '2026-11-02' }));
	if (/nome FROM principal\.empresas/.test(sql)) return [{ valor: 1, nome: 'Matriz Fictícia' }, { valor: 2, nome: 'Filial Fictícia' }];
	if (/FROM publico\.cad_vend WHERE CODIGO IN/.test(sql)) return [{ codigo: 4, nome: 'Ana' }];
	return [];
}

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async (sql, o = {}) => mockPrincipal(sql, o.replacements)) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 77), concluir: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/comissao_motor/dados', () => ({
	CONDICAO_TRANSACAO: '(T.COMISSAO = \'S\')',
	contexto: jest.fn(async () => ({ parametros: { TIPO_PGTO_COMIS: 'F', LIBER_COMIS: 'AF', COMISSAO_POR_FAIXA_DE_VALOR: 'N' }, catalogo: { regras: [{}] } })),
}));
jest.mock('../../services/vendas/comissao_motor', () => ({
	gerar: jest.fn(async ({ notas, simular }) => ({
		notas: notas.map((nota) => ({
			nota, filial: 1, numero: 500 + nota, cliente: 77, situacao: simular ? 'simulada' : 'gerada', motivo: '',
			vendedores: [{ vendedor: 4, atual: { linhas: 1, base: 1000, comissao: 50 }, novo: { linhas: 1, base: 1000, comissao: nota === 10 ? 60 : 50 } }],
			creditos: [],
		})),
		resumo: { total: notas.length, situacoes: { [simular ? 'simulada' : 'gerada']: notas.length }, comissao_atual: 50 * notas.length, comissao_nova: 50 * notas.length + 10 },
	})),
}));

const helper = require('../../utils/helper.util');
const notificacao = require('../../utils/notificacao');
const motor = require('../../services/vendas/comissao_motor');
const gerador = require('../../controllers/vendas/comissao_gerador');

function resposta() {
	const res = { statusCode: 200, body: null, headersSent: false };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (b) => { res.body = b; res.headersSent = true; return res; };
	return res;
}
const chamar = async (fn, req) => { const res = resposta(); await gerador[fn]({ userId: 9, query: {}, body: {}, ...req }, res); return res; };
const PERIODO = { data_inicial: '2026-11-01', data_final: '2026-11-30' };

beforeEach(() => {
	mockMemoria.sqls = []; mockMemoria.visiveis = [10, 11]; mockMemoria.total = 2;
	helper.verificarPermissao.mockClear().mockResolvedValue(true);
	motor.gerar.mockClear(); notificacao.criar.mockClear(); notificacao.concluir.mockClear();
});

describe('permissão 344.01', () => {
	test.each(['index', 'simular', 'gerar'])('%s sem 344.01 responde 403 com o caminho e não chama o motor', async (fn) => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = await chamar(fn, { query: PERIODO, body: { notas: [10] } });
		expect(res.statusCode).toBe(403);
		expect(res.body.message).toMatch(/344 - Gerador de comissões/);
		expect(helper.verificarPermissao).toHaveBeenCalledWith('344.01', 9);
		expect(motor.gerar).not.toHaveBeenCalled();
	});
});

describe('listagem', () => {
	test('exige o período (422) e no máximo um ano', async () => {
		expect((await chamar('index', {})).statusCode).toBe(422);
		const res = await chamar('index', { query: { data_inicial: '2025-01-01', data_final: '2026-11-30' } });
		expect(res.statusCode).toBe(422);
		expect(res.body.message).toMatch(/um ano/);
	});

	test('lista só as empresas liberadas, pela data de saída, com os totais e os parâmetros', async () => {
		const res = await chamar('index', { query: { ...PERIODO, vendedor: 4, comissao: 'com', texto: '501' } });
		expect(res.statusCode).toBe(200);
		expect(res.body.total).toBe(2);
		expect(res.body.totais).toMatchObject({ comissao: 150, paga: 50, total_nf: 3000 });
		expect(res.body.parametros).toMatchObject({ tipo: 'F', faixa: false });
		expect(res.body.data[0]).toMatchObject({ id: 10, numero_nf: 501, comissao: 50, devolucao: false });
		const lista = mockMemoria.sqls.find((s) => /AS cliente_fantasia/.test(s.sql));
		expect(lista.sql).toMatch(/N\.FILIAL IN \(1\)/);
		expect(lista.sql).toMatch(/N\.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim/);
		expect(lista.sql).toMatch(/VO\.VENDEDOR = :vendedor/);
		expect(lista.r).toMatchObject({ vendedor: 4, numero: 501 });
	});

	test('filtro de comissão inválido responde 422', async () => {
		expect((await chamar('index', { query: { ...PERIODO, comissao: 'x' } })).statusCode).toBe(422);
	});
});

describe('simular e gerar', () => {
	test('sem seleção válida responde 422', async () => {
		const res = await chamar('simular', { body: { notas: ['abc'] } });
		expect(res.statusCode).toBe(422);
	});

	test('nota de empresa não liberada fica de fora; nenhuma visível responde 404', async () => {
		mockMemoria.visiveis = [10];
		const res = await chamar('simular', { body: { notas: [10, 99] } });
		expect(res.statusCode).toBe(200);
		expect(motor.gerar).toHaveBeenCalledWith(expect.objectContaining({ notas: [10], simular: true }));
		mockMemoria.visiveis = [];
		expect((await chamar('simular', { body: { notas: [99] } })).statusCode).toBe(404);
	});

	test('simular devolve atual × novo com nomes, diferença e sem gravar', async () => {
		const res = await chamar('simular', { body: { notas: [10, 11], vendedor: 4 } });
		expect(motor.gerar).toHaveBeenCalledWith({ notas: [10, 11], vendedor: 4, simular: true });
		expect(res.body.resumo).toMatchObject({ total: 2, diferenca: 10, com_diferenca: 1 });
		expect(res.body.notas[0]).toMatchObject({ id: 10, cliente_nome: 'Cliente Fictício', diferenca: 10, mudou: true });
		expect(res.body.notas[0].vendedores[0]).toMatchObject({ nome: 'Ana', diferenca: 10 });
		expect(res.body.notas[1].mudou).toBe(false);
	});

	test('"Recalcular" do Gerenciador: comissões viram as notas delas', async () => {
		await chamar('simular', { body: { comissoes: [1, 2] } });
		expect(motor.gerar).toHaveBeenCalledWith(expect.objectContaining({ notas: [10, 11] }));
	});

	test('pelos filtros: acima de 3.000 notas responde 422', async () => {
		mockMemoria.total = 3001;
		const res = await chamar('simular', { body: { filtros: PERIODO } });
		expect(res.statusCode).toBe(422);
		expect(motor.gerar).not.toHaveBeenCalled();
	});

	test('gerar até 1.000 notas grava na hora com o req (auditoria do motor)', async () => {
		const req = { userId: 9, query: {}, body: { filtros: PERIODO } };
		const res = resposta();
		await gerador.gerar(req, res);
		expect(res.statusCode).toBe(200);
		expect(motor.gerar).toHaveBeenCalledWith({ notas: [10, 11], vendedor: 0, req });
		expect(res.body).toMatchObject({ segundo_plano: false });
		expect(res.body.message).toMatch(/2 gerada/);
		expect(notificacao.criar).not.toHaveBeenCalled();
	});

	test('gerar acima de 1.000 notas vai para segundo plano (202) e conclui a notificação', async () => {
		mockMemoria.visiveis = Array.from({ length: 1001 }, (_, i) => i + 1);
		mockMemoria.total = 1001;
		const res = await chamar('gerar', { body: { filtros: PERIODO } });
		expect(res.statusCode).toBe(202);
		expect(res.body).toMatchObject({ segundo_plano: true, notificacao: 77 });
		expect(notificacao.criar).toHaveBeenCalledWith(9, expect.objectContaining({ tipo: 'PROCESSAMENTO', situacao: 'P' }));
		await new Promise((ok) => setImmediate(ok));
		await new Promise((ok) => setImmediate(ok));
		expect(motor.gerar).toHaveBeenCalledTimes(1);
		expect(notificacao.concluir).toHaveBeenCalledWith(77, expect.objectContaining({ situacao: 'C' }));
	});
});

describe('opções da tela', () => {
	test('só as empresas liberadas e o aviso sem regra', async () => {
		const res = await chamar('opcoes', {});
		expect(res.statusCode).toBe(200);
		expect(res.body.empresas).toEqual([{ valor: 1, texto: '1 - Matriz Fictícia' }]);
		expect(res.body.parametros).toMatchObject({ tipo: 'F' });
		expect(res.body.avisos).toEqual([]);
		expect(res.body.limite_na_hora).toBe(1000);
	});
});
