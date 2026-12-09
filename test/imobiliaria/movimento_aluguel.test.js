/*
 * Testes do Movimento de aluguel por período (services/imobiliaria/movimento_aluguel.js e o controller), sem banco:
 *   - filtros do desktop: período pelo vencimento inicial da ordem (obrigatório, 422), empresa, liberadas, proprietário,
 *     locatário, imóvel e serviço (que vale também para os valores);
 *   - uma linha por ordem × locação × imóvel × proprietário, com os totais do DetailData1 (bruto, desconto e locação das
 *     parcelas, I.R., taxa e outros) e a ordem do relatório;
 *   - prévia (lançamentos e títulos sem repetir), relatório com os lançamentos sem a taxa e os documentos gerados;
 *   - planilha anual: período de um ano, meses pelo vencimento final, parcelas do mesmo mês somadas, outros com crédito
 *     somando e débito subtraindo; 403 sem 457.01.
 * Rodar: npx jest test/imobiliaria/movimento_aluguel
 */
const mockEstado = { regras: [], consultas: [] };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', config: () => '0' }));

const mockPermissoes = new Set(['457.01']);
const mockFiliais = { lista: null };
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockFiliais.lista),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async () => true),
}));

const principal = require('../../databases/sq_principal');
const servico = require('../../services/imobiliaria/movimento_aluguel');
const controller = require('../../controllers/imobiliaria/movimento_aluguel');
const filtros = require('../../controllers/imobiliaria/movimento_aluguel_filtros');

