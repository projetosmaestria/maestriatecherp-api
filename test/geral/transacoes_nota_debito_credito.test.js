/*
 * Notas de débito e de crédito no cadastro de transações (chamado 52439; utils/notas_debito_credito.js,
 * utils/transacao_regras.js, services/geral/transacao_nota_debito_credito.js e controllers/geral/transacoes_filtros.js),
 * sem banco: tipos que a base aceita, regras de saída/entrada e nota de ajuste, transação do desktop preservada ao editar,
 * filtro e coluna da grid, e a gravação (403 sem permissão, 422 e UPDATE só do que mudou).
 * Rodar: npx jest test/geral/transacoes_nota_debito_credito.test.js
 */

jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (fn) => fn('trx')),
	query: jest.fn(async () => []),
	escape: (v) => `'${v}'`,
}));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(), findAll: jest.fn(async () => []), count: jest.fn(async () => 0) }));
for (const m of ['auxiliares/transacao_vendedor', 'geral/series', 'geral/regra_cfop', 'financeiro/plano_financeiro', 'compra/setor', 'financeiro/centro_custo']) {
	jest.doMock(`../../models/${m}`, () => ({ findOne: jest.fn(), findAll: jest.fn(async () => []) }));
}
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => false) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));

const helper = require('../../utils/helper.util');
const principal = require('../../databases/sq_principal');
const Transacao = require('../../models/geral/transacoes');
const controller = require('../../controllers/geral/transacoes');
const filtros = require('../../controllers/geral/transacoes_filtros');
const estrutura = require('../../services/geral/transacao_nota_debito_credito');
const regras = require('../../utils/transacao_regras');
const notas = require('../../utils/notas_debito_credito');

const enumDe = (mapa) => `enum('${Object.keys(mapa).join("','")}')`;
const COMPLETA = [{ coluna: 'TIPO_NOTA_DEBITO', tipo: enumDe(notas.TIPOS_NOTA_DEBITO) }, { coluna: 'TIPO_NOTA_CREDITO', tipo: enumDe(notas.TIPOS_NOTA_CREDITO) }];
const SO_WEB = [{ coluna: 'TIPO_NOTA_DEBITO', tipo: "enum('PAGAMENTO_ANTECIPADO')" }];

let colunasBase;
let linha;
const linhaNova = (extra = {}) => ({ ...regras.novo(), ID: 7, FILIAL: 1, CODIGO: 12, NOME: 'Nota', NATUREZA: 'Nota', SERIE1: 1, TIPO: 'O', ...extra });
const pedir = async (fn, req) => {
	const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(j) { this.corpo = j; return this; } };
	await fn({ userId: 3, query: {}, params: { id: 7 }, body: {}, headers: {}, ...req }, res);
	return res;
};
const updates = () => principal.query.mock.calls.filter(([sql]) => /^UPDATE transacoes SET/.test(sql));

beforeEach(() => {
	jest.clearAllMocks();
	estrutura.limparCache();
	helper.verificarPermissao.mockImplementation(async () => true);
	colunasBase = COMPLETA;
	linha = linhaNova();
	Transacao.findOne.mockImplementation(async () => ({ id: 7, filial: 1, codigo: 12, nome: linha.NOME }));
	principal.query.mockImplementation(async (sql) => {
		if (/information_schema\.COLUMNS/.test(sql) && /TIPO_NOTA_DEBITO/.test(sql)) return colunasBase;
		if (/^SELECT \* FROM transacoes WHERE ID/.test(sql)) return [linha];
		if (/COUNT\(\*\) qtd/.test(sql)) return [{ qtd: 1 }];
		return [];
	});
});

describe('tipos que a base aceita', () => {
	test('lê os enums; coluna ausente = null', async () => {
		expect(await estrutura.tiposDaBase()).toEqual({ debito: Object.keys(notas.TIPOS_NOTA_DEBITO), credito: Object.keys(notas.TIPOS_NOTA_CREDITO) });
		estrutura.limparCache();
		colunasBase = SO_WEB;
		expect(await estrutura.tiposDaBase()).toEqual({ debito: ['PAGAMENTO_ANTECIPADO'], credito: null });
	});

	test('GET /transacoes/campos oferece só o que a base aceita', async () => {
		const opcoes = (res, campo) => { const c = res.corpo.campos.find((x) => x.campo === campo); return c && c.opcoes.map((o) => o.valor); };
		let res = await pedir(controller.campos, { query: { filial: 1 } });
		expect(opcoes(res, 'tipo_nota_debito')).toEqual(['', ...Object.keys(notas.TIPOS_NOTA_DEBITO)]);
		expect(opcoes(res, 'tipo_nota_credito')).toEqual(['', ...Object.keys(notas.TIPOS_NOTA_CREDITO)]);
		expect(res.corpo.contexto).toMatchObject({ nota_debito: true, nota_credito: true });
		estrutura.limparCache();
		colunasBase = SO_WEB;
		res = await pedir(controller.campos, { query: { filial: 1 } });
		expect(opcoes(res, 'tipo_nota_debito')).toEqual(['', 'PAGAMENTO_ANTECIPADO']);
		expect(opcoes(res, 'tipo_nota_credito')).toBeUndefined();
		expect(res.corpo.contexto).toMatchObject({ nota_debito: true, nota_credito: false });
	});
});

