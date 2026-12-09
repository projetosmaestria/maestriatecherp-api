/*
 * Testes do cadastro de sistemas de folha (services/financeiro/sistema_folha.js e o controller), sem banco:
 * validação, descrição repetida, layout de importação do desktop, listagem (busca, filtro avançado, colunas,
 * ordem), exclusão tudo ou nada com os vencimentos/descontos, banco sem as tabelas e permissões 139.02 a 139.04.
 * Rodar: npx jest test/financeiro/sistema_folha
 */
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(),
	verificarCodificarPk: (v) => v,
	verificarDecodificarPk: (v) => v,
}));

const financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const sistemas = require('../../services/financeiro/sistema_folha');
const controller = require('../../controllers/financeiro/sistema_folha');

let regras = [];
let chamadas = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	chamadas = [];
	jest.clearAllMocks();
	financeiro.query.mockImplementation(async (sql, opcoes = {}) => {
		chamadas.push({ sql, repl: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE 'sistema_folha'/, [{ t: 'sistema_folha' }]);
	quando(/SHOW TABLES LIKE 'itens_planilhaholerit'/, [{ t: 'itens_planilhaholerit' }]);
});

const SISTEMA = (codigo, descricao, vencimentos = 0) => ({ codigo, descricao, vencimentos: String(vencimentos) });
const prepararSistemas = (lista) => quando(/FROM sistema_folha s WHERE s\.ID = :codigo/, (r) => lista.filter((s) => s.codigo === r.codigo));

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

describe('leitura dos dados e layout', () => {
	test('descrição como digitada, sem espaços sobrando', () => {
		expect(sistemas.lerDados({ descricao: '  Folha   Domínio ' })).toEqual({ dados: { descricao: 'Folha Domínio' }, problemas: [] });
	});

	test('descrição obrigatória e até 200 caracteres', () => {
		expect(sistemas.lerDados({}).problemas).toEqual(['Informe a descrição do sistema de folha.']);
		expect(sistemas.lerDados({ descricao: 'x'.repeat(201) }).problemas).toEqual(['A descrição deve ter até 200 caracteres.']);
	});

	test('layout como o desktop: maiúsculas só de a-z, sem acento', () => {
		expect(sistemas.layoutDe('pholha')).toBe('pholha');
		expect(sistemas.layoutDe(' Questor ')).toBe('questor');
		expect(sistemas.layoutDe('DOMINIO')).toBe('dominio');
		expect(sistemas.layoutDe('Domínio')).toBeNull();
		expect(sistemas.layoutDe('GERASOFT')).toBeNull();
	});
});

describe('gravação', () => {
	test('descrição repetida (sem diferenciar maiúsculas) responde inválido com o código', async () => {
		quando(/UPPER\(TRIM\(DESCRICAO\)\)/, [{ codigo: 4 }]);
		await expect(sistemas.incluir({ descricao: 'pholha' })).rejects.toMatchObject({
			tipo: 'invalido',
			message: 'Já existe o sistema de folha "pholha" (código 4).',
		});
		expect(chamadas.some((c) => /INSERT/.test(c.sql))).toBe(false);
	});

	test('inclui e devolve o registro com o layout e o uso', async () => {
		quando(/INSERT INTO sistema_folha/, [7, 1]);
		prepararSistemas([SISTEMA(7, 'PHOLHA')]);
		expect(await sistemas.incluir({ descricao: ' PHOLHA ' })).toEqual({ codigo: 7, descricao: 'PHOLHA', layout: 'pholha', vencimentos: 0 });
		expect(chamadas.find((c) => /INSERT/.test(c.sql)).repl).toEqual({ descricao: 'PHOLHA' });
	});

	test('alterar confere a repetida sem o próprio registro', async () => {
		prepararSistemas([SISTEMA(3, 'Questor', 2)]);
		const { antes, depois } = await sistemas.alterar('3', { descricao: 'QUESTOR' });
		expect(antes.vencimentos).toBe(2);
		expect(depois.layout).toBe('questor');
		expect(chamadas.find((c) => /UPDATE sistema_folha/.test(c.sql)).repl).toEqual({ descricao: 'QUESTOR', codigo: 3 });
		expect(chamadas.find((c) => /UPPER\(TRIM/.test(c.sql)).repl.codigo).toBe(3);
	});

	test('alterar sistema inexistente responde não encontrado', async () => {
		await expect(sistemas.alterar('99', { descricao: 'X' })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('listagem', () => {
	test('busca por palavras e código, ordem padrão pela descrição', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY/, [{ codigo: 5, descricao: 'PHOLHA' }]);
		const r = await sistemas.listar({ texto: '5' });
		expect(r).toEqual({ total: 1, data: [{ codigo: 5, descricao: 'PHOLHA', layout: 'pholha' }] });
		const lista = chamadas.find((c) => /ORDER BY/.test(c.sql));
		expect(lista.sql).toMatch(/\(\(s\.DESCRICAO LIKE :palavra0\) OR s\.ID = :codigoTexto\)/);
		expect(lista.sql).toMatch(/ORDER BY s\.DESCRICAO ASC, s\.ID ASC/);
		expect(lista.repl).toEqual({ palavra0: '%5%', codigoTexto: 5 });
	});

	test('coluna de vencimentos/descontos, ordenada por ela', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY/, [{ codigo: 5, descricao: 'PHOLHA', col_vencimentos: '12' }]);
		const r = await sistemas.listar({ colunas: 'descricao,vencimentos', ordem: '[{"campo":"vencimentos","ordem":"desc"}]' });
		expect(r.data[0].col_vencimentos).toBe(12);
		const lista = chamadas.find((c) => /ORDER BY/.test(c.sql));
		expect(lista.sql).toMatch(/itens_planilhaholerit i WHERE i\.SISTEMA_FOLHA_ID = s\.ID\) col_vencimentos/);
		expect(lista.sql).toMatch(/ORDER BY col_vencimentos DESC/);
	});

	test('filtro avançado pelo layout usa a comparação binária do desktop; campo desconhecido é inválido', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 2 }]);
		expect(await sistemas.listar({ somente_total: '1', avancado: '{"op":"E","itens":[{"campo":"layout","operador":"em","valor":["nenhum"]}]}' })).toEqual({ total: 2 });
		const contagem = chamadas.find((c) => /COUNT\(\*\)/.test(c.sql));
		expect(contagem.sql).toMatch(/CASE BINARY UPPER\(TRIM\(s\.DESCRICAO\)\) WHEN 'DOMINIO'/);
		expect(contagem.sql).toMatch(/IN \('nenhum'\)/);
		await expect(sistemas.listar({ avancado: '{"op":"E","itens":[{"campo":"xyz","operador":"igual","valor":1}]}' }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('exclusão', () => {
	test('tudo ou nada: sistema com códigos nos vencimentos/descontos bloqueia todos', async () => {
		prepararSistemas([SISTEMA(1, 'GERASOFT'), SISTEMA(2, 'PHOLHA', 34)]);
		await expect(sistemas.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [{ codigo: 2, nome: 'PHOLHA', usos: ['34 vencimentos/descontos'] }] },
		});
		expect(chamadas.some((c) => /DELETE/.test(c.sql))).toBe(false);
	});

	test('sem uso exclui e devolve os registros para o log', async () => {
		prepararSistemas([SISTEMA(1, 'GERASOFT')]);
		expect((await sistemas.excluir('1')).map((s) => s.descricao)).toEqual(['GERASOFT']);
		expect(chamadas.find((c) => /DELETE FROM sistema_folha/.test(c.sql)).repl).toEqual({ codigos: [1] });
	});

	test('código inexistente ou vazio não exclui nada', async () => {
		prepararSistemas([SISTEMA(1, 'GERASOFT')]);
		await expect(sistemas.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		await expect(sistemas.excluir('abc')).rejects.toMatchObject({ tipo: 'invalido' });
		expect(chamadas.some((c) => /DELETE/.test(c.sql))).toBe(false);
	});
});

describe('banco sem as tabelas', () => {
	test('sem sistema_folha: aviso claro', async () => {
		quando(/SHOW TABLES LIKE 'sistema_folha'/, []);
		await expect(sistemas.listar({})).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('sem itens_planilhaholerit: a contagem vira 0 e a exclusão não confere uso', async () => {
		quando(/SHOW TABLES LIKE 'itens_planilhaholerit'/, []);
		prepararSistemas([SISTEMA(1, 'GERASOFT')]);
		await sistemas.excluir('1');
		expect(chamadas.some((c) => /FROM itens_planilhaholerit/.test(c.sql))).toBe(false);
		expect(chamadas.find((c) => /WHERE s\.ID = :codigo/.test(c.sql)).sql).toMatch(/, 0 vencimentos/);
	});
});

describe('controller: permissões e respostas', () => {
	test('incluir sem a 139.02 responde 403 com o caminho e não grava', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.create({ body: { descricao: 'PHOLHA' }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('139.02');
		expect(res.corpo.message).toMatch(/Holerites &gt; 139 - Vencimentos\/descontos/);
		expect(chamadas.some((c) => /INSERT/.test(c.sql))).toBe(false);
	});

	test('excluir com a 139.04 registra a auditoria; em uso responde 409', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '139.04');
		prepararSistemas([SISTEMA(1, 'GERASOFT'), SISTEMA(2, 'PHOLHA', 1)]);
		let res = resposta();
		await controller.delete({ params: { id: '1' }, userId: 1 }, res);
		expect(res.corpo.message).toBe('Sistema GERASOFT excluído.');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'sistema_folha', acao: 'E', registroId: 1 }));
		res = resposta();
		await controller.delete({ params: { id: '2' }, userId: 1 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados[0].usos).toEqual(['1 vencimento/desconto']);
	});

	test('consulta não pede permissão', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		const res = resposta();
		await controller.index({ query: {} }, res);
		expect(res.corpo).toEqual({ total: 0, data: [] });
		expect(helper.verificarPermissao).not.toHaveBeenCalled();
	});
});
