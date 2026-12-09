/*
 * Rotina única de estoque (services/estoque/movimento.js) com unidades de medida, sem banco (transação falsa que
 * responde às consultas da rotina e guarda o que ela grava):
 *   - fórmula do setor (AjustEstSetor) e o estorno de movimento sem log próprio, que usa a quantidade do documento
 *     (mvto.QUANTIDADE / FATOR_QTDE) na fórmula da gravação;
 *   - gravação: mvto.QUANTIDADE na unidade base com as casas da transação (casasQtde) e o custo informado.
 * Casos da base de testes (lidos, nunca gravados): movimento 408701 (produto 5722, setor 1, nota de entrada de
 * 20 UND × 6,25 = 125 M2, setor na UND fator 6,25) e produto 1151 (mesmas unidades, saldo do setor 1 = 18 UND = 112,5 M2).
 * Rodar: npx jest test/estoque/movimento_unidades
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/integracoes', () => ({ avisar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => false), verificarDecodificarPk: (v) => v }));

const estoque = require('../../services/estoque/movimento');

const SETOR_UND = { existe: true, fatorUnidade: 6.25, padrEnt: 'S', padrSai: 'N' };
const SETOR_M2_ENTRADA = { existe: true, fatorUnidade: 1, padrEnt: 'S', padrSai: 'N' };
const SETOR_M2_SAIDA = { existe: true, fatorUnidade: 1, padrEnt: 'N', padrSai: 'S' };

describe('fórmula do setor e estorno sem log', () => {
	test('gravação da nota 408701: 20 UND com o setor em UND aplica 20', () => {
		expect(estoque.quantidadeNoSetor({ quantidade: 20, fatorMovimento: 6.25, entSai: 'E', linha: SETOR_UND })).toBe(20);
	});
	test('estorno do 408701 (QUANTIDADE 125 M2): devolve 20 UND, não 125', () => {
		expect(estoque.quantidadeDoEstorno({ quantidadeBase: 125, fatorMovimento: 6.25, entSaiOriginal: 'E', linha: SETOR_UND })).toBe(20);
		// a regra anterior (quantidade base com ESTORNO_FATURAMENTO, como DADOS.pas) tirava 125 UND do setor
		expect(estoque.quantidadeNoSetor({ quantidade: 125, fatorMovimento: 6.25, entSai: 'S', tipoMovimento: estoque.ESTORNO_FATURAMENTO, linha: SETOR_UND })).toBe(125);
	});
	test('documento em M2 (fator 1) com o setor em UND: 125 M2 = 20 UND na gravação e no estorno', () => {
		expect(estoque.quantidadeNoSetor({ quantidade: 125, fatorMovimento: 1, entSai: 'E', linha: SETOR_UND })).toBe(20);
		expect(estoque.quantidadeDoEstorno({ quantidadeBase: 125, fatorMovimento: 1, entSaiOriginal: 'E', linha: SETOR_UND })).toBe(20);
	});
	test('setor fator 1 só de entrada: o estorno devolve exatamente o que a gravação aplicou (saída e entrada)', () => {
		for (const entSai of ['E', 'S']) {
			const gravado = estoque.quantidadeNoSetor({ quantidade: 4, fatorMovimento: 2, entSai, linha: SETOR_M2_ENTRADA });
			expect(estoque.quantidadeDoEstorno({ quantidadeBase: 8, fatorMovimento: 2, entSaiOriginal: entSai, linha: SETOR_M2_ENTRADA })).toBe(gravado);
		}
	});
	test('setor fator 1 de saída: devolve o que a gravação aplicou', () => {
		const gravado = estoque.quantidadeNoSetor({ quantidade: 3, fatorMovimento: 6.25, entSai: 'S', linha: SETOR_M2_SAIDA });
		expect(estoque.quantidadeDoEstorno({ quantidadeBase: 18.75, fatorMovimento: 6.25, entSaiOriginal: 'S', linha: SETOR_M2_SAIDA })).toBe(gravado);
	});
	test('produto 1151, setor 1: 18 UND no setor = 112,5 M2 (base)', () => {
		expect(18 * 6.25).toBe(112.5);
		expect(estoque.quantidadeNoSetor({ quantidade: 112.5, fatorMovimento: 1, entSai: 'S', linha: SETOR_UND })).toBe(18);
	});
});

/* ------------------------------------------------------------- transação falsa */

