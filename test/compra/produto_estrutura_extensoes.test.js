/*
 * Colunas extras dos módulos instalados nas linhas da estrutura (controllers/compra/produto_estrutura.js, ganchos de
 * utils/extensoes_produto.js), com o módulo fictício de test/geral/modulos_exemplo; e o pedido opcional do lançamento de
 * crédito (services/financeiro/baixa/credito.js, cred_clie.ORCAMENTO_ID). Sem banco.
 * Rodar: npx jest test/compra/produto_estrutura_extensoes
 */
const path = require('path');

process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../services/precos', () => ({}));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('../financeiro/banco_falso').criar();
	return { ...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub', consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir, __falso: falso };
});

const publico = require('../../databases/sq_publico');
const roteiro = require('../../services/ppcp/roteiro');
const instalados = require('../../utils/modulos_instalados');
const { interno } = require('../../controllers/compra/produto_estrutura');

const sqls = [];
const COMPONENTES = { 20: { codigo: 20, descricao: 'Pão', fracionavel: 'S', base: 1 }, 21: { codigo: 21, descricao: 'Queijo', fracionavel: 'S', base: 1 } };

let exemplo;
beforeAll(() => {
	jest.spyOn(console, 'log').mockImplementation(() => {});
	process.env.MODULOS_DIR = path.join(__dirname, '../geral/modulos_exemplo');
	jest.spyOn(console, 'error').mockImplementation(() => {});
	instalados.recarregar();
	exemplo = instalados.porNome('exemplo');
});
afterAll(() => {
	delete process.env.MODULOS_DIR;
	delete process.env.EXEMPLO_ATIVO;
	instalados.recarregar();
	jest.restoreAllMocks();
});
beforeEach(() => {
	sqls.length = 0;
	delete process.env.EXEMPLO_ATIVO;
	roteiro.temColuna.mockReset();
	roteiro.temColuna.mockResolvedValue(true);
	publico.query.mockReset();
	publico.query.mockImplementation(async (sql, opcoes) => {
		sqls.push({ sql, repl: opcoes && opcoes.replacements });
		if (/FROM cad_prod p LEFT JOIN unid_prod u ON/.test(sql)) return COMPONENTES[opcoes.replacements.subproduto] ? [COMPONENTES[opcoes.replacements.subproduto]] : [];
		if (/FROM com_prod c\s+LEFT JOIN cad_prod p/.test(sql)) return [{ id: 5, seq: 1, subproduto: 20, quantidade: 1, perda: 0, origem: 'ESTRUTURA', descricao: 'Pão', exemplo_opcao: ' A ' }];
		return [];
	});
});

const atual = (id, subproduto, extra = {}) => ({ id, subproduto, quantidade: 1, perda: 0, origem: 'ESTRUTURA', descricao: `Comp ${subproduto}`, unidade: 'UN', ...extra });
const extensao = (dados) => ({ modulos: [exemplo], contexto: { dados, antes: null } });

describe('leitura', () => {
	test('sem o módulo ativo, o SELECT é o de sempre', async () => {
		const [linha] = await interno.lerEstrutura(10, undefined, 0);
		expect(sqls.find((s) => /FROM com_prod c/.test(s.sql)).sql).not.toMatch(/EXEMPLO_OPCAO/);
		expect(linha).not.toHaveProperty('exemplo_opcao');
	});
	test('com o módulo ativo e a coluna, a linha traz a coluna (normalizada pelo módulo)', async () => {
		process.env.EXEMPLO_ATIVO = 'S';
		const [linha] = await interno.lerEstrutura(10, undefined, 0);
		expect(sqls.find((s) => /FROM com_prod c/.test(s.sql)).sql).toMatch(/c\.`EXEMPLO_OPCAO` `exemplo_opcao`/);
		expect(linha.exemplo_opcao).toBe('A');
	});
});

