/*
 * Cadastro de características de grade (controllers/geral/carac_grade_cadastro.js), sem banco: permissões 057.02/.03/.04
 * (403 sem gravar), validação (422 com a lista), valor/característica em uso (409, nada excluído), substituição de valor
 * fora da lista (422 quando a grade ficaria com variações repetidas) e auditoria. Filial não se aplica (cadastro
 * compartilhado). O fluxo gravado (renomear com refazer das descrições, troca de posição, marcadores) foi conferido no
 * banco demo.
 * Rodar: npx jest test/geral/carac_grade_cadastro
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn(async (fn) => fn({})) }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/geral/carac_grade_integracoes', () => ({ ativas: jest.fn(async () => ({ ativa: false })), pendencias: jest.fn(async () => 0) }));
jest.mock('../../services/geral/grade_textos', () => ({ refazer: jest.fn(async (produtos) => ({ alterados: produtos, avisos: [] })) }));

const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const textos = require('../../services/geral/grade_textos');
const controller = require('../../controllers/geral/carac_grade_cadastro');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.send = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};

// Banco falso: respostas por trecho do SQL; gravações guardadas
let respostas = [];
let gravados = [];
const quando = (regex, linhas) => respostas.unshift([regex, linhas]);
const CARAC = { codigo: 1, descricao: 'Cor', descricao_reduzida: 'Cor', ordem: 1, site: 'N', caracteristica_visual: 'N', tipo_xplug: null, qtd_valores: 2, qtd_grades: 1 };
const VALORES = [
	{ codigo: 11, item: 1, valor: 'Azul', valor_reduzido: 'AZ', id_externo: null, qtd_produtos: 2, qtd_grades: 1 },
	{ codigo: 12, item: 2, valor: 'Verde', valor_reduzido: 'VD', id_externo: null, qtd_produtos: 0, qtd_grades: 0 },
];

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	respostas = [];
	gravados = [];
	quando(/FROM carac_grade c WHERE c\.CODIGO = :codigo/, [CARAC]);
	quando(/FROM itens_carac i WHERE i\.CARAC = :codigo ORDER BY i\.ITEM/, VALORES);
	quando(/estrutura_item_caracteristica e LEFT JOIN/, []);
	quando(/FROM carac_grade WHERE CODIGO <> :codigo/, [{ codigo: 2, descricao: 'Tamanho', ordem: 2 }]);
	quando(/MAX\(ORDEM\)/, [{ proxima: 3 }]);
	quando(/COUNT\(\*\) qtd/, [{ qtd: 0, grades: 0 }]);
	publico.query.mockImplementation(async (sql, opcoes = {}) => {
		if (/^\s*(UPDATE|INSERT|DELETE)/i.test(sql)) {
			gravados.push({ sql, repl: opcoes.replacements });
			return opcoes.type === 'INSERT' ? [99, 1] : [[], 0];
		}
		const achou = respostas.find(([regex]) => regex.test(sql));
		return achou ? achou[1] : [];
	});
});

const corpo = (extra = {}) => ({ descricao: 'Cor', descricao_reduzida: 'Cor', ordem: 1, valores: VALORES.map((v) => ({ codigo: v.codigo, valor: v.valor, valor_reduzido: v.valor_reduzido })), ...extra });

describe('permissões (nada gravado, sem auditoria)', () => {
	test.each([
		['criar', controller.create, '057.02', {}],
		['alterar', controller.update, '057.03', { params: { id: '1' } }],
		['excluir', controller.delete, '057.04', { params: { id: '1' } }],
		['substituir valor fora da lista', controller.substituir, '057.03', { params: { id: '1' } }],
	])('%s sem a permissão: 403 com o caminho', async (_, fn, codigo, req) => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
		const res = await pedir(fn, { ...req, body: corpo() });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('057 - Características');
		expect(gravados).toEqual([]);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

test('422 com todos os problemas (descrição e ordem repetidas, valor repetido)', async () => {
	const res = await pedir(controller.create, { body: { descricao: 'tamanho', ordem: 2, valores: [{ valor: 'P' }, { valor: 'p' }] } });
	expect(res.statusCode).toBe(422);
	expect(res.corpo.erros).toHaveLength(3);
	expect(gravados).toEqual([]);
});

test('remover valor em uso: 409 dizendo onde é usado e nada é gravado', async () => {
	quando(/FROM itens_grade WHERE CARAC = :carac AND VALOR = :valor/, [{ qtd: 2, grades: 1 }]);
	const res = await pedir(controller.update, { params: { id: '1' }, body: corpo({ valores: [{ codigo: 12, valor: 'Verde', valor_reduzido: 'VD' }] }) });
	expect(res.statusCode).toBe(409);
	expect(res.corpo.message).toContain('Azul: 2 variações em 1 grade');
	expect(gravados).toEqual([]);
});

test('remover valor com estrutura: 409 (o desktop dava erro de chave estrangeira)', async () => {
	quando(/estrutura_item_caracteristica WHERE ITEM_CARACTERISTICA_ID/, [{ qtd: 3 }]);
	const res = await pedir(controller.update, { params: { id: '1' }, body: corpo({ valores: [{ codigo: 11, valor: 'Azul', valor_reduzido: 'AZ' }] }) });
	expect(res.statusCode).toBe(409);
	expect(res.corpo.bloqueados[0]).toMatch(/Verde: estrutura do item com 3 subprodutos/);
});

test('renomear valor: mantém o código, troca o texto nas variações e refaz as descrições; auditoria registrada', async () => {
	quando(/SELECT CODIGO codigo, PRODUTO produto FROM itens_grade/, [{ codigo: 500, produto: 70 }, { codigo: 501, produto: 71 }]);
	const res = await pedir(controller.update, { params: { id: '1' }, body: corpo({ valores: [{ codigo: 11, valor: 'Azul royal', valor_reduzido: 'AZ' }, { codigo: 12, valor: 'Verde', valor_reduzido: 'VD' }] }) });
	expect(res.statusCode).toBe(200);
	expect(gravados.some((g) => /DELETE FROM itens_carac/.test(g.sql))).toBe(false);
	expect(gravados.find((g) => /UPDATE itens_grade SET VALOR/.test(g.sql)).repl).toEqual({ valor: 'Azul royal', codigos: [500, 501] });
	expect(textos.refazer).toHaveBeenCalledWith(expect.arrayContaining([70, 71]), expect.anything());
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'carac_grade', acao: 'A', registroId: 1, antes: expect.any(Object), depois: expect.any(Object), rotulos: expect.any(Object) }));
});

test('renomear a característica troca o marcador nos modelos de nome das grades', async () => {
	quando(/FROM grades WHERE CONFIGURACAO_NOME_PRODUTO LIKE/, [{ codigo: 8, modelo: '[GRADE.DESCRIÇÃO] [Cor.VALOR]' }]);
	const res = await pedir(controller.update, { params: { id: '1' }, body: corpo({ descricao: 'Cores' }) });
	expect(res.statusCode).toBe(200);
	expect(gravados.find((g) => /UPDATE grades SET CONFIGURACAO_NOME_PRODUTO/.test(g.sql)).repl).toEqual({ modelo: '[GRADE.DESCRIÇÃO] [CORES.VALOR]', codigo: 8 });
	expect(res.corpo.mensagem).toMatch(/1 modelo de nome de grade/);
});

test('excluir característica em uso: 409 e nenhuma é excluída', async () => {
	quando(/FROM itens_grade WHERE CARAC = :codigo/, [{ qtd: 4, grades: 2 }]);
	const res = await pedir(controller.delete, { params: { id: '1' } });
	expect(res.statusCode).toBe(409);
	expect(res.corpo.bloqueados[0]).toMatch(/1 - Cor: 4 variações em 2 grades/);
	expect(gravados).toEqual([]);
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('excluir característica sem uso: exclui e registra a auditoria depois', async () => {
	const res = await pedir(controller.delete, { params: { id: '1' } });
	expect(res.statusCode).toBe(200);
	expect(gravados.map((g) => g.sql)).toEqual([expect.stringMatching(/DELETE FROM itens_carac/), expect.stringMatching(/DELETE FROM carac_grade/)]);
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'carac_grade', acao: 'E', registroId: 1 }));
});

describe('substituir valor fora da lista', () => {
	test('valor vazio ou destino fora da lista: 422', async () => {
		const res = await pedir(controller.substituir, { params: { id: '1' }, body: { de: '', para: 'Rosa' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(2);
	});

	test('grade ficaria com duas variações iguais: 422 e nada muda', async () => {
		quando(/ig\.VALOR = :de AND NOT EXISTS/, [{ codigo: 600, grade: 5, produto: 80 }]);
		quando(/FROM itens_grade WHERE GRADE IN/, [
			{ codigo: 600, grade: 5, produto: 80, carac: 1, valor: 'AZUL CLARO' }, { codigo: 601, grade: 5, produto: 81, carac: 1, valor: 'Azul' },
		]);
		const res = await pedir(controller.substituir, { params: { id: '1' }, body: { de: 'AZUL CLARO', para: 'azul' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/variações repetidas/);
		expect(gravados).toEqual([]);
	});

	test('troca as variações, refaz as descrições e registra a auditoria', async () => {
		quando(/ig\.VALOR = :de AND NOT EXISTS/, [{ codigo: 600, grade: 5, produto: 80 }]);
		quando(/FROM itens_grade WHERE GRADE IN/, [{ codigo: 600, grade: 5, produto: 80, carac: 1, valor: 'AZUL CLARO' }]);
		const res = await pedir(controller.substituir, { params: { id: '1' }, body: { de: 'AZUL CLARO', para: 'azul' } });
		expect(res.statusCode).toBe(200);
		expect(gravados[0].repl).toEqual({ valor: 'Azul', codigos: [600] });
		expect(textos.refazer).toHaveBeenCalledWith([80], expect.anything());
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'carac_grade', acao: 'A', antes: { substituicao: 'AZUL CLARO' } }));
	});
});
