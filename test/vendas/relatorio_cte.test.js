/*
 * Relatório CTE: filtros, condições do SQL, descrição dos filtros e totais por empresa (regras puras, sem banco).
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, message, detalhes) { super(message); this.status = status; this.detalhes = detalhes; } }
	return { ErroBaixa };
});
const regras = require('../../services/vendas/relatorio_cte/regras');
const catalogo = require('../../services/vendas/relatorio_cte/catalogo');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };

describe('filtros', () => {
	test('padrões: todas as empresas, tomador, todas as origens e situações', () => {
		expect(regras.normalizarFiltros({})).toEqual({ empresa: 0, de: '', ate: '', papel: 'tomador', cliente: 0, origem_tomador: 'todos', origem_cte: 'todos', situacoes: [], texto: '' });
	});
	test('valores inválidos voltam ao padrão; situações conhecidas sem repetição', () => {
		const f = regras.normalizarFiltros({ empresa: '-2', de: '2026-02-30', papel: 'x', cliente: 'abc', origem_tomador: 'y', origem_cte: 'externo', situacoes: 'A,C,X,A' });
		expect(f).toMatchObject({ empresa: 0, de: '', papel: 'tomador', cliente: 0, origem_tomador: 'todos', origem_cte: 'externo', situacoes: ['A', 'C'] });
	});
	test('data inicial depois da final: 422', () => {
		const e = falha(() => regras.normalizarFiltros({ de: '2026-03-01', ate: '2026-02-01' }));
		expect(e.status).toBe(422);
	});
});

describe('condições', () => {
	const sql = (q) => regras.condicoes(regras.normalizarFiltros(q), 'pri');
	test('empresa, período e cliente pelo papel escolhido (como o desktop)', () => {
		const c = sql({ empresa: 5, de: '2026-01-01', ate: '2026-01-31', papel: 'destinatario', cliente: 42 });
		expect(c.sql).toBe('c.ID_CTE <> 0 AND c.LIG_ID_FILIAL = :empresa AND c.DATA_EMISSAO >= :de AND c.DATA_EMISSAO <= :ate AND c.ID_DESTINATARIO_CLIENTE = :cliente');
		expect(c.params).toEqual({ empresa: 5, de: '2026-01-01', ate: '2026-01-31', cliente: 42 });
	});
	test('tomador interno/externo pelos dígitos do CPF/CNPJ; sem documento conta como externo', () => {
		expect(sql({ origem_tomador: 'interno' }).sql).toMatch(/COALESCE\(.*toma\.CPF.*<> '' AND .*= .*emit\.CPF.*, 0\) = 1$/);
		expect(sql({ origem_tomador: 'externo' }).sql).toMatch(/, 0\) = 0$/);
	});
	test('CT-e emitido no SAX (interno) ou importado do XML (externo) e situações', () => {
		expect(sql({ origem_cte: 'interno' }).params.importado).toBe('N');
		const c = sql({ origem_cte: 'externo', situacoes: 'A' });
		expect(c.params).toMatchObject({ importado: 'S', situacoes: ['A'] });
		expect(c.sql).toMatch(/c\.SITUACAO_CTE IN \(:situacoes\)/);
	});
	test('busca: número do CT-e ou da nota (documentos anexos) e nomes', () => {
		const c = sql({ texto: '1234 silva' });
		expect(c.sql).toMatch(/c\.NUMERO_CTE = :n0 OR EXISTS \(SELECT 1 FROM pri\.cte_documentos_anexos da WHERE da\.LIG_ID_CTE = c\.ID_CTE AND TRIM\(da\.NUMERO_DOC\) = :d0\)/);
		expect(c.params).toMatchObject({ t0: '%1234%', n0: 1234, d0: '1234', t1: '%silva%' });
		expect(c.params.n1).toBeUndefined();
	});
});

test('descrição dos filtros (o [FILTRO] do relatório do desktop)', () => {
	const f = regras.normalizarFiltros({ empresa: 5, de: '2026-01-01', papel: 'remetente', cliente: 9, origem_tomador: 'externo', origem_cte: 'interno', situacoes: 'A,C' });
	expect(regras.descricaoFiltros(f, { empresa: '005/MATRIZ', cliente: '9 - ACME' }))
		.toBe('Período: 01/01/2026 a hoje · Empresa: 005/MATRIZ · Remetente: 9 - ACME · Tomador externo · Emitido no SAX · Situação: Autorizada, Cancelada');
	expect(regras.descricaoFiltros(regras.normalizarFiltros({}))).toBe('Empresa: todas');
});

test('totais por empresa e gerais (rodapé do grupo do desktop)', () => {
	const l = (empresa, prestacao, receber, carga) => ({ empresa, empresa_nome: `E${empresa}`, total_prestacao: prestacao, total_receber: receber, total_carga: carga });
	const r = regras.totalizar([l(1, 100.1, 100.1, 1000), l(1, 0.2, 0, 5), l(2, 50, 40, 0)]);
	expect(r.empresas).toEqual([
		{ empresa: 1, empresa_nome: 'E1', quantidade: 2, prestacao: 100.3, receber: 100.1, carga: 1005 },
		{ empresa: 2, empresa_nome: 'E2', quantidade: 1, prestacao: 50, receber: 40, carga: 0 },
	]);
	expect(r.geral).toEqual({ quantidade: 3, prestacao: 150.3, receber: 140.1, carga: 1005 });
});

test('colunas: número fixo, padrões e ordenáveis', () => {
	const c = catalogo.colunas();
	expect(c.numero).toMatchObject({ fixa: true, padrao: true, ordem: 'numero' });
	expect(Object.keys(c).filter((k) => c[k].padrao)).toEqual(['numero', 'emissao', 'empresa', 'situacao', 'tomador', 'remetente', 'destinatario', 'trajeto', 'total_prestacao']);
	expect(c.trajeto.ordem).toBeUndefined();
});