describe('montarEstrutura com colunas extras', () => {
	test('sem extensão o resultado é o de sempre', async () => {
		expect(await interno.montarEstrutura(undefined, [], 10, [])).toEqual({ estrutura: null, mudou: false });
	});

	test('a coluna vem da tela ou fica a gravada; o módulo confere e mudouModulos aponta o módulo', async () => {
		const atuais = [atual(5, 20, { exemplo_opcao: 'A' }), atual(6, 21, { exemplo_opcao: null })];
		const problemas = [];
		const r = await interno.montarEstrutura([{ id: 5, subproduto: 20, quantidade: 1 }, { id: 6, subproduto: 21, quantidade: 1, exemplo_opcao: 'B' }], atuais, 10, problemas, undefined, extensao({ exemplo_vitrine: 'S' }));
		expect(problemas).toEqual([]);
		expect(r.estrutura.map((l) => l.exemplo_opcao)).toEqual(['A', 'B']);
		expect(r.mudou).toBe(false);
		expect([...r.mudouModulos]).toEqual(['exemplo']);
	});

	test('sem mudança nas colunas do módulo, mudouModulos vazio; validação do módulo entra nos problemas', async () => {
		const atuais = [atual(5, 20, { exemplo_opcao: 'A' })];
		const problemas = [];
		const r = await interno.montarEstrutura([{ id: 5, subproduto: 20, quantidade: 1 }], atuais, 10, problemas, undefined, extensao({ exemplo_vitrine: 'N' }));
		expect(r.mudouModulos.size).toBe(0);
		expect(problemas).toEqual(['Opção (Exemplo) só em produto na vitrine']);
	});

	test('linha com valor do módulo que sai da estrutura conta como mudança do módulo', async () => {
		const r = await interno.montarEstrutura([], [atual(5, 20, { exemplo_opcao: 'A' })], 10, [], undefined, extensao({ exemplo_vitrine: 'S' }));
		expect(r.mudou).toBe(true);
		expect([...r.mudouModulos]).toEqual(['exemplo']);
	});

	test('sem a lista no corpo, o módulo confere a gravada (semLista)', async () => {
		const problemas = [];
		const r = await interno.montarEstrutura(undefined, [atual(5, 20, { exemplo_opcao: 'A' })], 10, problemas, undefined, extensao({ exemplo_vitrine: 'N' }));
		expect(r).toEqual({ estrutura: null, mudou: false, mudouModulos: new Set() });
		expect(problemas).toEqual(['Opção (Exemplo) gravada sem vitrine']);
	});
});

describe('gravação e log', () => {
	test('com as colunas do módulo, UPDATE e INSERT gravam as colunas; sem elas, ficam como estão', async () => {
		const atuais = [atual(5, 20)];
		const linhas = [{ id: 5, subproduto: 20, quantidade: 1, perda: 0, atual: atuais[0], exemplo_opcao: 'A' }, { id: 0, subproduto: 21, quantidade: 2, perda: 0, atual: null, exemplo_opcao: '' }];
		await interno.gravarEstrutura(10, linhas, atuais, {}, { exemplo_opcao: 'EXEMPLO_OPCAO' });
		const update = sqls.find((s) => /^\s*UPDATE com_prod SET SEQ = :seq/.test(s.sql));
		const insert = sqls.find((s) => /INSERT INTO com_prod/.test(s.sql));
		expect(update.sql).toMatch(/`EXEMPLO_OPCAO` = :x_exemplo_opcao/);
		expect(update.repl.x_exemplo_opcao).toBe('A');
		expect(insert.sql.replace(/\s+/g, ' ')).toMatch(/ORIGEM, `EXEMPLO_OPCAO`\) VALUES \(.*'ESTRUTURA', :x_exemplo_opcao\)/);
		expect(insert.repl.x_exemplo_opcao).toBeNull();

		sqls.length = 0;
		await interno.gravarEstrutura(10, linhas, atuais, {});
		expect(sqls.some((s) => /EXEMPLO_OPCAO/.test(s.sql))).toBe(false);
	});

	test('o log da linha leva o texto do módulo', () => {
		expect(interno.camposLog([{ subproduto: 20, quantidade: 2, perda: 0, unidade: 'UN', exemplo_opcao: 'A' }])).toEqual({ estrutura_20: '2 UN [opção A]' });
	});
});

describe('crédito do cliente com o pedido (cred_clie.ORCAMENTO_ID)', () => {
	const b = require('../../services/financeiro/baixa/banco');
	const credito = require('../../services/financeiro/baixa/credito');
	const falso = b.__falso;
	beforeEach(() => falso.limpar());

	test('sem pedido, o INSERT é o de sempre (nem confere a coluna)', async () => {
		await credito.lancar('T', { cliente: 5, valor: 10, data: '2026-11-15', historico: 'x', tipo: 'C' });
		const [insert] = falso.gravados(/INSERT INTO fin\.cred_clie/);
		expect(insert.sql).not.toMatch(/ORCAMENTO_ID/);
		expect(roteiro.temColuna).not.toHaveBeenCalled();
	});
	test('com pedido e a coluna na base, grava o pedido', async () => {
		await credito.lancar('T', { cliente: 5, valor: 10, data: '2026-11-15', historico: 'x', tipo: 'D', orcamento: 321 });
		const [insert] = falso.gravados(/INSERT INTO fin\.cred_clie/);
		expect(insert.sql).toMatch(/NOTA_ID, ORCAMENTO_ID\)/);
		expect(insert.repl.pedido).toBe(321);
		expect(roteiro.temColuna).toHaveBeenCalledWith('fin.cred_clie', 'ORCAMENTO_ID');
	});
	test('com pedido mas sem a coluna (base sem o script), grava sem ela', async () => {
		roteiro.temColuna.mockResolvedValue(false);
		await credito.lancar('T', { cliente: 5, valor: 10, data: '2026-11-15', historico: 'x', tipo: 'C', orcamento: 321 });
		expect(falso.gravados(/INSERT INTO fin\.cred_clie/)[0].sql).not.toMatch(/ORCAMENTO_ID/);
	});
});
