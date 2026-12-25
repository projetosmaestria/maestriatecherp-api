// SAX PDV: lotes/séries que podem ser vendidos na estação, conferência ao gravar e lotes do cupom (sem banco).
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../services/vendas/conferencia/comum', () => {
	const real = jest.requireActual('../../services/vendas/conferencia/comum');
	return { ...real, primeira: jest.fn(), consultar: jest.fn(), exigirPermissao: jest.fn(), P: () => 'x', PRI: () => 'x_principal', PUB: () => 'x_publico' };
});
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../services/vendas/pdv/estacao', () => ({ daMaquina: jest.fn(async () => ({ transacao: { codigo: 5 } })) }));
jest.mock('../../services/estoque/lotes_consultas', () => ({ saldos: jest.fn(), reservadoNoSetor: jest.fn(async () => new Map()) }));
const c = require('../../services/vendas/conferencia/comum');
const filiais = require('../../utils/filiais_usuario');
const consultas = require('../../services/estoque/lotes_consultas');
const lotes = require('../../services/vendas/pdv/lotes');

const req = { userId: 7 };
const lote = (id, x = {}) => ({ id, lote: `L${id}`, serie: '', validade: null, vencido: false, dias_para_vencer: null, ativo: 'S', saldo: 10, ...x });

/** Respostas do banco por trecho do SQL. */
function banco({ controla = 'S', mov = 'SSSSSSSSSS', setor = 3, unidade = { FATOR_QTDE: 1 }, linha = { CODIGO: 1, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S' }, modo = 'TODOS', produto = {} } = {}) {
	c.primeira.mockImplementation(async (sql) => {
		if (/cad_prod/.test(sql)) return produto && { CODIGO: 224, DESCRICAO: 'Rejunte', TIPO: 0, CONTR_LOTE_SERIE: controla, ...produto };
		if (/MOV_ESTOQUE/.test(sql)) return { ENT_SAI: 'S', MOV_ESTOQUE: mov, SETOR: setor };
		if (/transacoes/.test(sql)) return { CODIGO: 5, NOME: 'Venda' };
		if (/prod_setor/.test(sql)) return linha;
		if (/unid_prod/.test(sql)) return unidade;
		if (/LISTAR_LOTE_SERIE_PEDIDO/.test(sql)) return { MODO: modo };
		return null;
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	c.primeira.mockReset();
	c.consultar.mockReset();
	c.exigirPermissao.mockReset();
	filiais.liberada.mockResolvedValue(true);
	consultas.reservadoNoSetor.mockResolvedValue(new Map());
	consultas.saldos.mockResolvedValue({ tipo_controle: 'L', lotes: [] });
});

describe('GET /pdv/lotes', () => {
	test('desconta o separado e deixa de fora o inativo e o sem disponível', async () => {
		banco();
		consultas.saldos.mockResolvedValue({ tipo_controle: 'L', lotes: [lote(1, { validade: '2026-01-01', vencido: true, dias_para_vencer: -3 }), lote(2), lote(3, { ativo: 'N' }), lote(4)] });
		consultas.reservadoNoSetor.mockResolvedValue(new Map([[2, 4], [4, 10]]));
		const r = await lotes.consultar(req, { empresa: 1, produto: 224 });
		expect(r).toMatchObject({ exige: true, tipo_controle: 'L', modo: 'TODOS', fator_setor: 1 });
		expect(r.lotes.map((l) => [l.id, l.saldo, l.vencido])).toEqual([[1, 10, true], [2, 6, false]]);
		expect(consultas.saldos).toHaveBeenCalledWith(req, { produto: 224, setor: 3, somenteComSaldo: true });
		expect(consultas.reservadoNoSetor).toHaveBeenCalledWith([1, 2, 4], 3);
	});

	test('saldo na embalagem vendida, sem arredondar para cima', async () => {
		banco({ unidade: { FATOR_QTDE: 12 }, linha: { CODIGO: 1, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'N' } });
		consultas.saldos.mockResolvedValue({ tipo_controle: 'L', lotes: [lote(1, { saldo: 30 }), lote(2, { saldo: 20 })] });
		const r = await lotes.consultar(req, { empresa: 1, produto: 224, unidade: 9 });
		expect(r.fator_setor).toBe(12);
		expect(r.lotes.map((l) => l.saldo)).toEqual([2.5, 1.666666]);
	});

	test('modo ENTER do parâmetro; valor desconhecido lista todos', async () => {
		banco({ modo: 'ENTER' });
		expect((await lotes.consultar(req, { empresa: 1, produto: 224 })).modo).toBe('ENTER');
		banco({ modo: '' });
		expect((await lotes.consultar(req, { empresa: 1, produto: 224 })).modo).toBe('TODOS');
	});

	test('não exige: produto sem controle ou transação que não movimenta o estoque', async () => {
		banco({ controla: 'N' });
		expect(await lotes.consultar(req, { empresa: 1, produto: 1 })).toEqual({ exige: false, lotes: [] });
		banco({ mov: 'NNNNNNNNNN' });
		expect(await lotes.consultar(req, { empresa: 1, produto: 224 })).toEqual({ exige: false, lotes: [] });
		expect(consultas.saldos).not.toHaveBeenCalled();
	});

	test('erros: sem produto, produto inexistente, unidade de outro produto, transação sem setor', async () => {
		banco();
		await expect(lotes.consultar(req, { empresa: 1 })).rejects.toMatchObject({ status: 422 });
		banco({ produto: null });
		await expect(lotes.consultar(req, { empresa: 1, produto: 9 })).rejects.toMatchObject({ status: 404 });
		banco({ unidade: null });
		await expect(lotes.consultar(req, { empresa: 1, produto: 224, unidade: 77 })).rejects.toMatchObject({ status: 422 });
		banco({ setor: 0 });
		await expect(lotes.consultar(req, { empresa: 1, produto: 224 })).rejects.toMatchObject({ status: 422, codigo: 'sem_setor' });
	});

	test('empresa não liberada ou sem a 020.01', async () => {
		banco();
		filiais.liberada.mockResolvedValue(false);
		await expect(lotes.consultar(req, { empresa: 2, produto: 224 })).rejects.toMatchObject({ status: 403 });
		filiais.liberada.mockResolvedValue(true);
		c.exigirPermissao.mockRejectedValue(Object.assign(new Error('sem permissão'), { status: 403 }));
		await expect(lotes.consultar(req, { empresa: 1, produto: 224 })).rejects.toMatchObject({ status: 403 });
		expect(consultas.saldos).not.toHaveBeenCalled();
	});
});

describe('conferência ao gravar a venda', () => {
	const linha = (x = {}) => ({ LOTE_SERIE: 1, SETOR: 3, LOTE: 'L1', SERIE: '', ATIVO: 'S', ESTOQUE: '5.0000000', DESCRICAO: 'Rejunte', ...x });

	test('o que ficou no setor cobre o separado: aceita (inclusive igual)', async () => {
		c.consultar.mockResolvedValue([linha()]);
		consultas.reservadoNoSetor.mockResolvedValue(new Map([[1, 5]]));
		await expect(lotes.conferirNaVenda('t', 99)).resolves.toBeUndefined();
		expect(consultas.reservadoNoSetor).toHaveBeenCalledWith([1], 3, 't');
	});

	test('recusa o separado para outro documento e o inativo, com todos os motivos', async () => {
		c.consultar.mockResolvedValue([linha(), linha({ LOTE_SERIE: 2, LOTE: '', SERIE: 'S2', ATIVO: 'N' })]);
		consultas.reservadoNoSetor.mockResolvedValue(new Map([[1, 6]]));
		await expect(lotes.conferirNaVenda('t', 99)).rejects.toMatchObject({ status: 422, codigo: 'lote_indisponivel', message: expect.stringMatching(/lote L1 não tem essa quantidade livre.*separada.*série S2 está inativo/) });
	});

	test('venda sem lote gravado não consulta reservas', async () => {
		c.consultar.mockResolvedValue([]);
		await lotes.conferirNaVenda('t', 99);
		expect(consultas.reservadoNoSetor).not.toHaveBeenCalled();
	});
});

test('recusa da rotina de estoque chega à tela com o motivo (422, não 500)', () => {
	const { traduzir } = require('../../services/vendas/pdv/venda');
	const { ErroEstoque } = require('../../services/estoque/erro');
	const e = traduzir(new ErroEstoque(422, 'O lote L1 tem saldo 15 e a saída é de 16.', [{ produto: 224, setor: 3, motivo: 'saldo do lote' }]));
	expect(e).toMatchObject({ status: 422, codigo: 'estoque_recusado', message: 'O lote L1 tem saldo 15 e a saída é de 16.', dados: { erros: ['saldo do lote'] } });
	expect(traduzir(new ErroEstoque(503, 'Tente de novo.'))).toMatchObject({ status: 503, codigo: 'estoque_recusado', dados: { erros: [] } });
	const outro = new Error('x');
	expect(traduzir(outro)).toBe(outro);
});

test('lotes do cupom por item', async () => {
	c.consultar.mockResolvedValue([{ ITEM: 1, QUANTIDADE: '2.0000000', LOTE: 'L1', SERIE: '' }, { ITEM: 1, QUANTIDADE: '1.0000000', LOTE: 'L2', SERIE: '' }, { ITEM: 3, QUANTIDADE: 1, LOTE: '', SERIE: 'S9' }]);
	const m = await lotes.daVenda(99);
	expect(m.get(1)).toEqual([{ lote: 'L1', serie: '', quantidade: 2 }, { lote: 'L2', serie: '', quantidade: 1 }]);
	expect(m.get(3)).toEqual([{ lote: '', serie: 'S9', quantidade: 1 }]);
	expect(m.has(2)).toBe(false);
});
