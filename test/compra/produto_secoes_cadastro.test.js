/*
 * Seções do cadastro de produtos que vieram do menu de contexto do desktop:
 *  - controllers/compra/produto_setores.js: local por setor (009.42) com histórico e estoque mínimo por setor (009.03),
 *    só setores das empresas liberadas;
 *  - controllers/compra/produto_extras.js: códigos extras (009.03), comissão de montagem (009.03, só empresas liberadas)
 *    e classificação do produto (009.41).
 * Sem banco: as consultas são registradas e respondidas por regras. Dados fictícios.
 * Rodar: npx jest test/compra/produto_secoes_cadastro
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockPermissoes = new Set();
const mockSqls = [];
let mockRotear = () => [];
jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql, op = {}) => {
		const texto = String(sql).replace(/\s+/g, ' ').trim();
		mockSqls.push({ sql: texto, r: op.replacements || {} });
		return mockRotear(texto, op.replacements || {}, op);
	}),
	transaction: jest.fn(async (fn) => fn({})),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
	liberada: jest.fn(async (req, f) => Number(f) === 1),
}));

const auditoria = require('../../utils/auditoria');
const setores = require('../../controllers/compra/produto_setores');
const extras = require('../../controllers/compra/produto_extras');

const PRODUTO = { codigo: 1, descricao: 'Cimento fictício' };
const SETORES = [
	{ setor: 2, nome: 'Depósito', filial: 1, empresa: 'Matriz', linha: 10, local: 'Rua 7', estoque_minimo: 0, estoque: 50 },
	{ setor: 3, nome: 'Mostruário', filial: 1, empresa: 'Matriz', linha: null, local: '', estoque_minimo: 0, estoque: 0 },
];
function rotaPadrao(sql) {
	if (sql.includes('FROM cad_prod WHERE CODIGO = :codigo')) return [PRODUTO];
	if (sql.includes('FROM teste_principal.setores s LEFT JOIN teste_principal.prod_setor ps')) return SETORES;
	if (sql.includes('FROM unid_prod WHERE PRODUTO')) return [{ codigo: 44, fator: 1 }];
	if (sql.startsWith('UPDATE teste_principal.prod_setor')) return [{}, { affectedRows: 0 }];
	return [];
}
const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (s) => { r.statusCode = s; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};
const req = (extra = {}) => ({ userId: 5, supervisor: 'N', params: { id: '1' }, query: {}, body: {}, ...extra });

beforeEach(() => { mockPermissoes.clear(); mockSqls.length = 0; mockRotear = rotaPadrao; jest.clearAllMocks(); });

describe('setores: local e estoque mínimo', () => {
	test('listar: só setores das empresas liberadas e as permissões de cada campo', async () => {
		mockPermissoes.add('009.01');
		const res = resposta();
		await setores.listar(req(), res);
		expect(res.statusCode).toBe(200);
		expect(mockSqls.find((s) => s.sql.includes('FROM teste_principal.setores s')).sql).toContain('AND s.FILIAL IN (1)');
		expect(res.corpo.setores.map((s) => [s.setor, s.cadastrado])).toEqual([[2, true], [3, false]]);
		expect(res.corpo.permissoes).toEqual({ local: false, minimo: false });
		expect(res.corpo.avisos.local).toContain('009.42');
	});

	test('sem a 009.01: 403', async () => {
		const res = resposta();
		await setores.listar(req(), res);
		expect(res.statusCode).toBe(403);
	});

	test('validação: setor fora das liberadas, local longo e mínimo negativo', () => {
		const { problemas } = setores.interno.validar({ setores: [{ setor: 99, local: 'x' }, { setor: 2, local: 'a'.repeat(201) }, { setor: 3, estoque_minimo: '-1' }] }, SETORES);
		expect(problemas).toHaveLength(3);
	});

	test('trocar o local sem a 009.42: 403 com o caminho, nada gravado', async () => {
		mockPermissoes.add('009.01'); mockPermissoes.add('009.03');
		const res = resposta();
		await setores.gravar(req({ body: { setores: [{ setor: 2, local: 'Rua 9' }] } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('Altera Local do Produto (009.42)');
		expect(mockSqls.some((s) => /^(UPDATE|INSERT)/.test(s.sql))).toBe(false);
	});

	test('trocar o local grava o histórico (anterior → atual) e o setor sem linha ganha a linha com a unidade padrão de entrada', async () => {
		mockPermissoes.add('009.01'); mockPermissoes.add('009.42'); mockPermissoes.add('009.03');
		const res = resposta();
		await setores.gravar(req({ body: { setores: [{ setor: 2, local: 'Rua 9' }, { setor: 3, local: 'Vitrine', estoque_minimo: '5,5' }] } }), res);
		expect(res.statusCode).toBe(200);
		const hist = mockSqls.filter((s) => s.sql.startsWith('INSERT INTO teste_principal.prod_setor_historico'));
		expect(hist.map((h) => [h.r.setor, h.r.anterior, h.r.atual, h.r.usuario])).toEqual([[2, 'Rua 7', 'Rua 9', 5], [3, '', 'Vitrine', 5]]);
		const nova = mockSqls.find((s) => s.sql.startsWith('INSERT INTO teste_principal.prod_setor ('));
		expect(nova.r).toMatchObject({ setor: 3, local: 'Vitrine', minimo: 5.5, unidade: 44, fator: 1 });
		// A linha que já existe não tem a unidade trocada
		const upd = mockSqls.find((s) => s.sql.startsWith('UPDATE teste_principal.prod_setor') && s.r.setor === 2);
		expect(upd.sql).not.toMatch(/ID_UNID_PROD|FATOR_QTDE/);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_prod', registroId: 1 }));
	});

	test('nada mudou: não grava', async () => {
		mockPermissoes.add('009.01');
		const res = resposta();
		await setores.gravar(req({ body: { setores: [{ setor: 2, local: ' Rua 7 ', estoque_minimo: 0 }] } }), res);
		expect(res.corpo.alterados).toBe(0);
		expect(mockSqls.some((s) => /^(UPDATE|INSERT)/.test(s.sql))).toBe(false);
	});

	test('histórico: setor de empresa não liberada responde 404', async () => {
		mockPermissoes.add('009.42');
		mockRotear = (sql) => (sql.includes('FROM teste_principal.setores WHERE CODIGO') ? [{ CODIGO: 7, FILIAL: 2 }] : rotaPadrao(sql));
		const res = resposta();
		await setores.historico(req({ params: { id: '1', setor: '7' } }), res);
		expect(res.statusCode).toBe(404);
	});
});

describe('códigos extras', () => {
	test('repetido (sem diferenciar maiúsculas) e tamanhos', () => {
		const { problemas } = extras.interno.validarCodigos({ codigos: [{ codigo_extra: 'ABC' }, { codigo_extra: 'abc' }, { codigo_extra: 'x'.repeat(21) }, { codigo_extra: '', codigo_barras: '789' }] });
		expect(problemas).toHaveLength(3);
	});

	test('sem a 009.03: 403', async () => {
		mockPermissoes.add('009.01');
		const res = resposta();
		await extras.gravarCodigos(req({ body: { codigos: [] } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('009.03');
	});

	test('regrava a lista inteira', async () => {
		mockPermissoes.add('009.03');
		const res = resposta();
		await extras.gravarCodigos(req({ body: { codigos: [{ codigo_extra: 'CP-50', codigo_barras: '7890000000017' }] } }), res);
		expect(res.statusCode).toBe(200);
		expect(mockSqls.some((s) => s.sql.startsWith('DELETE FROM teste_principal.produtos_codigos_extras'))).toBe(true);
		expect(mockSqls.find((s) => s.sql.startsWith('INSERT INTO teste_principal.produtos_codigos_extras')).r).toMatchObject({ extra: 'CP-50', barras: '7890000000017' });
	});
});

describe('comissão de montagem', () => {
	const SETORES_LIB = [{ codigo: 4, filial: 1, nome: 'Produção', ativo: 'S', empresa: 'Matriz' }];

	test('validação: empresa, setor da empresa, valor e repetido', () => {
		const { problemas, comissoes } = extras.interno.validarComissoes({ comissoes: [
			{ filial: 1, setor: 4, valor: '2,50' }, { filial: 1, setor: 4, valor: 1 }, { filial: 2, setor: 7, valor: 1 }, { filial: 1, setor: 4, valor: 0 }, { setor: 4, valor: 1 },
		] }, SETORES_LIB);
		expect(comissoes).toEqual([expect.objectContaining({ filial: 1, setor: 4, valor: 2.5 })]);
		expect(problemas).toHaveLength(4);
	});

	test('regrava só as linhas das empresas liberadas', async () => {
		mockPermissoes.add('009.03');
		mockRotear = (sql) => (sql.includes('FROM teste_principal.setores s WHERE') ? SETORES_LIB : rotaPadrao(sql));
		const res = resposta();
		await extras.gravarComissoes(req({ body: { comissoes: [{ filial: 1, setor: 4, valor: 3 }] } }), res);
		expect(res.statusCode).toBe(200);
		expect(mockSqls.find((s) => s.sql.startsWith('DELETE FROM prod_comis_montagem')).sql).toContain('AND FILIAL IN (1)');
	});
});

describe('classificação do produto', () => {
	test('sem a 009.41: 403', async () => {
		mockPermissoes.add('009.01');
		const res = resposta();
		await extras.gravarClassificacao(req({ body: { classificacao_id: 5 } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('009.41');
	});

	test('classificação inativa ou inexistente: 422', async () => {
		mockPermissoes.add('009.41');
		mockRotear = (sql, r) => (sql.includes('FROM classificacao_produto WHERE ID = :id') ? (r.id === 5 ? [{ ID: 5, ATIVO: 'N' }] : []) : rotaPadrao(sql));
		for (const id of [5, 6]) {
			const res = resposta();
			await extras.gravarClassificacao(req({ body: { classificacao_id: id } }), res);
			expect(res.statusCode).toBe(422);
		}
	});

	test('grava a classificação ativa e registra no log', async () => {
		mockPermissoes.add('009.41');
		mockRotear = (sql) => (sql.includes('FROM classificacao_produto WHERE ID = :id') ? [{ ID: 5, ATIVO: 'S' }] : rotaPadrao(sql));
		const res = resposta();
		await extras.gravarClassificacao(req({ body: { classificacao_id: 5 } }), res);
		expect(res.statusCode).toBe(200);
		expect(mockSqls.find((s) => s.sql.startsWith('UPDATE cad_prod SET CLASSIFICACAO_ID')).r).toEqual({ id: 5, codigo: 1 });
		expect(auditoria.registrar).toHaveBeenCalled();
	});
});

describe('Duplicar produto (009.21): copia o mesmo que o desktop', () => {
	test('não copia destaque, classificação nem as listas que o desktop não copia', () => {
		const { COPIADOS, FILHAS } = require('../../controllers/compra/produto_acoes').interno;
		expect(COPIADOS).not.toEqual(expect.arrayContaining(['DESTACAR_GRID']));
		expect(COPIADOS).not.toContain('CLASSIFICACAO_ID');
		const tabelas = FILHAS.map((f) => f[1]);
		for (const t of ['anexos_produto', 'produtos_codigos_extras', 'prod_comis_montagem']) expect(tabelas).not.toContain(t);
		// O que o desktop copia (Duplicaresteproduto1Click): benefício fiscal, nutrição, características, estrutura e serviços
		expect(tabelas).toEqual(['beneficio_fiscal_produto', 'nutri_prod', 'carac_prod', 'com_prod', 'com_serv']);
	});
});
