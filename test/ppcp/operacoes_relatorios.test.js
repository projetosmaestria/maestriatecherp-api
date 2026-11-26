// PPCP > Operações/Apontamentos > Relatórios (u_relOperacoes do desktop): filtros, validações, agrupamentos e totais.
// As consultas ao banco são simuladas (o SQL real foi conferido no demo e, só leitura, na base de testes).
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn() }));
jest.mock('../../utils/visibilidade_producao', () => ({ condicao: jest.fn(async () => ' AND p.FILIAL IN (1)') }));
const db = require('../../databases/sq_producao');
const relatorios = require('../../controllers/ppcp/operacoes_relatorios');

function resposta() {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
}
const chamar = async (tipo, query = {}) => {
	const res = resposta();
	await relatorios.relatorio({ params: { tipo }, query, userId: 1 }, res);
	return res;
};
const linha = (producao, cod, extra = {}) => ({
	id: cod, cod_barras: `CB${cod}`, producao, cod_producao: String(producao), produto: 10, produto_descricao: 'Portão', quantidade: '2', situacao_op: 'Aberta',
	inicio_op: '2026-11-01', filial: 1, operacao_codigo: cod, operacao: `Etapa ${cod}`, prioridade: 1, celula: 'Solda', celula_tipo: 'I', recurso: 'Solda',
	situacao: 'FINALIZADO', inicio: '2026-11-02 08:00', termino: '2026-11-02 09:00', produzido: '0', perdido: '0', entradas: '0', ...extra,
});

beforeEach(() => db.query.mockReset());

describe('Relatórios de operações: filtros e validações', () => {
	test('valores fora do esperado são descartados', () => {
		const f = relatorios.lerFiltros({ tipo_celula: 'x', situacao_operacao: 'qualquer', situacao_op: 'Z', tipo_apontamento: 'outro', apon_inicio: '01/01/2026', producao: 'abc' });
		expect(f).toMatchObject({ tipoCelula: '', situacaoOperacao: '', situacaoOp: '', tipoApontamento: '', aponInicio: '', producao: 0 });
		expect(relatorios.lerFiltros({ tipo_celula: 'e', situacao_operacao: 'pausada', situacao_op: 'a' })).toMatchObject({ tipoCelula: 'E', situacaoOperacao: 'PAUSADA', situacaoOp: 'A' });
	});

	test('texto do contrato vai como parâmetro, nunca no SQL', () => {
		const { where, repl } = relatorios.condicoesOperacao(relatorios.lerFiltros({ contrato_pedido: '1" OR 1=1 --', celula: '3', recurso: '4' }));
		expect(where.join(' ')).not.toContain('OR 1=1');
		expect(repl).toMatchObject({ contrato: '%1" OR 1=1 --%', celula: 3, recurso: 4 });
	});

	test('tipo desconhecido: 404', async () => {
		const res = await chamar('outro');
		expect(res.status).toHaveBeenCalledWith(404);
	});

	test('produção externa exige o fornecedor (422)', async () => {
		for (const tipo of ['externa_pendente', 'externa_pagamentos']) {
			const res = await chamar(tipo, {});
			expect(res.status).toHaveBeenCalledWith(422);
			expect(res.json.mock.calls[0][0].message).toContain('fornecedor');
		}
		expect(db.query).not.toHaveBeenCalled();
	});

	test('produção final exige o período e confere a ordem das datas (422)', async () => {
		expect((await chamar('producao_final', {})).status).toHaveBeenCalledWith(422);
		expect((await chamar('producao_final', { prod_inicio: '2026-11-30', prod_fim: '2026-11-01' })).status).toHaveBeenCalledWith(422);
	});
});

