/*
 * Unidades de medida no estoque (services/estoque/unidades.js), sem banco: conversão entre a quantidade do documento e a
 * unidade base (mvto_produtos.QUANTIDADE), casas decimais (DEC_QTDE da transação/empresa), fracionável, custo do
 * movimento e ordem das unidades. Casos reais da base de testes (dados lidos, nada gravado):
 *   produto 5722: M2 fator 1 (saída) e UND fator 6,25 (entrada); movimento 408701 = nota de entrada de 20 UND, gravada
 *   pelo desktop com QUANTIDADE 125 (M2), VALOR_UNITARIO 205,4992 por M2.
 * Rodar: npx jest test/estoque/unidades
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';

const un = require('../../services/estoque/unidades');

const UNIDADES_5722 = [
	{ id: 36743, item: 1, sigla: 'M2', fator_qtde: 1, fator_val: 1, padr_ent: 'N', padr_sai: 'S', fracionavel: 'S' },
	{ id: 36744, item: 2, sigla: 'UND', fator_qtde: 6.25, fator_val: 6.25, padr_ent: 'S', padr_sai: 'N', fracionavel: 'S' },
];

describe('conversão documento ↔ unidade base', () => {
	test('20 UND × 6,25 = 125 M2 (como o desktop grava o movimento 408701)', () => {
		expect(un.quantidadeBase(20, 6.25)).toBe(125);
		expect(un.quantidadeDocumento(125, 6.25)).toBe(20);
	});
	test('fator 0 ou nulo vale 1', () => {
		expect(un.quantidadeBase(3, 0)).toBe(3);
		expect(un.quantidadeDocumento(3, null)).toBe(3);
	});
	test('arredonda a quantidade base com as casas da transação/empresa (RoundDec)', () => {
		expect(un.quantidadeBase(3, 0.3333333, 2)).toBe(1);
		expect(un.quantidadeBase(1.25, 1.5, 1)).toBe(1.9); // 1,875 → 1,9
		expect(un.quantidadeBase(0.123456789, 1, 7)).toBe(0.1234567); // item truncado em 7 casas
	});
	test('expressões SQL não multiplicam a quantidade base pelo fator de novo', () => {
		expect(un.sql.base('m')).toBe('m.QUANTIDADE');
		expect(un.sql.documento('m')).toBe('(m.QUANTIDADE / IFNULL(NULLIF(m.FATOR_QTDE, 0), 1))');
		expect(un.sql.saldoBase('ps', 'u')).toContain('IF(ps.FATOR_QTDE > 0, ps.FATOR_QTDE, IF(IFNULL(u.FATOR_QTDE, 0) > 0, u.FATOR_QTDE, 1))');
	});
});

describe('casas decimais da quantidade (DEC_QTDE)', () => {
	const empresa = { decimal_prod_qtde: 3, decimal_prod_qtde_compras: 2, decimal_prod_qtde_vendas: 4 };
	test('vale a da transação quando > -1', () => {
		expect(un.casasQuantidade({ transacao: { tipo: 'C', decimal_prod_qtde: 5 }, empresa })).toBe(5);
		expect(un.casasQuantidade({ transacao: { tipo: 'C', decimal_prod_qtde: 0 }, empresa })).toBe(0);
	});
	test('sem a da transação (-1), a da empresa pelo tipo', () => {
		expect(un.casasQuantidade({ transacao: { tipo: 'C', decimal_prod_qtde: -1 }, empresa })).toBe(2);
		expect(un.casasQuantidade({ transacao: { TIPO: 'V', DECIMAL_PROD_QTDE: -1 }, empresa })).toBe(4);
		expect(un.casasQuantidade({ transacao: { tipo: 'O', decimal_prod_qtde: -1 }, empresa })).toBe(3);
	});
	test('sem nada, 7', () => {
		expect(un.casasQuantidade({})).toBe(7);
		expect(un.casasQuantidade({ transacao: { tipo: 'C', decimal_prod_qtde: -1 } })).toBe(7);
	});
});

describe('fracionável e casas da quantidade digitada', () => {
	test('unidade não fracionável só aceita inteiro', () => {
		expect(un.conferirQuantidade({ quantidade: 2.5, unidade: { sigla: 'CX', fracionavel: 'N' } })).toMatch(/inteiro.*CX não é fracionável/);
		expect(un.conferirQuantidade({ quantidade: 3, unidade: { sigla: 'CX', fracionavel: 'N' } })).toBeNull();
	});
	test('fracionável: até as casas da transação/empresa', () => {
		expect(un.conferirQuantidade({ quantidade: 1.234, unidade: UNIDADES_5722[1], casas: 2 })).toMatch(/no máximo 2 casas decimais/);
		expect(un.conferirQuantidade({ quantidade: 1.23, unidade: UNIDADES_5722[1], casas: 2 })).toBeNull();
		expect(un.conferirQuantidade({ quantidade: 0.1, unidade: UNIDADES_5722[1], casas: 1 })).toBeNull();
	});
});

describe('custo do movimento F (por unidade base, 6 casas)', () => {
	test('custo do produto por unidade base, como NF.pas (custo × fator ÷ fator)', () => {
		expect(un.custoDoMovimento({ custo_medio: 1166.7697600, ult_custo: 205.4992 })).toEqual({ custoMedio: 1166.76976, ultCusto: 205.4992 });
	});
	test('produto indexado: × índice de Parâmetros', () => {
		expect(un.custoDoMovimento({ CUSTO_MEDIO: 10, ULT_CUSTO: 12, INDEXADO: 'S' }, { indice: 5.5 })).toEqual({ custoMedio: 55, ultCusto: 66 });
		expect(un.custoDoMovimento({ CUSTO_MEDIO: 10, ULT_CUSTO: 12, INDEXADO: 'N' }, { indice: 5.5 })).toEqual({ custoMedio: 10, ultCusto: 12 });
	});
});

describe('ordem das unidades', () => {
	test('entrada: a padrão de entrada primeiro (UND do 5722)', () => {
		expect(un.ordenar(UNIDADES_5722, 'entrada')[0].sigla).toBe('UND');
	});
	test('base: a de fator 1 primeiro (retalho, unid_prod da listagem)', () => {
		expect(un.ordenar([...UNIDADES_5722].reverse(), 'base')[0].sigla).toBe('M2');
	});
	test('saída: a padrão de saída primeiro', () => {
		expect(un.ordenar(UNIDADES_5722, 'saida')[0].sigla).toBe('M2');
	});
	test('formatar devolve números e siglas sem espaços', () => {
		expect(un.formatar({ CODIGO: 36744, ITEM: 2, SIGLA: 'UND ', FATOR_QTDE: '6.2500000', FATOR_VAL: '6.2500000', PADR_ENT: 'S', PADR_SAI: 'N', FRACIONAVEL: 'S' }))
			.toEqual({ id: 36744, item: 2, sigla: 'UND', descricao: '', fator_qtde: 6.25, fator_val: 6.25, padr_ent: 'S', padr_sai: 'N', fracionavel: 'S' });
	});
});