const quando = (padrao, resposta) => mockEstado.regras.unshift([padrao, resposta]);
const espaco = (s) => s.replace(/\s+/g, ' ').trim();
beforeEach(() => {
	mockEstado.regras = [];
	mockEstado.consultas = [];
	mockPermissoes.clear();
	mockPermissoes.add('457.01');
	mockFiliais.lista = null;
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const repl = opcoes.replacements || {};
		mockEstado.consultas.push({ sql: espaco(sql), repl });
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
const JANEIRO = { data_inicio: '2025-01-01', data_fim: '2025-01-31' };

const linha = (x = {}) => ({
	filial: 1, empresa_nome: 'Comercial Exemplo', proprietario: 3, ordem: 50, locacao: 81, imovel: 100, tipo_imovel: 'B', imoveis_agrupados: 'Loja Demo 503',
	locatario: 12, ordem_descricao: 'Aluguéis 01/2025', vencimento_inicial: '2025-01-01', vencimento_final: '2025-01-31', situacao_ordem: 'P',
	imovel_nome: 'Loja Demo 503', locatario_razao: 'Mercado Exemplo Ltda', proprietario_razao: 'Tintas Aurora Ltda',
	bruto: 9000, desconto: 225, parcela: 8775, ir: 312.4, taxa: 427.5, outros: 850, decimo: 0, lancamentos: 4, ...x,
});
const consultaDe = (re) => mockEstado.consultas.find((c) => re.test(c.sql));
const totais = () => consultaDe(/COUNT\(\*\) total/);
const listagem = () => consultaDe(/ORDER BY X\.|ORDER BY O\.|ORDER BY F\.|ORDER BY C\.|ORDER BY imovel_nome/);

describe('filtros e totais da linha', () => {
	test('período obrigatório e em ordem (422)', async () => {
		await expect(servico.listar({})).rejects.toMatchObject({ tipo: 'invalido', message: 'Informe a data inicial e a data final.' });
		await expect(servico.listar({ data_inicio: '2025-02-01', data_fim: '2025-01-01' })).rejects.toMatchObject({ tipo: 'invalido' });
		const res = resposta();
		await controller.index(req({ query: {} }), res);
		expect(res.statusCode).toBe(422);
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('uma linha por empresa × proprietário × ordem × locação × imóvel, ordens pelo vencimento inicial, mesma empresa da locação', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 0 }]);
		await servico.listar(JANEIRO);
		const { sql, repl } = totais();
		expect(sql).toContain('A.LIG_ID_FILIAL = O.LIG_ID_FILIAL');
		expect(sql).toContain('O.VENCIMENTO_INICIAL BETWEEN :inicio AND :fim');
		expect(sql).not.toContain('O.VENCIMENTO_FINAL BETWEEN');
		expect(sql).toContain('GROUP BY O.LIG_ID_FILIAL, COALESCE(M.LIG_ID_PROPRIETARIO, 0), M.LIG_ID_ORDEM, M.LIG_ID_LOCACAO, M.LIG_ID_IMOVEL');
		expect(repl).toMatchObject({ inicio: '2025-01-01', fim: '2025-01-31' });
	});

	test('totais da linha como o DetailData1 (parcela, bruto, desconto, I.R., taxa e outros)', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 0 }]);
		await servico.listar(JANEIRO);
		const { sql } = totais();
		expect(sql).toContain("SUM(IF(M.TIPO_LANCAMENTO = 'P', COALESCE(M.VALOR_ALUGUEL, 0), 0)) bruto");
		expect(sql).toContain("SUM(IF(M.TIPO_LANCAMENTO = 'P', COALESCE(M.VALOR_DESCONTO, 0), 0)) desconto");
		expect(sql).toContain("SUM(IF(M.TIPO_LANCAMENTO = 'P', COALESCE(M.VALOR, 0), 0)) parcela");
		expect(sql).toContain("SUM(IF(M.TIPO_LANCAMENTO = 'IR', COALESCE(M.VALOR, 0), 0)) ir");
		expect(sql).toContain("SUM(IF(M.TIPO_LANCAMENTO = 'X', COALESCE(M.VALOR, 0), 0)) taxa");
		expect(sql).toContain("SUM(IF(M.TIPO_LANCAMENTO NOT IN ('P', 'IR', 'X'), COALESCE(M.VALOR, 0), 0)) outros");
	});

	test('empresa, proprietário, locatário, imóvel e serviço; empresas liberadas', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 0 }]);
		await servico.listar({ ...JANEIRO, filial: '1', proprietario: '3', locatario: '12', imovel: '100', servico: '8', somente_total: '1' }, { acesso: { filiais: [1, 2] } });
		const { sql, repl } = totais();
		for (const trecho of ['O.LIG_ID_FILIAL IN (1,2)', 'O.LIG_ID_FILIAL = :filial', 'M.LIG_ID_PROPRIETARIO = :proprietario', 'A.LIG_ID_LOCATARIO = :locatario',
			'M.LIG_ID_IMOVEL = :imovel', 'M.LIG_ID_SERVICO = :servico']) expect(sql).toContain(trecho);
		expect(repl).toMatchObject({ filial: 1, proprietario: 3, locatario: 12, imovel: 100, servico: 8 });
		mockEstado.consultas = [];
		await servico.listar({ ...JANEIRO, somente_total: '1' }, { acesso: { filiais: [] } });
		expect(totais().sql).toContain('1 = 0');
	});

	test('linhas normalizadas com a chave, os totais gerais e a ordem do relatório', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 1, ordens: 1, proprietarios: 1, bruto: 9000, desconto: 225, parcela: 8775, ir: 312.4, taxa: 427.5, outros: 850 }]);
		quando(/ORDER BY/, [linha()]);
		const r = await servico.listar(JANEIRO);
		expect(listagem().sql).toContain('ORDER BY X.filial, F.RAZAO_SOCIAL, X.proprietario, X.imoveis_agrupados, X.ordem, X.locacao, X.imovel');
		expect(r.totais).toMatchObject({ bruto: 9000, parcela: 8775, ir: 312.4, taxa: 427.5, outros: 850 });
		expect(r.data[0]).toMatchObject({ chave: '50-81-100-3', id: '50-81-100-3', situacao_ordem_texto: 'Prévia', proprietario_nome: 'Tintas Aurora Ltda', parcela: 8775 });
	});

	test('busca numérica, selecionados pela chave, filtro avançado e ordem da grid', async () => {
		await servico.listar({ ...JANEIRO, texto: '50', ids: '50-81-100-3,xx,51-82-101-1', ordem: JSON.stringify([{ campo: 'parcela', ordem: 'desc' }]),
			avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'ir', operador: 'maior', valor: 0 }] }) });
		const { sql, repl } = listagem();
		expect(sql).toContain('X.ordem = :numero');
		expect(sql).toContain('(X.ordem = 50 AND X.locacao = 81 AND X.imovel = 100 AND X.proprietario = 3) OR (X.ordem = 51 AND X.locacao = 82 AND X.imovel = 101 AND X.proprietario = 1)');
		expect(sql).toContain('COALESCE(X.ir, 0) >');
		expect(sql).toContain('ORDER BY X.parcela DESC, X.filial');
		expect(repl.numero).toBe(50);
		await expect(servico.listar({ ...JANEIRO, avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nada', operador: 'igual', valor: 1 }] }) }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('catálogos alinhados: toda coluna com "dado" existe na linha normalizada', async () => {
		quando(/ORDER BY/, [linha()]);
		const r = await servico.listar(JANEIRO);
		for (const [chave, c] of Object.entries(filtros.colunas())) {
			if (c.dado) expect([chave, Object.prototype.hasOwnProperty.call(r.data[0], c.dado)]).toEqual([chave, true]);
		}
	});
});

