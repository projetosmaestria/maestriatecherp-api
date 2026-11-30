/*
 * Testes de Recebimentos por imóvel (services/imobiliaria/recebimento_imovel.js e o controller), sem banco:
 *   - filtros do desktop: período obrigatório e em ordem (422), tipo de data, empresa, imóvel, locatário, proprietário
 *     (da ligação ou do movimento), pagos/pendentes, situação do recebimento, tipo de loja e empresas liberadas;
 *   - "não repassados": aluguel a repassar sem lançamento DEFINITIVO de ordem de repasse gerado pelo título;
 *   - uma linha por título; agrupado por proprietário, uma por título e proprietário (o título de dois proprietários
 *     aparece nos dois grupos, com chave própria);
 *   - ordem do relatório (grupo pelo nome e pelo código, a data escolhida e o documento) e totais;
 *   - prévia: 404 fora das empresas liberadas, ligações ao movimento e repasses do título; 403 sem 457.01.
 * Rodar: npx jest test/imobiliaria/recebimento_imovel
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
const servico = require('../../services/imobiliaria/recebimento_imovel');
const controller = require('../../controllers/imobiliaria/recebimento_imovel');
const filtros = require('../../controllers/imobiliaria/recebimento_imovel_filtros');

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
const OUTUBRO = { tipo_data: 'pagamento', data_inicio: '2025-10-01', data_fim: '2025-10-31' };

const titulo = (x = {}) => ({
	codigo: 1197, proprietario: 2, proprietarios: 2, imovel: 138, locacao: 61, ordem_repasse: 19, tipo_adm: 'A', repassar: 'S', filial: 1, empresa_nome: 'Comercial Exemplo',
	documento: 'DEMO-REP-006', parcela: 1, num_bloqueto: '', locatario: 32, locatario_razao: 'Marina Costa Ribeiro', locatario_apelido: '', locatario_documento: '',
	proprietario_razao: 'Helena Prado Martins', proprietario_fantasia: '', imovel_nome: 'Sala Demo 603', valor: 3200, juros: 0, multa: 0, desconto: 0, valor_pago: 3200,
	data_lancamento: '2026-10-06', vencimento: '2026-10-21', data_pagamento: '2026-10-23', descontado: 'N', cartorio: 'N', caucao: 'N', perdido: 'N', repassado: 'S', ...x,
});
const consultaDe = (re) => mockEstado.consultas.find((c) => re.test(c.sql));
const listagem = () => consultaDe(/ORDER BY/);
const totais = () => consultaDe(/COUNT\(\*\) total/);

describe('filtros do desktop', () => {
	test('período obrigatório e em ordem (422)', async () => {
		await expect(servico.listar({})).rejects.toMatchObject({ tipo: 'invalido', message: 'Informe a data inicial e a data final.' });
		await expect(servico.listar({ data_inicio: '2025-10-31', data_fim: '2025-10-01' })).rejects.toMatchObject({ tipo: 'invalido' });
		const res = resposta();
		await controller.index(req({ query: { data_inicio: 'x' } }), res);
		expect(res.statusCode).toBe(422);
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('sem filtros: títulos de aluguel sem os de baixa parcial, do período pelo vencimento (padrão)', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 0 }]);
		await servico.listar({ data_inicio: '2025-10-01', data_fim: '2025-10-31' });
		const sql = totais().sql;
		expect(sql).toContain('JOIN locacao_ct_receb LR ON LR.LIG_CODIGO_CT_RECEB = R.CODIGO');
		expect(sql).toContain('JOIN mvto_locacoes M ON M.ID_CONTROLE = LR.LIG_ID_MVTO_LOCA');
		expect(sql).toContain("R.PARCIAL = 'N'");
		expect(sql).toContain('R.VENCIMENTO BETWEEN :inicio AND :fim');
		expect(sql).toContain('GROUP BY R.CODIGO) X');
		expect(sql).not.toContain("M.REPASSAR = 'S'");
		expect(totais().repl).toMatchObject({ inicio: '2025-10-01', fim: '2025-10-31' });
	});

	test('tipo de data, empresa, imóvel, locatário, proprietário (ligação ou movimento), pagos, situação e tipo de loja', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 0 }]);
		await servico.listar({ ...OUTUBRO, filial: '2', imovel: '138', locatario: '32', proprietario: '2', pagamento: 'pagos', situacao: 'cartorio', tipo_loja: 'administrada' });
		const { sql, repl } = totais();
		expect(sql).toContain('R.DATA_PGTO BETWEEN :inicio AND :fim');
		expect(sql).toContain('R.FILIAL = :filial');
		expect(sql).toContain('M.LIG_ID_IMOVEL = :imovel');
		expect(sql).toContain('R.CLIENTE = :locatario');
		expect(sql).toContain('(LR.LIG_ID_PROPRIETARIO = :proprietario OR M.LIG_ID_PROPRIETARIO = :proprietario)');
		expect(sql).toContain('R.VALOR_PAGO > 0');
		expect(sql).toContain('(R.CARTORIO > 0)');
		expect(sql).toContain('TP.TIPOADM = :tipoAdm');
		expect(repl).toMatchObject({ filial: 2, imovel: 138, locatario: 32, proprietario: 2, tipoAdm: 'A' });
	});

	test('pendentes, lançamento, loja própria e situações do recebimento', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 0 }]);
		await servico.listar({ ...OUTUBRO, tipo_data: 'lancamento', pagamento: 'pendentes', tipo_loja: 'propria', situacao: 'perdido' });
		expect(totais().sql).toContain('R.DATA_LANCAMENTO BETWEEN');
		expect(totais().sql).toContain('R.VALOR_PAGO = 0');
		expect(totais().sql).toContain('(R.INADIMPLENCIA > 0)');
		expect(totais().repl.tipoAdm).toBe('P');
		for (const [situacao, expr] of [['descontado', 'R.DATA_DESCONTO > 0'], ['caucao', 'R.CAUCAO > 0']]) {
			mockEstado.consultas = [];
			await servico.listar({ ...OUTUBRO, situacao, somente_total: '1' });
			expect(totais().sql).toContain(expr);
		}
	});

	test('empresas liberadas: só as do usuário; sem nenhuma, nada', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 0 }]);
		await servico.listar({ ...OUTUBRO, somente_total: '1' }, { acesso: { filiais: [1, 3] } });
		expect(totais().sql).toContain('R.FILIAL IN (1,3)');
		mockEstado.consultas = [];
		await servico.listar({ ...OUTUBRO, somente_total: '1' }, { acesso: { filiais: [] } });
		expect(totais().sql).toContain('1 = 0');
	});
});

describe('não repassados', () => {
	test('aluguel a repassar sem lançamento definitivo de ordem de repasse gerado pelo título', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 1, titulos: 1, pagos: 1, valor: 2750, valor_pago: 2750 }]);
		quando(/ORDER BY/, [titulo({ codigo: 1201, documento: 'DEMO-REP-010', ordem_repasse: 0, repassado: 'N', proprietarios: 1 })]);
		const r = await servico.listar({ ...OUTUBRO, nao_repassados: 'S' });
		const sql = totais().sql;
		expect(sql).toContain("M.REPASSAR = 'S'");
		expect(sql).toContain("NOT EXISTS (SELECT 1 FROM mvto_contrato_adm MO WHERE MO.LIG_CODIGO_CT_RECEB_GERADOR = R.CODIGO AND MO.DEFINITIVO = 'S')");
		// A regra antiga (NOT IN das ordens não definitivas) não volta
		expect(sql).not.toMatch(/NOT IN/);
		expect(listagem().sql).toContain("M.REPASSAR = 'S'");
		expect(r.data[0]).toMatchObject({ codigo: 1201, repassado: 'N', ordem_repasse: 0 });
		expect(r.totais).toMatchObject({ titulos: 1, valor_pago: 2750 });
	});

	test('desmarcado: não filtra o repasse', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 0 }]);
		await servico.listar({ ...OUTUBRO, nao_repassados: 'N', somente_total: '1' });
		expect(totais().sql).not.toContain('MO.DEFINITIVO');
	});
});

describe('agrupamento e ordem', () => {
	test('sem agrupar: uma linha por título, com o proprietário da ligação (ou do movimento) e a quantidade de proprietários', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY/, [titulo()]);
		const r = await servico.listar(OUTUBRO);
		const sql = listagem().sql;
		expect(sql).toContain('MIN(COALESCE(NULLIF(LR.LIG_ID_PROPRIETARIO, 0), M.LIG_ID_PROPRIETARIO, 0)) proprietario');
		expect(sql).toContain("GROUP BY R.CODIGO) X");
		expect(sql).toContain('ORDER BY R.DATA_PGTO, R.DOCUMENTO, R.CODIGO');
		expect(r.data[0]).toMatchObject({ chave: '1197', proprietarios: 2, proprietario_nome: 'Helena Prado Martins', tipo_loja_texto: 'Administrada', pago: 'S' });
		expect(r.data[0].grupo).toBeUndefined();
	});

	test('por proprietário: o título de dois proprietários sai uma vez em cada grupo', async () => {
		quando(/COUNT\(\*\) total/, [{ total: 2, titulos: 1, valor: 6400, valor_pago: 6400 }]);
		quando(/ORDER BY/, [
			titulo({ proprietario: 1, proprietario_razao: 'Antônio Carlos Moreira' }),
			titulo({ proprietario: 2, proprietario_razao: 'Helena Prado Martins' }),
		]);
		const r = await servico.listar({ ...OUTUBRO, agrupar: 'proprietario', ordem_data: 'vencimento' });
		const sql = listagem().sql;
		expect(sql).toContain('GROUP BY R.CODIGO, COALESCE(NULLIF(LR.LIG_ID_PROPRIETARIO, 0), M.LIG_ID_PROPRIETARIO, 0)');
		// Grupo pelo nome e depois pelo código, a data escolhida e o documento
		expect(sql).toContain('ORDER BY F.RAZAO_SOCIAL, X.proprietario, R.VENCIMENTO, R.DOCUMENTO, R.CODIGO');
		expect(r.total).toBe(2);
		expect(r.totais.titulos).toBe(1);
		expect(r.data.map((l) => l.chave)).toEqual(['1197-1', '1197-2']);
		expect(r.data.map((l) => [l.grupo, l.grupo_nome])).toEqual([[1, 'Antônio Carlos Moreira'], [2, 'Helena Prado Martins']]);
		expect(r.agrupar).toBe('proprietario');
	});

	test('por imóvel e por locatário', async () => {
		quando(/ORDER BY/, [titulo()]);
		let r = await servico.listar({ ...OUTUBRO, agrupar: 'imovel', ordem_data: 'lancamento' });
		expect(listagem().sql).toContain('ORDER BY B.NUMERO, X.imovel, R.DATA_LANCAMENTO, R.DOCUMENTO');
		expect(r.data[0]).toMatchObject({ grupo: 138, grupo_nome: 'Sala Demo 603' });
		mockEstado.consultas = [];
		r = await servico.listar({ ...OUTUBRO, agrupar: 'locatario' });
		expect(listagem().sql).toContain('ORDER BY C.NOME, R.CLIENTE, R.DATA_PGTO, R.DOCUMENTO');
		expect(r.data[0]).toMatchObject({ grupo: 32, grupo_nome: 'Marina Costa Ribeiro' });
	});

	test('ordem pedida pela grid vem antes da do relatório; valor inválido cai no padrão', async () => {
		await servico.listar({ ...OUTUBRO, ordem: JSON.stringify([{ campo: 'valor_pago', ordem: 'desc' }]) });
		expect(listagem().sql).toContain('ORDER BY R.VALOR_PAGO DESC, R.DATA_PGTO');
		mockEstado.consultas = [];
		await servico.listar({ ...OUTUBRO, agrupar: 'xyz', ordem: '[{"campo":"; DROP"}]' });
		expect(listagem().sql).toContain('ORDER BY R.DATA_PGTO, R.DOCUMENTO, R.CODIGO');
	});
});

describe('busca, filtro avançado, colunas e selecionados', () => {
	test('texto numérico procura também código, locação e ordem; ids limitam aos selecionados', async () => {
		await servico.listar({ ...OUTUBRO, texto: '1197', ids: '1197,abc,1201' });
		const { sql, repl } = listagem();
		expect(sql).toContain('R.CODIGO = :numero');
		expect(sql).toContain('X.ordem = :numero');
		expect(sql).toContain('R.CODIGO IN (1197,1201)');
		expect(repl).toMatchObject({ texto: '%1197%', numero: 1197 });
	});

	test('filtro avançado com o catálogo; inválido = 422', async () => {
		await servico.listar({ ...OUTUBRO, avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'repassado', operador: 'nao' }, { campo: 'proprietarios', operador: 'maior', valor: 1 }] }) });
		expect(listagem().sql).toContain('MO.DEFINITIVO');
		expect(listagem().sql).toContain('COALESCE(X.proprietarios, 0) >');
		await expect(servico.listar({ ...OUTUBRO, avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('colunas com sql entram só quando escolhidas', async () => {
		await servico.listar({ ...OUTUBRO, colunas: 'titulo,juros_atualizado' });
		expect(listagem().sql).toContain('col_juros_atualizado');
		mockEstado.consultas = [];
		await servico.listar(OUTUBRO);
		expect(listagem().sql).not.toContain('col_juros_atualizado');
	});

	test('catálogos alinhados: toda coluna com "dado" existe na linha normalizada', async () => {
		quando(/ORDER BY/, [titulo()]);
		const r = await servico.listar(OUTUBRO);
		for (const [chave, c] of Object.entries(filtros.colunas())) {
			if (c.dado) expect([chave, Object.prototype.hasOwnProperty.call(r.data[0], c.dado)]).toEqual([chave, true]);
		}
		expect(Object.keys(filtros.campos())).toEqual(expect.arrayContaining(['repassado', 'repassar', 'tipo_loja', 'proprietario', 'imovel', 'pago']));
	});
});

describe('controller', () => {
	test('403 sem 457.01, com o caminho da permissão', async () => {
		mockPermissoes.clear();
		const res = resposta();
		await controller.index(req({ query: OUTUBRO }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('457 - Gerenciais &gt; Marcar Acessar (457.01)');
		expect(principal.query).not.toHaveBeenCalled();
		const res2 = resposta();
		await controller.filtros(req(), res2);
		expect(res2.statusCode).toBe(403);
	});

	test('listagem com as empresas liberadas do usuário', async () => {
		mockFiliais.lista = [2];
		quando(/COUNT\(\*\) total/, [{ total: 1, titulos: 1, valor: 100, juros: 1.5, multa: 2, desconto: 0.5, valor_pago: 103 }]);
		const res = resposta();
		await controller.index(req({ query: { ...OUTUBRO, somente_total: '1' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.totais).toMatchObject({ valor: 100, juros: 1.5, multa: 2, desconto: 0.5, valor_pago: 103 });
		expect(totais().sql).toContain('R.FILIAL IN (2)');
	});

	test('opções: o mês atual por vencimento', async () => {
		quando(/FROM empresas/, [{ filial: 1, nome: 'Comercial Exemplo' }]);
		const res = resposta();
		await controller.opcoes(req(), res);
		const hoje = new Date();
		expect(res.corpo.data_inicio).toBe(`${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-01`);
		expect(res.corpo.data_fim >= res.corpo.data_inicio).toBe(true);
		expect(res.corpo).toMatchObject({ tipo_data: 'vencimento', empresas: [{ filial: 1, nome: 'Comercial Exemplo' }] });
	});

	test('prévia: ligações ao movimento (dois proprietários) e repasses do título', async () => {
		quando(/FROM \(SELECT R\.CODIGO codigo/, [titulo()]);
		quando(/FROM locacao_ct_receb LR\s+JOIN mvto_locacoes M/, [
			{ id: 1, proprietario: 1, proprietario_razao: 'Antônio Carlos Moreira', locacao: 61, imovel: 138, imovel_nome: 'Sala Demo 603', tipo_lancamento: 'P', valor: 1600, situacao_repasse: 'F', ordem: 19, repassar: 'S' },
			{ id: 2, proprietario: 2, proprietario_razao: 'Helena Prado Martins', locacao: 61, imovel: 138, imovel_nome: 'Sala Demo 603', tipo_lancamento: 'P', valor: 1600, situacao_repasse: 'F', ordem: 19, repassar: 'S' },
		]);
		quando(/FROM mvto_contrato_adm MO WHERE MO\.LIG_CODIGO_CT_RECEB_GERADOR = :codigo/, [{ ordem: 19, definitivo: 'S', proprietario: 1, valor: 1600, lancamentos: 1 }]);
		const res = resposta();
		await controller.resumo(req({ params: { id: '1197' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ codigo: 1197, repassado: 'S', proprietarios: 2 });
		expect(res.corpo.vinculos.map((v) => [v.proprietario_nome, v.tipo_lancamento_texto, v.situacao_repasse_texto]))
			.toEqual([['Antônio Carlos Moreira', 'Aluguel', 'Repassado'], ['Helena Prado Martins', 'Aluguel', 'Repassado']]);
		expect(res.corpo.repasses[0]).toMatchObject({ ordem: 19, definitivo: 'S' });
		// A prévia não exige o período
		expect(consultaDe(/FROM \(SELECT R\.CODIGO codigo/).sql).not.toContain('BETWEEN');
	});

	test('prévia de título de empresa não liberada (ou que não é de aluguel): 404', async () => {
		mockFiliais.lista = [2];
		const res = resposta();
		await controller.resumo(req({ params: { id: '1197' } }), res);
		expect(res.statusCode).toBe(404);
		expect(consultaDe(/FROM \(SELECT R\.CODIGO codigo/).sql).toContain('R.FILIAL IN (2)');
	});
});