describe('Relatório de operações', () => {
	test('somente_total devolve a contagem com as empresas liberadas', async () => {
		db.query.mockResolvedValueOnce([{ total: 7 }]);
		const res = await chamar('operacoes', { somente_total: '1', situacao_operacao: 'FINALIZADO' });
		expect(res.json.mock.calls[0][0]).toMatchObject({ success: true, total: 7 });
		const [sql, opcoes] = db.query.mock.calls[0];
		expect(sql).toContain('p.FILIAL IN (1)');
		expect(opcoes.replacements.situacaoOperacao).toBe('FINALIZADO');
	});

	test('agrupa por OP, junta entradas, saídas e pedidos e calcula o saldo', async () => {
		db.query
			.mockResolvedValueOnce([linha(1, 1), linha(1, 2), linha(2, 3)])
			.mockResolvedValueOnce([{ cod_barras: 'CB1', quantidade: '10' }, { cod_barras: 'CB3', quantidade: '1' }])
			.mockResolvedValueOnce([{ cod_barras: 'CB2', produzido: '4', perdido: '1' }, { cod_barras: 'CB3', produzido: '3', perdido: '0' }])
			.mockResolvedValueOnce([{ producao: 1, ordem_servico: 55, cliente: 'Cliente' }]);
		const res = await chamar('operacoes', {});
		const d = res.json.mock.calls[0][0];
		expect(d.ordens).toHaveLength(2);
		expect(d.ordens[0]).toMatchObject({ producao: 1, entradas: 10, saidas: 4, perdidos: 1, saldo: 6, sinal: '+' });
		expect(d.ordens[0].pedidos).toHaveLength(1);
		expect(d.ordens[1]).toMatchObject({ entradas: 1, saidas: 3, saldo: 2, sinal: '-' });
		expect(d.totais).toMatchObject({ producoes: 2, entradas: 11, saidas: 7, perdidos: 1, saldo: 4, sinal: '+' });
		expect(d.limitado).toBeUndefined();
		expect(res.json.mock.calls[0][0].limite).toBe(relatorios.LIMITE_IMEDIATO);
	});

	test('só saídas: não consulta as entradas', async () => {
		db.query.mockResolvedValueOnce([linha(1, 1)]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
		await chamar('operacoes', { tipo_apontamento: 'saida' });
		const sqls = db.query.mock.calls.map((c) => c[0]);
		expect(sqls.some((s) => s.includes('FROM apontamento_entrada e'))).toBe(false);
		expect(sqls.some((s) => s.includes('FROM apontamento_detalhe d'))).toBe(true);
	});

	test('sem corte de linhas: devolve todas e consulta entradas, saídas e pedidos em lotes', async () => {
		const n = relatorios.LOTE_IN + 5;
		db.query.mockResolvedValueOnce(Array.from({ length: n }, (_, i) => linha(i + 1, i + 1)));
		db.query.mockResolvedValue([]);
		const d = (await chamar('operacoes', {})).json.mock.calls[0][0];
		expect(d.ordens).toHaveLength(n);
		expect(d.limitado).toBeUndefined();
		const sqls = db.query.mock.calls.map((c) => c[0]);
		expect(sqls[0]).not.toMatch(/LIMIT/);
		const lotes = (trecho) => db.query.mock.calls.filter((c) => c[0].includes(trecho)).map((c) => (c[1].replacements.codigos || c[1].replacements.producoes).length);
		expect(lotes('FROM apontamento_entrada e')).toEqual([relatorios.LOTE_IN, 5]);
		expect(lotes('FROM apontamento_detalhe d')).toEqual([relatorios.LOTE_IN, 5]);
		expect(lotes('FROM ped_prod pp')).toEqual([relatorios.LOTE_IN, 5]);
	});
});

describe('Produção externa', () => {
	const fornecedor = { codigo: 5, razao_social: 'Pintura Externa Ltda' };

	test('pendente: só o que ficou no fornecedor (entradas maiores que produzido + perdido)', async () => {
		db.query
			.mockResolvedValueOnce([fornecedor])
			.mockResolvedValueOnce([linha(1, 1, { entradas: '10', produzido: '6', perdido: '1' }), linha(1, 2, { entradas: '5', produzido: '5', perdido: '0' })]);
		const d = (await chamar('externa_pendente', { fornecedor: '5' })).json.mock.calls[0][0];
		expect(d.linhas).toHaveLength(1);
		expect(d.linhas[0]).toMatchObject({ pendente: 3, saldo: 4, sinal: '+' });
		expect(d.totais).toMatchObject({ operacoes: 1, pendente: 3 });
		expect(db.query.mock.calls[1][1].replacements.fornecedor).toBe(5);
	});

	test('pagamentos: contas a pagar de cada operação e os totais de valor e pago', async () => {
		db.query
			.mockResolvedValueOnce([fornecedor])
			.mockResolvedValueOnce([linha(1, 1, { entradas: '4', produzido: '4' })])
			.mockResolvedValueOnce([{ cod_barras: 'CB1', codigo: 9, valor: '100.50', valor_pago: '50', produzido: '4' }]);
		const d = (await chamar('externa_pagamentos', { fornecedor: '5' })).json.mock.calls[0][0];
		expect(d.linhas[0].pagamentos).toHaveLength(1);
		expect(d.totais).toMatchObject({ valor: 100.5, pago: 50, saldo: 0, sinal: '' });
		expect(d.fornecedor.razao_social).toBe('Pintura Externa Ltda');
	});

	test('fornecedor inexistente: 422', async () => {
		db.query.mockResolvedValueOnce([]);
		expect((await chamar('externa_pagamentos', { fornecedor: '999' })).status).toHaveBeenCalledWith(422);
	});
});