describe('prévia e relatório', () => {
	const lancamentos = [
		{ id: 1, ordem: 50, locacao: 81, imovel: 100, proprietario: 3, servico: 1, servico_nome: 'Aluguel', tipo: 'P', deb_cre: 'C', parcela: 17, valor: 4500, valor_aluguel: 4500, valor_desconto: 0 },
		{ id: 2, ordem: 50, locacao: 81, imovel: 100, proprietario: 3, servico: 1, servico_nome: 'Aluguel', tipo: 'P', deb_cre: 'C', parcela: 18, valor: 4275, valor_aluguel: 4500, valor_desconto: 225 },
		{ id: 3, ordem: 50, locacao: 81, imovel: 100, proprietario: 3, servico: 2, servico_nome: 'Taxa', tipo: 'X', deb_cre: 'D', parcela: 18, valor: 427.5 },
		{ id: 9, ordem: 50, locacao: 82, imovel: 101, proprietario: 1, servico: 1, tipo: 'P', deb_cre: 'C', parcela: 41, valor: 5795, valor_aluguel: 6100, valor_desconto: 305 },
	];
	const titulos = [
		{ ordem: 50, locacao: 81, imovel: 100, proprietario: 3, codigo: 700, filial: 1, documento: 'DEMO-MOV-081/17', valor: 4500, valor_pago: 0 },
		{ ordem: 50, locacao: 81, imovel: 100, proprietario: 3, codigo: 701, filial: 1, documento: 'DEMO-MOV-081/18', valor: 4812.6, valor_pago: 4812.6 },
	];

	test('prévia: lançamentos da linha (inclusive a taxa) e títulos sem repetir; sem período', async () => {
		quando(/FROM \(SELECT O\.LIG_ID_FILIAL filial/, [linha()]);
		quando(/FROM mvto_locacoes M\s+LEFT JOIN dp_publico\.cad_serv D/, lancamentos);
		quando(/JOIN locacao_ct_receb b/, titulos);
		const res = resposta();
		await controller.resumo(req({ params: { id: '50-81-100-3' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.lancamentos.map((l) => [l.id, l.tipo_texto, l.valor_liquido])).toEqual([[1, 'Parcela', 4500], [2, 'Parcela', 4275], [3, 'Taxa adm.', 427.5]]);
		expect(res.corpo.titulos.map((t) => [t.documento, t.pago])).toEqual([['DEMO-MOV-081/17', 'N'], ['DEMO-MOV-081/18', 'S']]);
		const interna = consultaDe(/FROM \(SELECT O\.LIG_ID_FILIAL filial/);
		expect(interna.sql).not.toContain('BETWEEN');
		expect(interna.repl).toMatchObject({ cOrdem: 50, cLocacao: 81, cImovel: 100, cProprietario: 3 });
		const sqlTitulos = consultaDe(/JOIN locacao_ct_receb b/).sql;
		expect(sqlTitulos).toContain("a.TIPO_LANCAMENTO NOT IN ('X', 'IR')");
		expect(sqlTitulos).toContain("b.BAIXA_PARCIAL = 'N'");
		expect(sqlTitulos).toContain('R.CODIGO');
		expect(sqlTitulos).toMatch(/GROUP BY .*R\.CODIGO/);
	});

	test('prévia com chave inválida ou de empresa não liberada: 404', async () => {
		let res = resposta();
		await controller.resumo(req({ params: { id: 'abc' } }), res);
		expect(res.statusCode).toBe(404);
		mockFiliais.lista = [2];
		res = resposta();
		await controller.resumo(req({ params: { id: '50-81-100-3' } }), res);
		expect(res.statusCode).toBe(404);
		expect(consultaDe(/FROM \(SELECT O\.LIG_ID_FILIAL filial/).sql).toContain('O.LIG_ID_FILIAL IN (2)');
	});

	test('relatório: lançamentos sem a taxa e só do serviço do filtro, com os documentos gerados', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY X\./, [linha()]);
		quando(/FROM mvto_locacoes M\s+LEFT JOIN dp_publico\.cad_serv D/, lancamentos.filter((l) => l.tipo !== 'X'));
		quando(/JOIN locacao_ct_receb b/, titulos);
		const r = await servico.relatorio({ ...JANEIRO, servico: '1', ordem: JSON.stringify([{ campo: 'parcela', ordem: 'desc' }]) });
		const sqlLanc = consultaDe(/LEFT JOIN dp_publico\.cad_serv D/);
		expect(sqlLanc.sql).toContain("M.TIPO_LANCAMENTO <> 'X'");
		expect(sqlLanc.sql).toContain('M.LIG_ID_SERVICO = :servico');
		expect(sqlLanc.repl.servico).toBe(1);
		// O relatório usa sempre a ordem do desktop
		expect(listagem().sql).not.toContain('X.parcela DESC');
		expect(r.data[0].lancamentos.map((l) => l.id)).toEqual([1, 2]);
		expect(r.data[0].documentos).toEqual(['DEMO-MOV-081/17', 'DEMO-MOV-081/18']);
	});
});

describe('planilha anual', () => {
	test('período de um ano só (422) e as duas datas da ordem no período', async () => {
		await expect(servico.planilhaAnual({ data_inicio: '2025-12-01', data_fim: '2026-01-31' }))
			.rejects.toMatchObject({ tipo: 'invalido', message: 'A planilha mostra os meses de um ano: escolha um período dentro do mesmo ano.' });
		await servico.planilhaAnual({ data_inicio: '2025-01-01', data_fim: '2025-12-31', servico: '1' });
		const { sql } = mockEstado.consultas[0];
		expect(sql).toContain('O.VENCIMENTO_INICIAL BETWEEN :inicio AND :fim');
		expect(sql).toContain('O.VENCIMENTO_FINAL BETWEEN :inicio AND :fim');
		expect(sql).toContain('M.LIG_ID_SERVICO = :servico');
		expect(sql).toContain('GROUP BY O.LIG_ID_FILIAL, COALESCE(M.LIG_ID_PROPRIETARIO, 0), M.LIG_ID_LOCACAO, M.LIG_ID_IMOVEL, MONTH(O.VENCIMENTO_FINAL)');
		expect(sql).toContain("IF(M.DEB_CRE = 'C', COALESCE(M.VALOR, 0), IF(M.DEB_CRE = 'D', -COALESCE(M.VALOR, 0), 0))");
		expect(sql).toContain("M.TIPO_LANCAMENTO NOT IN ('P', 'X')");
	});

	test('uma linha por locação com os 12 meses; meses somados; ordem pelos imóveis agrupados', async () => {
		const base = { filial: 1, proprietario: 3, locacao: 81, imovel: 100, imoveis_agrupados: 'Loja Demo 503', locatario: 12, locatario_razao: 'Mercado Exemplo Ltda' };
		quando(/MONTH\(O\.VENCIMENTO_FINAL\)/, [
			{ ...base, mes: 1, aluguel: 9000, desconto: 225, outros: 537.6, liquido: 8775 },
			{ ...base, mes: 2, aluguel: 4500, desconto: 0, outros: 0, liquido: 4500 },
			{ ...base, proprietario: 1, locacao: 82, imovel: 101, imoveis_agrupados: 'Loja Demo 502', mes: 1, aluguel: 6100, desconto: 305, outros: 1240, liquido: 5795 },
		]);
		const r = await servico.planilhaAnual({ data_inicio: '2025-01-01', data_fim: '2025-12-31' });
		expect(r).toMatchObject({ ano: 2025, total: 2 });
		expect(r.data.map((l) => l.imoveis_agrupados)).toEqual(['Loja Demo 502', 'Loja Demo 503']);
		const loja503 = r.data[1];
		expect(loja503.meses).toHaveLength(12);
		expect(loja503.meses[0]).toEqual({ aluguel: 9000, desconto: 225, outros: 537.6, liquido: 8775 });
		expect(loja503.meses[1]).toEqual({ aluguel: 4500, desconto: 0, outros: 0, liquido: 4500 });
		expect(loja503.meses[11]).toEqual({ aluguel: 0, desconto: 0, outros: 0, liquido: 0 });
	});
});

describe('controller', () => {
	test('403 sem 457.01 com o caminho, em todas as ações', async () => {
		mockPermissoes.clear();
		for (const [acao, r] of [['index', req({ query: JANEIRO })], ['planilhaAnual', req({ query: JANEIRO })], ['relatorio', req({ query: JANEIRO })],
			['resumo', req({ params: { id: '50-81-100-3' } })], ['opcoes', req()], ['filtros', req()]]) {
			const res = resposta();
			await controller[acao](r, res);
			expect([acao, res.statusCode]).toEqual([acao, 403]);
			expect(res.corpo.message).toContain('457 - Gerenciais &gt; Marcar Acessar (457.01)');
		}
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('opções: o mês atual', async () => {
		quando(/FROM empresas/, [{ filial: 1, nome: 'Comercial Exemplo' }]);
		const res = resposta();
		await controller.opcoes(req(), res);
		const hoje = new Date();
		expect(res.corpo.data_inicio).toBe(`${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-01`);
		expect(res.corpo.empresas).toEqual([{ filial: 1, nome: 'Comercial Exemplo' }]);
	});
});