describe('regras do cadastro', () => {
	const contexto = { notaDebito: true, notaCredito: true };
	const saida = linhaNova({ ENT_SAI: 'S' });
	const entrada = linhaNova({ ENT_SAI: 'E' });

	test('os 9 tipos de débito na saída e os 6 de crédito na entrada', () => {
		for (const t of Object.keys(notas.TIPOS_NOTA_DEBITO)) expect(regras.montar(saida, { tipo_nota_debito: t }, contexto)).toMatchObject({ problemas: [], registro: { TIPO_NOTA_DEBITO: t } });
		for (const t of Object.keys(notas.TIPOS_NOTA_CREDITO)) expect(regras.montar(entrada, { tipo_nota_credito: t }, contexto)).toMatchObject({ problemas: [], registro: { TIPO_NOTA_CREDITO: t } });
	});
	test('débito na entrada, crédito na saída, os dois juntos e nota de ajuste são recusados', () => {
		expect(regras.montar(entrada, { tipo_nota_debito: 'PERDA_ESTOQUE' }, contexto).problemas.join()).toMatch(/débito precisa de uma transação de saída/);
		expect(regras.montar(saida, { tipo_nota_credito: 'RETORNO' }, contexto).problemas.join()).toMatch(/crédito precisa de uma transação de entrada/);
		expect(regras.montar(saida, { tipo_nota_debito: 'PERDA_ESTOQUE', tipo_nota_credito: 'RETORNO' }, contexto).problemas.join()).toMatch(/ao mesmo tempo/);
		expect(regras.montar(saida, { tipo_nota_debito: 'PERDA_ESTOQUE', nota_de_ajuste: 'S' }, contexto).problemas.join()).toMatch(/nota de ajuste/);
	});
	test('tipo que a base não aceita e tipo inexistente', () => {
		expect(regras.montar(saida, { tipo_nota_debito: 'PERDA_ESTOQUE' }, { notaDebito: ['PAGAMENTO_ANTECIPADO'] }).problemas.join()).toMatch(/base ainda não aceita/);
		expect(regras.montar(saida, { tipo_nota_debito: 'X' }, contexto).problemas.join()).toMatch(/valor inválido/);
		expect(regras.montar(entrada, { tipo_nota_credito: 'RETORNO' }, {}).registro.TIPO_NOTA_CREDITO).toBeNull();
	});
});

describe('gravação', () => {
	test('sem 035.03: 403 com o caminho e nada gravado', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const res = await pedir(controller.update, { body: { tipo_nota_debito: 'PERDA_ESTOQUE' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/035 - Transações/);
		expect(updates()).toHaveLength(0);
	});
	test('crédito em transação de saída: 422 e nada gravado', async () => {
		const res = await pedir(controller.update, { body: { tipo_nota_credito: 'RETORNO' } });
		expect(res.statusCode).toBe(422);
		expect(updates()).toHaveLength(0);
	});
	test('editar o nome de uma transação de perda em estoque do desktop não mexe em estoque, financeiro nem referência', async () => {
		linha = { ...regras.montar(linhaNova({ REFERENCIAR: 'S' }), { tipo_nota_debito: 'PERDA_ESTOQUE' }, { notaDebito: true }).registro };
		expect(linha).toMatchObject({ MOV_ESTOQUE: 'S'.repeat(12), GERA_FINANCEIRO: 'S', REFERENCIAR: 'S' });
		const res = await pedir(controller.update, { body: { nome: 'Perda' } });
		expect(res.statusCode).toBe(200);
		expect(updates().map(([sql]) => sql)).toEqual(['UPDATE transacoes SET `NOME` = :v0 WHERE ID = :id']);
	});
});

describe('filtro avançado e colunas da grid', () => {
	test('opções com todos os tipos e campos só quando a base tem a coluna', async () => {
		const res = await pedir(filtros.catalogo, {});
		const opcoes = (campo) => res.corpo.campos.find((c) => c.campo === campo).opcoes.map((o) => o.valor);
		expect(opcoes('tipo_nota_debito')).toEqual(['NAO', ...Object.keys(notas.TIPOS_NOTA_DEBITO)]);
		expect(opcoes('tipo_nota_credito')).toEqual(['NAO', ...Object.keys(notas.TIPOS_NOTA_CREDITO)]);
		const colunas = await filtros.colunasDaBase({});
		expect(colunas.tipo_nota_debito.sql).toContain("WHEN 'PERDA_ESTOQUE' THEN 'Débito 07 - Perda em estoque'");
		expect(colunas.tipo_nota_credito.sql).toContain("WHEN 'RETORNO' THEN 'Crédito 03 - Retorno'");
		estrutura.limparCache();
		colunasBase = SO_WEB;
		const soWeb = await filtros.colunasDaBase({});
		expect(soWeb.tipo_nota_debito).toBeDefined();
		expect(soWeb.tipo_nota_credito).toBeUndefined();
	});
});
