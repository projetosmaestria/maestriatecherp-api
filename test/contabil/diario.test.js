/*
 * Testes de Contábil > Relatório diário (services/contabil/diario.js e controllers/contabil/diario.js), sem banco:
 * filtros (os do razão), período pela competência do lote e/ou pelas datas, empresa e empresas liberadas, conta e busca,
 * ordem do livro (empresa, data, lote e lançamento), lotes sem lançamento fora, página com limite, histórico do
 * lançamento (ou o padrão, ou o do lote), conta fora do plano, competência ainda não encerrada (livro provisório),
 * exportação com limite e o cabeçalho das empresas, e a permissão 165.01.
 * Rodar: npx jest test/contabil/diario
 */
const mockEstado = { executados: [], liberadas: null, exigir: 'N', permissoes: new Set(['165.01']) };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async (req, coluna) => (mockEstado.liberadas ? ` AND ${coluna} IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (nome) => `demo_${nome}`, prefixo: () => 'demo' }));

const principal = require('../../databases/sq_principal');
const diario = require('../../services/contabil/diario');
const controller = require('../../controllers/contabil/diario');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const req = { userId: 1 };
const EMPRESAS = {
	1: { nome: 'Empresa Demo', razao_social: 'Empresa Demonstração Ltda', cnpj: '11222333000181' },
	2: { nome: 'Filial Sul', razao_social: 'Filial Sul Ltda', cnpj: '' },
};
const PLANO = [{ codigo: 9102, cod_contabil: '1.1.01.002', nome: 'Banco conta movimento', tipo: 'A', natureza: 'D', ana_sin: 'A' }];

/** Banco simulado: `totais` da contagem e `lancamentos` da página (já na forma da consulta). */
function responder({ totais = { quantidade: 0, soma: 0, abertos: 0, empresas: 0 }, lancamentos = [] } = {}) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const t = espaco(sql);
		const r = opcoes.replacements || {};
		mockEstado.executados.push({ sql: t, replacements: r });
		if (/SELECT EXIGIR_EMPRESA e FROM parametros/.test(t)) return [{ e: mockEstado.exigir }];
		if (/FROM empresas e WHERE e\.FILIAL = :filial/.test(t)) return EMPRESAS[r.filial] ? [{ filial: r.filial, nome: EMPRESAS[r.filial].nome }] : [];
		if (/FROM empresas e WHERE e\.FILIAL IN \(:lista\)/.test(t)) return r.lista.filter((f) => EMPRESAS[f]).map((f) => ({ filial: f, ...EMPRESAS[f] }));
		if (/FROM plano_contabil WHERE CODIGO IN/.test(t)) return PLANO.filter((c) => r.lista.includes(c.codigo));
		if (/FROM plano_financeiro WHERE CODIGO IN/.test(t)) return [];
		if (/SELECT COUNT\(\*\) quantidade/.test(t)) return [totais];
		if (/ORDER BY lo\.FILIAL, lo\.DATA_LANCAMENTO, lo\.ID_LOTE, m\.ID_MVTO/.test(t)) return lancamentos;
		if (/MAX\(EXERCICIO \* 100 \+ COMPETENCIA\) c FROM contabil_competencia/.test(t)) return [{ c: 202609 }];
		return [];
	});
}
const sqls = (re) => mockEstado.executados.filter((e) => re.test(e.sql));
const LINHA = {
	numero: 10, filial: 1, lote: 5, data_lancamento: '2026-03-05', exercicio: 2026, mes: 3,
	debito: 9102, debito_contabil: '1.1.01.002', debito_nome: 'Banco conta movimento',
	credito: 9106, credito_contabil: '3.2.01.001', credito_nome: 'Receita de aluguéis',
	valor: '1500.10', complemento: 'Aluguel de março', historico_padrao: 'Recebimento', historico_lote: 'Lote do receber', documento: 'NF 12', aberta: 'N',
};

async function erroDe(promessa) {
	try {
		await promessa;
	} catch (e) {
		return e;
	}
	throw new Error('esperava erro');
}

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

beforeEach(() => {
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.exigir = 'N';
	mockEstado.permissoes = new Set(['165.01']);
	principal.query.mockReset();
	responder();
});

describe('filtros', () => {
	test('os mesmos do razão: lista todos os problemas de uma vez', async () => {
		mockEstado.exigir = 'S';
		const erro = await erroDe(diario.lerFiltros(req, { competencia: '13/2026', data_inicial: '2026-03-10', data_final: '2026-03-01', conta: '777' }));
		expect(erro.tipo).toBe('invalido');
		expect(erro.detalhes.erros).toEqual([
			'Selecione a empresa (o parâmetro "Exigir a empresa nos cadastros" está ligado).',
			'Informe a competência no formato mês/ano (ex.: 03/2026).',
			'A data inicial não pode ser maior que a data final.',
			'A conta 777 não existe no plano de contas.',
		]);
	});

	test('empresa não liberada ao usuário; sem "Exigir a empresa", vazio vale todas as liberadas', async () => {
		mockEstado.liberadas = [2];
		const erro = await erroDe(diario.lerFiltros(req, { filial: '1', competencia: '2026-03' }));
		expect(erro.message).toMatch(/A empresa 1 não está liberada para você/);
		const f = await diario.lerFiltros(req, { competencia: '2026-03' });
		expect(f.filial).toBe(0);
	});
});

describe('consulta', () => {
	test('período pela competência do lote, pelas datas ou pelos dois; empresa, liberadas, conta e busca', async () => {
		mockEstado.liberadas = [1, 2];
		const f = await diario.lerFiltros(req, { filial: '1', competencia: '2026-03', data_inicial: '2026-03-01', data_final: '2026-03-15', conta: '9102', texto: 'aluguel' });
		const c = await diario.condicao(req, f);
		const sql = espaco(c.sql);
		expect(sql).toContain('m.ID_MVTO <> 0');
		expect(sql).toContain('lo.EXERCICIO = :per_ano AND lo.COMPETENCIA = :per_mes AND lo.DATA_LANCAMENTO BETWEEN :per_ini AND :per_fim');
		expect(sql).toContain('lo.FILIAL = :emp_filial');
		expect(sql).toContain('(m.LIG_ID_DEBITO = :conta OR m.LIG_ID_CREDITO = :conta)');
		expect(sql).toContain('m.HISTORICO LIKE :busca_texto');
		expect(sql).toMatch(/AND lo\.FILIAL IN \(1,2\)$/);
		expect(c.repl).toMatchObject({ per_ano: 2026, per_mes: 3, per_ini: '2026-03-01', per_fim: '2026-03-15', emp_filial: 1, conta: 9102, busca_texto: '%aluguel%' });

		const valor = await diario.condicao(req, await diario.lerFiltros(req, { competencia: '2026-03', texto: '1.500,10' }));
		expect(valor.sql).toContain('m.VALOR = :busca_valor');
		expect(valor.repl.busca_valor).toBe(1500.1);
		expect(valor.sql).not.toContain(':emp_filial');
	});

	test('página na ordem do livro, só lotes com lançamento, com os totais e o histórico do lançamento', async () => {
		responder({
			totais: { quantidade: 3, soma: '4500.30', abertos: 1, empresas: 1 },
			lancamentos: [
				LINHA,
				{ ...LINHA, numero: 11, complemento: '', historico_padrao: 'Recebimento', credito: 0, credito_contabil: null, credito_nome: null, aberta: 'S' },
				{ ...LINHA, numero: 12, complemento: null, historico_padrao: null, debito: 555, debito_contabil: null, debito_nome: null },
			],
		});
		const r = await diario.listar(req, { filial: '1', competencia: '2026-03', limit: '2000', offset: '100' });
		const pagina = sqls(/ORDER BY lo\.FILIAL/)[0].sql;
		expect(pagina).toMatch(/FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo\.ID_LOTE = m\.LIG_ID_LOTE/);
		expect(pagina).toMatch(/ORDER BY lo\.FILIAL, lo\.DATA_LANCAMENTO, lo\.ID_LOTE, m\.ID_MVTO LIMIT 500 OFFSET 100$/);
		expect(r).toMatchObject({ total: 3, soma: 4500.3, abertos: 1, quantidade_empresas: 1, periodo_texto: 'Competência 03/2026', empresa: { filial: 1, nome: 'Empresa Demo' } });
		expect(r.data[0]).toEqual({
			numero: 10, lote: 5, filial: 1, empresa_nome: 'Empresa Demo', data_lancamento: '2026-03-05', competencia: '03/2026',
			debito: { codigo: 9102, cod_contabil: '1.1.01.002', nome: 'Banco conta movimento' },
			credito: { codigo: 9106, cod_contabil: '3.2.01.001', nome: 'Receita de aluguéis' },
			historico: 'Aluguel de março', documento: 'NF 12', valor: 1500.1, aberta: false,
		});
		expect(r.data[1]).toMatchObject({ historico: 'Recebimento', credito: { codigo: 0, cod_contabil: '', nome: 'Sem conta' }, aberta: true });
		expect(r.data[2]).toMatchObject({ historico: 'Lote do receber', debito: { codigo: 555, cod_contabil: '', nome: 'Conta 555 (não está no plano de contas)' } });
	});

	test('sem lançamentos não lê a página; página padrão de 50', async () => {
		const vazio = await diario.listar(req, { competencia: '2026-03' });
		expect(vazio).toMatchObject({ total: 0, soma: 0, data: [] });
		expect(sqls(/ORDER BY lo\.FILIAL/)).toHaveLength(0);

		responder({ totais: { quantidade: 1, soma: 10, abertos: 0, empresas: 1 }, lancamentos: [LINHA] });
		await diario.listar(req, { competencia: '2026-03' });
		expect(sqls(/ORDER BY lo\.FILIAL/)[0].sql).toMatch(/LIMIT 50 OFFSET 0$/);
	});

	test('competência aberta: conta os lançamentos de competência do lote ainda não encerrada na empresa', async () => {
		responder({ totais: { quantidade: 1, soma: 10, abertos: 1, empresas: 1 }, lancamentos: [LINHA] });
		await diario.listar(req, { competencia: '2026-03' });
		const total = sqls(/SELECT COUNT\(\*\) quantidade/)[0].sql;
		expect(total).toContain("NOT EXISTS (SELECT 1 FROM contabil_competencia cc WHERE cc.FILIAL = lo.FILIAL AND cc.EXERCICIO = lo.EXERCICIO AND cc.COMPETENCIA = lo.COMPETENCIA AND cc.STATUS = 'E')");
	});
});

describe('exportação (completo)', () => {
	test('todos os lançamentos, sem página, com a razão social e o CNPJ de cada empresa', async () => {
		responder({ totais: { quantidade: 2, soma: 3000.2, abertos: 0, empresas: 2 }, lancamentos: [LINHA, { ...LINHA, numero: 20, filial: 2 }] });
		const r = await diario.completo(req, { competencia: '2026-03' });
		expect(sqls(/ORDER BY lo\.FILIAL/)[0].sql).toMatch(/m\.ID_MVTO$/);
		expect(r.empresas).toEqual([
			{ filial: 1, nome: 'Empresa Demo', razao_social: 'Empresa Demonstração Ltda', cnpj: '11222333000181' },
			{ filial: 2, nome: 'Filial Sul', razao_social: 'Filial Sul Ltda', cnpj: '' },
		]);
		expect(r.data.map((l) => [l.numero, l.empresa_nome])).toEqual([[10, 'Empresa Demo'], [20, 'Filial Sul']]);
	});

	test('sem lançamentos, a empresa do filtro vai no cabeçalho do livro', async () => {
		const r = await diario.completo(req, { filial: '1', competencia: '2026-03' });
		expect(r.data).toEqual([]);
		expect(r.empresas).toEqual([{ filial: 1, nome: 'Empresa Demo', razao_social: 'Empresa Demonstração Ltda', cnpj: '11222333000181' }]);
		expect(sqls(/ORDER BY lo\.FILIAL/)).toHaveLength(0);
	});

	test('acima do limite responde 422 sem ler os lançamentos', async () => {
		responder({ totais: { quantidade: 30, soma: 1, abertos: 0, empresas: 1 } });
		const erro = await erroDe(diario.completo(req, { filial: '1', competencia: '2026-03', limite: '10' }));
		expect(erro.message).toMatch(/tem 30 lançamentos; este formato sai com até 10 por vez/);
		expect(sqls(/ORDER BY lo\.FILIAL/)).toHaveLength(0);
	});
});

describe('controller e permissão', () => {
	test('sem a 165.01 responde 403 com o caminho', async () => {
		mockEstado.permissoes = new Set();
		const res = resposta();
		await controller.index({ ...req, query: { filial: '1', competencia: '2026-03' } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('165 - Relatório Diário &gt; Marcar Visualizar (165.01)');
		expect(sqls(/SELECT COUNT/)).toHaveLength(0);
	});

	test('filtros inválidos respondem 422 com a lista; opções sem as ordens do razão', async () => {
		const res = resposta();
		await controller.index({ ...req, query: { filial: '1' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Informe a competência ou o período (data inicial e final).']);

		const ok = resposta();
		await controller.opcoes({ ...req, query: {} }, ok);
		expect(ok.statusCode).toBe(200);
		expect(Object.keys(ok.corpo).sort()).toEqual(['competencia_inicial', 'empresas', 'exigir_empresa', 'filial_inicial', 'hoje']);
	});
});