function transacaoFalsa({ mvto = null, setor = { CODIGO: 900, ESTOQUE: 100, ID_UNID_PROD: 36744, FATOR_QTDE: 6.25 }, unidade = { CODIGO: 36744, FATOR_QTDE: 6.25, PADR_ENT: 'S', PADR_SAI: 'N' }, log = null, refs = [] } = {}) {
	const gravados = [];
	const query = jest.fn(async (sql, opcoes = {}) => {
		const r = opcoes.replacements || {};
		if (/FROM `?teste_xlog`?\.log_estoque LIMIT 0/.test(sql)) return [];
		if (/INSERT INTO teste_xlog\.log_estoque/.test(sql)) { gravados.push({ tipo: 'log', r }); return []; }
		if (/FROM teste_xlog\.log_estoque/.test(sql)) return log ? [log] : [];
		if (/FROM teste_principal\.mvto_produtos WHERE CODIGO = :codigo FOR UPDATE/.test(sql)) return mvto ? [mvto] : [];
		if (/FROM teste_principal\.prod_setor\s+WHERE PRODUTO = :produto AND SETOR = :setor/.test(sql)) return [setor];
		if (/SELECT ID_UNID_PROD FROM teste_principal\.prod_setor/.test(sql)) return [{ ID_UNID_PROD: setor.ID_UNID_PROD }];
		if (/FROM teste_publico\.unid_prod WHERE CODIGO = :id/.test(sql)) return [unidade];
		if (/FROM teste_principal\.mvto_lotes_series WHERE/.test(sql)) return [];
		if (/CONTR_LOTE_SERIE, TRIM\(DESCRICAO\) DESCRICAO FROM teste_publico\.cad_prod/.test(sql)) return [{ CODIGO: 1, CONTR_LOTE_SERIE: 'N', DESCRICAO: 'PRODUTO' }];
		if (/FROM teste_principal\.ref_mvto/.test(sql)) return refs;
		if (/UPDATE teste_principal\.prod_setor SET ESTOQUE = ESTOQUE \+ :diferenca/.test(sql)) { gravados.push({ tipo: 'setor', diferenca: r.diferenca }); return []; }
		if (/INSERT INTO teste_principal\.mvto_produtos/.test(sql)) { gravados.push({ tipo: 'mvto', r }); return [501]; }
		if (/^DELETE/.test(sql.trim())) { gravados.push({ tipo: 'delete', sql }); return []; }
		if (/SELECT FILIAL FROM teste_principal\.setores/.test(sql)) return [{ FILIAL: 1 }];
		if (/FROM teste_principal\.empresas/.test(sql)) return [{ FILIAL: 1, ESTOQUE_ZERADO: 'S' }];
		throw new Error(`consulta inesperada: ${sql.slice(0, 120)}`);
	});
	return { transaction: { sequelize: { query } }, gravados, query };
}

describe('estornar() sem log próprio (nota do desktop)', () => {
	const MVTO_408701 = { CODIGO: 408701, CHAVE_MVTO: 34659, ITEM: 1, TIPO: 'F', ENT_SAI: 'E', PRODUTO: 5722, SETOR: 1, QUANTIDADE: '125.0000000', FATOR_QTDE: '6.2500000', CANCELADA: 'N' };

	test('408701: tira 20 UND do setor (regra documento)', async () => {
		const t = transacaoFalsa({ mvto: MVTO_408701 });
		const r = await estoque.estornar(408701, { transaction: t.transaction });
		expect(r.regra).toBe('documento');
		expect(r.diferenca).toBe(-20);
		expect(t.gravados.find((g) => g.tipo === 'setor').diferenca).toBe(-20);
		expect(r.saldoDepois).toBe(80);
		const log = t.gravados.find((g) => g.tipo === 'log').r;
		expect(log.quantidade).toBe(20); // quantidade do documento no log
		expect(log.fator).toBe(6.25);
	});

	test('com log próprio continua valendo a quantidade do log', async () => {
		const t = transacaoFalsa({ mvto: MVTO_408701, log: { QUANTIDADE_SETOR: 20, LOTES: null } });
		const r = await estoque.estornar(408701, { transaction: t.transaction });
		expect(r.regra).toBe('log');
		expect(r.diferenca).toBe(-20);
	});

	test('com referências (ref_mvto) segue a regra do desktop', async () => {
		const t = transacaoFalsa({ mvto: MVTO_408701, refs: [{ QUANTIDADE: 4 }] });
		const r = await estoque.estornar(408701, { transaction: t.transaction });
		expect(r.regra).toBe('desktop_referencias');
		expect(r.diferenca).toBe(-4);
	});

	test('demais tipos (acerto do desktop em M2, fator 1, setor em UND): 12,5 M2 = 2 UND', async () => {
		const acerto = { ...MVTO_408701, CODIGO: 7, TIPO: 'A', ENT_SAI: 'S', QUANTIDADE: '12.5', FATOR_QTDE: '1' };
		const t = transacaoFalsa({ mvto: acerto });
		const r = await estoque.estornar(7, { transaction: t.transaction });
		expect(r.regra).toBe('documento');
		expect(r.diferenca).toBe(2); // devolve ao setor a saída de 2 UND (antes devolvia 12,5)
	});
});

