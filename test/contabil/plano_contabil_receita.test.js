/*
 * Testes de Contábil > Plano contábil Receita Federal (services/contabil/plano_contabil_receita.js e
 * controllers/contabil/plano_contabil_receita.js), sem banco: busca rápida (código com ou sem pontos, orientações de
 * fora no modal de busca), formatação da conta (data zero do Delphi sem data, natureza, orientações resumidas),
 * filtros da listagem, filtro avançado inválido (422), conta não encontrada (404) e a conferência da conta da Receita
 * escolhida no plano financeiro (só analítica; vazio limpa).
 * Rodar: npx jest test/contabil/plano_contabil_receita
 */
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async () => []),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));

const principal = require('../../databases/sq_principal');
const servico = require('../../services/contabil/plano_contabil_receita');
const controller = require('../../controllers/contabil/plano_contabil_receita');
const filtros = require('../../controllers/contabil/plano_contabil_receita_filtros');

function resposta() {
	const res = { statusCode: 200 };
	res.status = jest.fn((c) => { res.statusCode = c; return res; });
	res.json = jest.fn((b) => { res.body = b; return res; });
	return res;
}
const req = (extra = {}) => ({ userId: 1, params: {}, query: {}, body: {}, ...extra });
const linha = (extra = {}) => ({
	id: 492, codigo: '3.01.01.07.01.18', descricao: '(-) Aluguéis', tipo: 'A', conta_superior: '3.01.01.07.01', nivel: 6, natureza: 4,
	orientacoes: null, dt_ini: '2015-01-01', dt_fim: null, superior_id: 478, superior_descricao: 'DESPESAS OPERACIONAIS', ...extra,
});

beforeEach(() => {
	principal.query.mockReset();
	principal.query.mockImplementation(async () => []);
});

describe('busca rápida', () => {
	test('código com ou sem pontos, descrição, orientações e conta superior', () => {
		const c = servico.condicaoTexto('30101');
		expect(c.sql).toMatch(/LIKE :busca_cod/);
		expect(c.sql).toMatch(/r\.ORIENTACOES LIKE/);
		expect(c.repl).toEqual({ busca_cod: '30101%', busca_parte: '%30101%', busca_digitos: '30101%' });
		expect(servico.condicaoTexto('  ')).toBeNull();
	});

	test('no modal de busca as orientações ficam de fora e o texto é escapado', () => {
		const c = servico.condicaoTexto('10%_a', { semOrientacoes: true });
		expect(c.sql).not.toMatch(/ORIENTACOES/);
		expect(c.repl.busca_parte).toBe('%10\\%\\_a%');
		expect(c.repl.busca_digitos).toBeUndefined();
	});
});

describe('formatação da conta', () => {
	test('natureza pelo nome, conta superior e sem data final', () => {
		const r = servico.formatar(linha());
		expect(r).toMatchObject({
			id: 492, codigo: '3.01.01.07.01.18', tipo: 'A', tipo_nome: 'Analítica', natureza: '4', natureza_nome: 'Resultado',
			superior: { id: 478, codigo: '3.01.01.07.01', descricao: 'DESPESAS OPERACIONAIS' }, dt_fim: null, orientacoes: '',
		});
		expect(r.superior_texto).toBe('3.01.01.07.01 DESPESAS OPERACIONAIS');
	});

	test('grupo sem superior e orientações longas resumidas em uma linha', () => {
		const longa = `Contas que registram\n${'x'.repeat(300)}`;
		const r = servico.formatar(linha({ tipo: 'S', conta_superior: '', superior_id: null, natureza: 9, orientacoes: longa }));
		expect(r).toMatchObject({ tipo_nome: 'Sintética', superior: null, superior_texto: '', natureza_nome: 'Não informada' });
		expect(r.orientacoes).toBe(longa);
		expect(r.orientacoes_resumo).toHaveLength(160);
		expect(r.orientacoes_resumo.endsWith('…')).toBe(true);
		expect(r.orientacoes_resumo).not.toMatch(/\n/);
	});
});

describe('listagem', () => {
	test('filtros rápidos, página e colunas calculadas só quando escolhidas', async () => {
		principal.query.mockImplementation(async (sql) => (/COUNT\(\*\) total/.test(sql) ? [{ total: 1 }] : [linha()]));
		const r = await servico.listar(req(), { tipo: 'A', natureza: '4', ligada: 'S', texto: 'alug', colunas: 'conta,plano_financeiro', limit: '25', offset: '50' }, { permitido: () => true });
		expect(r.total).toBe(1);
		expect(r.data[0].codigo).toBe('3.01.01.07.01.18');
		const [sqlLista, opcoes] = principal.query.mock.calls[1];
		expect(sqlLista).toMatch(/r\.TIPO = :tipo/);
		expect(sqlLista).toMatch(/r\.NATUREZA = :natureza/);
		expect(sqlLista).toMatch(/pf\.RECEITA_ID = r\.ID\), 'S', 'N'\) = 'S'/);
		expect(sqlLista).toMatch(/`col_plano_financeiro`/);
		expect(sqlLista).toMatch(/LIMIT 25 OFFSET 50/);
		expect(opcoes.replacements).toMatchObject({ tipo: 'A', natureza: 4 });
	});

	test('valores fora da lista são ignorados e somente_total não busca as linhas', async () => {
		principal.query.mockImplementation(async () => [{ total: 713 }]);
		const r = await servico.listar(req(), { tipo: 'X', natureza: '7', ligada: 'talvez', somente_total: '1' }, { permitido: () => true });
		expect(r).toEqual({ total: 713 });
		expect(principal.query).toHaveBeenCalledTimes(1);
		expect(principal.query.mock.calls[0][0]).not.toMatch(/:tipo|:natureza/);
	});

	test('filtro avançado inválido responde 422', async () => {
		const res = resposta();
		await controller.index(req({ query: { avancado: '{"op":"E","itens":[{"campo":"inexistente","operador":"igual","valor":1}]}' } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.body.erros).toHaveLength(1);
	});

	test('filtro avançado com natureza e ligação ao plano financeiro', async () => {
		principal.query.mockImplementation(async () => [{ total: 5 }]);
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'natureza', operador: 'em', valor: ['4'] }, { campo: 'ligada_financeiro', operador: 'nao' }] });
		const r = await servico.listar(req(), { avancado, somente_total: '1' }, { permitido: () => true });
		expect(r.total).toBe(5);
		expect(principal.query.mock.calls[0][0]).toMatch(/CAST\(r\.NATUREZA AS CHAR\)/);
	});
});

describe('leitura da conta', () => {
	test('404 quando a conta não existe', async () => {
		const res = resposta();
		await controller.read(req({ params: { id: '99999' } }), res);
		expect(res.statusCode).toBe(404);
		expect(res.body.message).toMatch(/não encontrada/);
	});

	test('caminho pelas contas superiores, subcontas e plano financeiro ligado', async () => {
		principal.query.mockImplementation(async (sql, opcoes = {}) => {
			if (/WHERE r\.ID = :id/.test(sql)) return [linha()];
			if (/CODIGO IN \(:prefixos\)/.test(sql)) return opcoes.replacements.prefixos.map((p, i) => ({ id: i + 1, codigo: p, descricao: `Grupo ${p}` }));
			if (/COUNT\(\*\) subcontas/.test(sql)) return [{ subcontas: 0 }];
			if (/COUNT\(\*\) ligadas/.test(sql)) return [{ ligadas: 1 }];
			if (/FROM plano_financeiro/.test(sql)) return [{ codigo: 22, cod_contabil: '03.02.001', nome: 'Aluguel', ativo: 'S' }];
			return [];
		});
		const res = resposta();
		await controller.read(req({ params: { id: '492' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.body.caminho.map((c) => c.codigo)).toEqual(['3', '3.01', '3.01.01', '3.01.01.07', '3.01.01.07.01']);
		expect(res.body.plano_financeiro).toEqual([{ codigo: 22, cod_contabil: '03.02.001', nome: 'Aluguel', ativo: 'S' }]);
		expect(res.body).toMatchObject({ subcontas: 0, qtd_financeiro: 1 });
	});
});

describe('conta da Receita no plano financeiro', () => {
	test('vazio, 0 ou null tiram a conta sem consultar o banco', async () => {
		for (const v of [null, '', 0, '0']) expect(await servico.validarContaReceita(v)).toEqual({ id: null, texto: '' });
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('conta sintética ou inexistente é recusada com a mensagem', async () => {
		principal.query.mockImplementationOnce(async () => [{ id: 1, codigo: '1', descricao: 'ATIVO', tipo: 'S' }]);
		expect((await servico.validarContaReceita(1)).problema).toMatch(/1 - ATIVO é sintética \(grupo\); escolha uma conta analítica/);
		expect((await servico.validarContaReceita(99999)).problema).toMatch(/\(99999\) não existe/);
		expect((await servico.validarContaReceita('abc')).problema).toMatch(/inválida/);
	});

	test('conta analítica é aceita com o texto do histórico', async () => {
		principal.query.mockImplementation(async () => [{ id: 492, codigo: '3.01.01.07.01.18', descricao: '(-) Aluguéis', tipo: 'A' }]);
		expect(await servico.validarContaReceita('492')).toEqual({ id: 492, texto: '3.01.01.07.01.18 - (-) Aluguéis' });
		expect(await servico.textoContaReceita(492)).toBe('3.01.01.07.01.18 - (-) Aluguéis');
		expect(await servico.textoContaReceita(0)).toBe('');
	});
});

describe('catálogos', () => {
	test('colunas e campos com tipos conhecidos e as padrão marcadas', () => {
		const colunas = filtros.colunas();
		expect(Object.entries(colunas).filter(([, c]) => c.padrao).map(([k]) => k)).toEqual(['conta', 'tipo', 'natureza', 'plano_financeiro']);
		expect(colunas.conta.fixa).toBe(true);
		const campos = filtros.campos();
		expect(Object.values(campos).every((c) => ['texto', 'numero', 'data', 'lista', 'sn'].includes(c.tipo))).toBe(true);
	});
});