describe('movimentar(): quantidade base, casas e custo', () => {
	test('nota de 20 UND × 6,25 grava 125 na unidade base e aplica 20 no setor em UND', async () => {
		const t = transacaoFalsa();
		const r = await estoque.movimentar({
			tipo: 'F', entSai: 'E', produto: 5722, setor: 1, quantidade: 20, fatorQtde: 6.25, fatorVal: 6.25, unidade: 'UND', itemUnid: 2,
			chave: 1, item: 1, valor: 205.4992, custoMedio: 1166.76976, ultCusto: 205.4992, casasQtde: 7,
		}, { transaction: t.transaction });
		const mvto = t.gravados.find((g) => g.tipo === 'mvto').r;
		expect(mvto.QUANTIDADE).toBe(125);
		expect(mvto.FATOR_QTDE).toBe(6.25);
		expect(mvto.CUSTO_MEDIO).toBe(1166.76976);
		expect(mvto.ULT_CUSTO).toBe(205.4992);
		expect(r.diferenca).toBe(20);
		expect(r.saldoDepois).toBe(120);
	});

	test('casas da transação arredondam a quantidade base (3 × 0,3333333 com 2 casas = 1)', async () => {
		const t = transacaoFalsa({ setor: { CODIGO: 900, ESTOQUE: 0, ID_UNID_PROD: 1, FATOR_QTDE: 1 }, unidade: { CODIGO: 1, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S' } });
		await estoque.movimentar({ tipo: 'F', entSai: 'E', produto: 10, setor: 1, quantidade: 3, fatorQtde: 0.3333333, casasQtde: 2, chave: 1, item: 1 }, { transaction: t.transaction });
		expect(t.gravados.find((g) => g.tipo === 'mvto').r.QUANTIDADE).toBe(1);
	});

	test('sem casas informadas, 7 casas (como antes)', async () => {
		const t = transacaoFalsa({ setor: { CODIGO: 900, ESTOQUE: 0, ID_UNID_PROD: 1, FATOR_QTDE: 1 }, unidade: { CODIGO: 1, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S' } });
		await estoque.movimentar({ tipo: 'F', entSai: 'E', produto: 10, setor: 1, quantidade: 3, fatorQtde: 0.3333333, chave: 1, item: 1 }, { transaction: t.transaction });
		expect(t.gravados.find((g) => g.tipo === 'mvto').r.QUANTIDADE).toBe(0.9999999);
	});
});
describe('colunas opcionais do movimento (colunasSeExistirem)', () => {
	test('grava no INSERT só as colunas que o banco tem; undefined fica de fora; SHOW COLUMNS uma vez', async () => {
		const t = transacaoFalsa({ setor: { CODIGO: 900, ESTOQUE: 10, ID_UNID_PROD: 1, FATOR_QTDE: 1 }, unidade: { CODIGO: 1, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S' } });
		const original = t.transaction.sequelize.query;
		const colunas = jest.fn(async () => [{ Field: 'VEIO_PED' }, { Field: 'COMPLEMENTO' }, { Field: 'PADRONIZADO' }, { Field: 'indice_moeda' }]);
		t.transaction.sequelize.query = jest.fn(async (sql, opcoes) => (/SHOW COLUMNS FROM teste_principal.mvto_produtos/.test(sql) ? colunas() : original(sql, opcoes)));
		const mov = { tipo: 'F', entSai: 'S', produto: 10, setor: 1, quantidade: 2, chave: 7, item: 1 };
		await estoque.movimentar({ ...mov, colunasSeExistirem: { VEIO_PED: 'S', COMPLEMENTO: 'AZUL', PADRONIZADO: 3, indice_moeda: 5.1, CODIGO_DRAWBACK: 'AC1', ID_MOEDA: undefined } }, { transaction: t.transaction });
		await estoque.movimentar({ ...mov, item: 2, colunasSeExistirem: { VEIO_PED: 'S' } }, { transaction: t.transaction });
		const [g1, g2] = t.gravados.filter((g) => g.tipo === 'mvto');
		expect(g1.r).toEqual(expect.objectContaining({ VEIO_PED: 'S', COMPLEMENTO: 'AZUL', PADRONIZADO: 3, indice_moeda: 5.1 }));
		expect(g1.r).not.toHaveProperty('CODIGO_DRAWBACK');
		expect(g1.r).not.toHaveProperty('ID_MOEDA');
		expect(g2.r.VEIO_PED).toBe('S');
		expect(colunas).toHaveBeenCalledTimes(1);
	});
	test('nome de coluna inválido é recusado', async () => {
		const t = transacaoFalsa({ setor: { CODIGO: 900, ESTOQUE: 10, ID_UNID_PROD: 1, FATOR_QTDE: 1 }, unidade: { CODIGO: 1, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S' } });
		await expect(estoque.movimentar({ tipo: 'F', entSai: 'S', produto: 10, setor: 1, quantidade: 1, chave: 7, item: 3, colunasSeExistirem: { 'X; DROP': 1 } }, { transaction: t.transaction })).rejects.toThrow(/Coluna inválida/);
	});
});
