/*
 * Motor de cálculo da comissão (services/vendas/comissao_calculo): escolha da regra (RegraComissaoNew do desktop), o %
 * que ela dá (fixo, LBV, teto, faixa), a base (ValorBaseCalculo), a nota (gerador e gravação da nota: parcelas, base
 * compartilhada, situação do item, transação, devolução, ICMS, incidência herdada, arredondamentos) e o pedido.
 * Casos fictícios (sem dados de cliente). A comparação com o gravado pelo desktop é o scripts/comissoes_comparar_desktop.js.
 * Rodar: npx jest test/vendas/comissao_calculo.test.js
 */

const { moeda, delphi2, mysql, roundDec } = require('../../services/vendas/comissao_calculo/arredondamento');
const { escolherRegra, resultadoDaRegra, regraDoItem, dominioDaVenda } = require('../../services/vendas/comissao_calculo/regra');
const { calcularNota, valorBaseCalculo, rentabilidadeItem } = require('../../services/vendas/comissao_calculo/nota');
const { calcularPedido } = require('../../services/vendas/comissao_calculo/pedido');
const { criar } = require('../../services/vendas/comissao_calculo/dados');

const REGRA_PADRAO = {
	COMISSAO: 0, TIPO_PERC: 'F', USAR_LBV: 'N', LBV_BASE: 0, APLIC_REG: 'G', SUBAPLIC_REG: 'C', DOMINIO: '*', PESSOA: '*', ATIV_EMPR: '*', CONSUM_FINAL: '*',
	APLIC_CENTR: 'G', APLIC_TRANS: 'G', APLIC_SERIES: 'G', APLIC_PGTO: 'G', APLIC_VEND: 'G', APLIC_TAB: 'G', APLIC_PROD: 'G', SUBAPLIC_PROD: 'P',
	GRUPO: 0, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 0, FORNECEDOR: 0, TIPO_PROD: 'SSSSSSSSSS', APLIC_SERV: 'G', SUBAPLIC_SERV: 'S',
	RENTAB: 'N', RENTAB_TIPO: 'P', RENTAB_SINAL: '=', RENTAB_VAL: 0, DESCONTO: 'N', DESC_TIPO: 'P', DESC_VAL_INICIAL: 0, DESC_VAL_FINAL: 0,
	ICMS: 'N', ICMS_TIPO: 'P', ICMS_SINAL: '=', ICMS_VAL: 0, PRAZO: 'N', PRAZO_SINAL: '=', PRAZO_VAL: 0, VENDA_COMPART: 'G', BASE_COMPART: 'D',
	INDICACAO: 'N', INCIDENCIA: 100, LIMIT_COMIS: 'N', TIPOVALORCALCULODESCONTO: 'T', APLICAVEL_TIPO_RECEBIMENTO: 'G', GERAR_CREDITO: 'N',
	DESCONTAR_ICMS_BASE_CALCULO: 'N', APLICACAO_EMPRESAS: 'G', COMISSAO_POR_FAIXA_DE_VALOR: 'N', itens: [], faixas: [],
};
const regra = (codigo, extra = {}) => ({ ...REGRA_PADRAO, CODIGO: codigo, ...extra });

const CTX = {
	cliente: { existe: true, codigo: 10, estado: 'SP', fis_jur: 'J', consumidor_final: 'N', ativ_empr: 'R', regiao: 3, subregiao: 7 }, empresa_estado: 'SP',
	centro: 1, empresa: 1, transacao: 5, serie: 2, forma_pagamento: 4, tipo_recebimento: 9, vendedor: 21, tabela: 1, prod_serv: 'P', codigo: 500,
	cadastro: { grupo: 30, subgrupo: 31, marca: 32, class_fiscal: 33, tipo: 0, fornecedores: [40] },
	rent_v: 50, rent_p: 25, desc_v: 10, desc_p: 5, desc_v_unit: 2, desc_p_unit: 1, icms_v: 18, icms_p: 12, prazo: 30,
	custo_medio: 60, unit_liq: 100, preco_venda: 100, compart: 'G', indicacao: false, tipo_pgto_comis: 'F', faixa_parametro: 'N', base_periodo: 0,
};

describe('arredondamentos do desktop', () => {
	test('Currency (4 casas, empate para o par), Round do Delphi, ROUND do MySQL e RoundDec', () => {
		expect(moeda(1.23455)).toBe(1.2346);
		expect(moeda(1.23445)).toBe(1.2344);
		expect(delphi2(2.345)).toBe(2.34);
		expect(delphi2(2.355)).toBe(2.36);
		expect(mysql(2.345, 2)).toBe(2.35);
		expect(mysql(-2.345, 2)).toBe(-2.35);
		expect(roundDec(1.245, 2)).toBe(1.25);
		expect(roundDec(1.2449, 2)).toBe(1.24);
	});
});

describe('escolha da regra (RegraComissaoNew)', () => {
	test('a regra específica do produto vence a geral; a geral vale para os outros produtos', () => {
		const regras = [regra(1, { COMISSAO: 2 }), regra(2, { COMISSAO: 5, APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', itens: [{ TIPO: 'P', COD_ITEM: 500, AUX: 0 }] })];
		expect(escolherRegra(regras, CTX).regra.CODIGO).toBe(2);
		expect(escolherRegra(regras, { ...CTX, codigo: 501 }).regra.CODIGO).toBe(1);
	});

	test('ordem das prioridades: produto > tabela > vendedor > forma de pagamento > série > transação > empresa > centro > região', () => {
		const regras = [
			regra(1, { APLIC_REG: 'E', SUBAPLIC_REG: 'C', itens: [{ TIPO: 'R', COD_ITEM: 10 }] }),
			regra(2, { APLIC_CENTR: 'E', itens: [{ TIPO: 'E', COD_ITEM: 1 }] }),
			regra(3, { APLIC_TRANS: 'E', itens: [{ TIPO: 'T', COD_ITEM: 5, AUX: 1 }] }),
			regra(4, { APLIC_VEND: 'E', itens: [{ TIPO: 'V', COD_ITEM: 21 }] }),
			regra(5, { APLIC_TAB: 'E', itens: [{ TIPO: 'B', COD_ITEM: 1 }] }),
		];
		expect(escolherRegra(regras, CTX).regra.CODIGO).toBe(5);
		expect(escolherRegra(regras.slice(0, 4), CTX).regra.CODIGO).toBe(4);
		expect(escolherRegra(regras.slice(0, 3), CTX).regra.CODIGO).toBe(3);
		expect(escolherRegra(regras.slice(0, 2), CTX).regra.CODIGO).toBe(2);
		// transação específica exige a empresa no AUX
		expect(escolherRegra([regras[2]], { ...CTX, empresa: 2 }).regra).toBeNull();
	});

	test('condicional por produto: grupo, marca, fornecedor e tipo do produto', () => {
		const r = regra(1, { APLIC_PROD: 'C', GRUPO: 30, MARCA: 0, FORNECEDOR: 40, TIPO_PROD: 'SNNNNNNNNN' });
		expect(escolherRegra([r], CTX).regra).not.toBeNull();
		expect(escolherRegra([r], { ...CTX, cadastro: { ...CTX.cadastro, fornecedores: [41] } }).regra).toBeNull();
		expect(escolherRegra([r], { ...CTX, cadastro: { ...CTX.cadastro, tipo: 1 } }).regra).toBeNull();
		expect(escolherRegra([regra(2, { APLIC_PROD: 'N' })], CTX).regra).toBeNull(); // "não aplicável" a produtos
	});

	test('cliente condicional (domínio, pessoa) e específico por região e subregião', () => {
		expect(dominioDaVenda('SP', 'SP')).toBe('E');
		expect(dominioDaVenda('SP', 'RJ')).toBe('I');
		expect(dominioDaVenda('SP', 'EX')).toBe('N');
		const inter = regra(1, { APLIC_REG: 'C', DOMINIO: 'I', PESSOA: 'J' });
		expect(escolherRegra([inter], CTX).regra).toBeNull();
		expect(escolherRegra([inter], { ...CTX, cliente: { ...CTX.cliente, estado: 'RJ' } }).regra.CODIGO).toBe(1);
		const sub = regra(2, { APLIC_REG: 'E', SUBAPLIC_REG: 'S', itens: [{ TIPO: 'R', COD_ITEM: 7 }] });
		expect(escolherRegra([sub], CTX).regra.CODIGO).toBe(2);
		expect(escolherRegra([sub], { ...CTX, cliente: { existe: false, estado: '' } }).regra).toBeNull();
	});

	test('condições de desconto (total ou do item), rentabilidade, ICMS e prazo', () => {
		const desc = regra(1, { DESCONTO: 'S', DESC_TIPO: 'P', DESC_VAL_INICIAL: 0, DESC_VAL_FINAL: 4 });
		expect(escolherRegra([desc], CTX).regra).toBeNull();
		expect(escolherRegra([{ ...desc, TIPOVALORCALCULODESCONTO: 'U' }], CTX).regra).not.toBeNull();
		expect(escolherRegra([regra(2, { RENTAB: 'S', RENTAB_TIPO: 'P', RENTAB_SINAL: '>=', RENTAB_VAL: 20 })], CTX).regra).not.toBeNull();
		expect(escolherRegra([regra(3, { RENTAB: 'S', RENTAB_TIPO: 'V', RENTAB_SINAL: '=', RENTAB_VAL: 50.004 })], CTX).regra).not.toBeNull();
		expect(escolherRegra([regra(4, { ICMS: 'S', ICMS_TIPO: 'P', ICMS_SINAL: '<', ICMS_VAL: 12 })], CTX).regra).toBeNull();
		expect(escolherRegra([regra(5, { PRAZO: 'S', PRAZO_SINAL: '<=', PRAZO_VAL: 30 })], CTX).regra).not.toBeNull();
	});

	test('com condição vence sem condição; tipo de recebimento só conta na comissão por parcela', () => {
		const regras = [regra(1, { COMISSAO: 1 }), regra(2, { COMISSAO: 3, PRAZO: 'S', PRAZO_SINAL: '<=', PRAZO_VAL: 60 })];
		expect(escolherRegra(regras, CTX).regra.CODIGO).toBe(2);
		const tr = regra(3, { APLICAVEL_TIPO_RECEBIMENTO: 'E', itens: [{ TIPO: 'TR', COD_ITEM: 8 }] });
		expect(escolherRegra([tr], CTX).regra).not.toBeNull();
		expect(escolherRegra([tr], { ...CTX, tipo_pgto_comis: 'P' }).regra).toBeNull();
	});

	test('venda compartilhada sem regra própria cai na regra geral; indicação exige regra de indicação; empate é apontado', () => {
		const regras = [regra(1, { COMISSAO: 2 }), regra(2, { COMISSAO: 1, VENDA_COMPART: 'C', BASE_COMPART: 'R' })];
		const c = regraDoItem(regras, { ...CTX, compart: 'C' }, 0);
		expect(c.codigo).toBe(2);
		expect(c.base_compart).toBe('R');
		const g = regraDoItem([regras[0]], { ...CTX, compart: 'C' }, 0);
		expect(g).toMatchObject({ codigo: 1, compart: 'G' });
		expect(escolherRegra(regras, { ...CTX, indicacao: true }).regra).toBeNull();
		expect(escolherRegra([regra(5), regra(6)], CTX).empate).toBe(true);
	});

	test('o % da regra: fixo, variável pela LBV, teto e faixa de valores', () => {
		expect(resultadoDaRegra(regra(1, { COMISSAO: 2.5 }), CTX, 0).percentual).toBe(2.5);
		// LBV: tabela 100, custo 60 (LBV1 40%); vendido a 80 (LBV2 25%) → 2 × 25 / 40 = 1,25
		const v = regra(2, { COMISSAO: 2, TIPO_PERC: 'V' });
		expect(resultadoDaRegra(v, { ...CTX, unit_liq: 80 }, 0).percentual).toBe(1.25);
		expect(resultadoDaRegra(v, { ...CTX, unit_liq: 120 }, 0).percentual).toBe(2.5);
		expect(resultadoDaRegra({ ...v, LIMIT_COMIS: 'S' }, { ...CTX, unit_liq: 120 }, 0).percentual).toBe(2);
		expect(resultadoDaRegra(v, { ...CTX, unit_liq: 50 }, 0).percentual).toBe(0);
		const f = regra(3, { COMISSAO: 1, COMISSAO_POR_FAIXA_DE_VALOR: 'S', faixas: [{ VALOR_ATE: 10000, PERCENTUAL_COMISSAO: 1 }, { VALOR_ATE: 50000, PERCENTUAL_COMISSAO: 2 }] });
		expect(resultadoDaRegra(f, { ...CTX, faixa_parametro: 'S', base_periodo: 20000 }, 0)).toMatchObject({ percentual: 2, faixa: true });
		expect(resultadoDaRegra(f, { ...CTX, faixa_parametro: 'N', base_periodo: 20000 }, 0).percentual).toBe(1);
		// Sem regra: % 0, base dividida e a incidência fica a anterior
		expect(resultadoDaRegra(null, CTX, 75)).toMatchObject({ codigo: 0, percentual: 0, base_compart: 'D', incidencia: 75 });
	});
});

describe('base de cálculo (ValorBaseCalculo) e rentabilidade', () => {
	test('as oito bases, com a incidência da regra', () => {
		const b = (tipo, inc = 100) => valorBaseCalculo(tipo, 110, 50, 2, 45, 5, 5, inc);
		expect(b('V')).toBe(110);
		expect(b('VJ')).toBe(100);
		expect(b('C')).toBe(100);
		expect(b('U')).toBe(90);
		expect(b('RC')).toBe(10);
		expect(b('RCJ')).toBe(0);
		expect(b('RU')).toBe(20);
		expect(b('RUJ')).toBe(10);
		expect(b('V', 50)).toBe(55);
		expect(b('V', 0)).toBe(0);
	});
	test('rentabilidade do item sem os juros', () => {
		expect(rentabilidadeItem(50, 2, 55, 0, 5, 5)).toEqual({ valor: 0, perc: 0 });
		expect(rentabilidadeItem(40, 1, 100, 10, 0, 0)).toEqual({ valor: 50, perc: 55.5556 });
	});
});

function notaBase(extra = {}) {
	return {
		parametros: { BASE_COMIS: 'V', COMISSAO_VALOR_BRUTO_ITEM: 'N', TIPO_PGTO_COMIS: 'F', COMISSAO_POR_FAIXA_DE_VALOR: 'N', BASE_COMPART: 'D' },
		nota: {
			CODIGO: 900, FILIAL: 1, CODIGO_CLI_FOR: 10, DEPART: 1, TRANSACAO: 5, COD_SERIE: 2, FORMA_PAGAMENTO: 4, PRAZO_MEDIO: 30, BASE_ICMS: 0, VALOR_ICMS: 0,
			TOTAL_PRODUTOS: 300, TOTAL_SERVICOS: 0, DESC_PROD: 0, DESC_SERV: 0, JUROS_CLI: 0, JUROS_PGTO: 0, NF_DEVOLVIDA: 0, CANCELADA: 'N', SITUACAO_NFE: '',
			TIPO: 'V', REFERENCIAR: 'N', COMISSAO: 'S', CONSIDERAR_ORIGEM: 'N', COMIS_CORTESIA_PROD: 'N', COMIS_GARANTIA_PROD: 'N', COMIS_REPASSE_PROD: 'S',
			COMIS_CORTESIA_SERV: 'N', COMIS_GARANTIA_SERV: 'N', COMIS_REPASSE_SERV: 'N',
		},
		empresa_estado: 'SP', cliente: { existe: true, estado: 'SP', fis_jur: 'J', consumidor_final: 'N', ativ_empr: 'R', regiao: 0, subregiao: 0 },
		produtos: [
			{ ITEM: 1, PRODUTO: 500, STATUS: 'A', UNITARIO: 100, QUANTIDADE: 2, DESCONTO: 0, COD_TABELA: 1, PRECO_TABELA: 100, CUSTO_MEDIO: 60, ULT_CUSTO: 55, cadastro: { grupo: 30 } },
			{ ITEM: 2, PRODUTO: 501, STATUS: 'A', UNITARIO: 100, QUANTIDADE: 1, DESCONTO: 0, COD_TABELA: 1, PRECO_TABELA: 100, CUSTO_MEDIO: 60, ULT_CUSTO: 55, cadastro: { grupo: 31 } },
		],
		servicos: [],
		vendedores: [{ VENDEDOR: 21, SEQ: 1, COMISSIONADO_ATUAL: 'S', TIPO: 'V', CLIENTE_ID: 0 }],
		titulos: [],
		regras: [regra(1, { COMISSAO: 2 }), regra(2, { COMISSAO: 5, APLIC_PROD: 'E', SUBAPLIC_PROD: 'G', itens: [{ TIPO: 'P', COD_ITEM: 31 }] })],
		...extra,
	};
}

describe('nota (gerador de comissões)', () => {
	test('regra por item, base e comissão; nota com transação sem comissão fica fora', () => {
		const r = calcularNota(notaBase());
		expect(r.gravadas.map((g) => [g.item, g.regra, g.percentual, g.base, g.comissao])).toEqual([[1, 1, 2, 200, 4], [2, 2, 5, 100, 5]]);
		const fora = calcularNota(notaBase({ nota: { ...notaBase().nota, COMISSAO: 'N' } }));
		expect(fora).toMatchObject({ elegivel: false, motivo: 'transacao_sem_comissao' });
		expect(calcularNota(notaBase({ nota: { ...notaBase().nota, CANCELADA: 'S' } })).motivo).toBe('cancelada');
	});

	test('comissão por parcela: a base de cada item é dividida pelos títulos (o pago, na baixa parcial)', () => {
		const titulos = [{ CODIGO: 71, TIPO_RECEBIMENTO: 3, VALOR: 150, VALOR_PAGO: 0, PARCIAL: 'N' }, { CODIGO: 72, TIPO_RECEBIMENTO: 3, VALOR: 150, VALOR_PAGO: 50, PARCIAL: 'S' }];
		const r = calcularNota(notaBase({ titulos }));
		const item1 = r.gravadas.filter((g) => g.item === 1);
		expect(item1.map((g) => [g.titulo, g.base, g.comissao])).toEqual([[71, 150, 3], [72, 50, 1]]);
	});

	test('dois vendedores: regra compartilhada divide a base; vendedor não comissionado não grava', () => {
		const vendedores = [{ VENDEDOR: 21, SEQ: 1, COMISSIONADO_ATUAL: 'S' }, { VENDEDOR: 22, SEQ: 2, COMISSIONADO_ATUAL: 'S' }];
		const regras = [regra(1, { COMISSAO: 2, VENDA_COMPART: 'C', BASE_COMPART: 'D' })];
		const r = calcularNota(notaBase({ vendedores, regras }));
		expect(r.gravadas.filter((g) => g.item === 1).map((g) => [g.vendedor, g.base, g.comissao])).toEqual([[21, 100, 2], [22, 100, 2]]);
		const replica = calcularNota(notaBase({ vendedores, regras: [{ ...regras[0], BASE_COMPART: 'R' }] }));
		expect(replica.gravadas.find((g) => g.item === 1).base).toBe(200);
		const um = calcularNota(notaBase({ vendedores: [vendedores[0], { ...vendedores[1], COMISSIONADO_ATUAL: 'N' }], regras: [regra(1, { COMISSAO: 2 })] }));
		expect(um.gravadas.every((g) => g.vendedor === 21)).toBe(true);
		expect(um.gravadas[0].base).toBe(200); // só um comissionado: venda geral, base inteira
	});

	test('situação do item: cortesia sem comissão na transação zera o %; o item sem regra herda a incidência da anterior', () => {
		const produtos = notaBase().produtos.map((p, i) => (i === 1 ? { ...p, STATUS: 'C' } : p));
		const r = calcularNota(notaBase({ produtos }));
		expect(r.gravadas[1]).toMatchObject({ percentual: 0, comissao: 0, base: 100, bloqueio: 'situacao_C' });
		// Sem nenhuma regra: incidência inicial 0 → base 0 (como o desktop costuma gravar); com 100 → base cheia
		expect(calcularNota(notaBase({ regras: [] })).gravadas.map((g) => g.base)).toEqual([0, 0]);
		expect(calcularNota(notaBase({ regras: [] }), { incidencia_inicial: 100 }).gravadas.map((g) => g.base)).toEqual([200, 100]);
		// O primeiro item tem regra (incidência 50); o segundo, sem regra, usa 50 também
		const regras = [regra(1, { COMISSAO: 2, INCIDENCIA: 50, APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', itens: [{ TIPO: 'P', COD_ITEM: 500 }] })];
		expect(calcularNota(notaBase({ regras })).gravadas.map((g) => [g.base, g.comissao])).toEqual([[100, 2], [50, 0]]);
	});

	test('desconto do ICMS da nota na base (por item, como o desktop) e valor bruto do item', () => {
		const nota = { ...notaBase().nota, VALOR_ICMS: 20, BASE_ICMS: 300 };
		const regras = [regra(1, { COMISSAO: 10, DESCONTAR_ICMS_BASE_CALCULO: 'S' })];
		expect(calcularNota(notaBase({ nota, regras })).gravadas.map((g) => g.base)).toEqual([180, 80]);
		const produtos = notaBase().produtos.map((p) => ({ ...p, DESCONTO: 10 }));
		expect(calcularNota(notaBase({ produtos, regras: [regra(1, { COMISSAO: 1 })] })).gravadas.map((g) => g.base)).toEqual([190, 90]);
		const bruto = { ...notaBase().parametros, COMISSAO_VALOR_BRUTO_ITEM: 'S' };
		expect(calcularNota(notaBase({ produtos, parametros: bruto, regras: [regra(1, { COMISSAO: 1 })] })).gravadas.map((g) => g.base)).toEqual([200, 100]);
	});

	test('devolução que referencia a nota: usa os títulos da nota devolvida e calcula mesmo com a transação sem comissão', () => {
		const nota = { ...notaBase().nota, TIPO: 'D', REFERENCIAR: 'S', COMISSAO: 'N', COMISSAO_DEVOLVIDA: 'S', NF_DEVOLVIDA: 800, CONSIDERAR_ORIGEM: 'N' };
		const r = calcularNota(notaBase({ nota, devolvida: { itens: [], tem_credito: false } }));
		expect(r.elegivel).toBe(true);
		expect(r.gravadas.map((g) => g.comissao)).toEqual([4, 5]);
		// Considerar a origem + crédito do cliente na nota devolvida: produtos sem comissão
		const credito = calcularNota(notaBase({ nota: { ...nota, CONSIDERAR_ORIGEM: 'S' }, devolvida: { itens: [], tem_credito: true } }));
		expect(credito.gravadas).toHaveLength(0);
	});

	test('arredondamentos gravados: base em 2 casas (ROUND do MySQL) e comissão em 7', () => {
		const produtos = [{ ...notaBase().produtos[0], UNITARIO: 33.333, QUANTIDADE: 1 }];
		const r = calcularNota(notaBase({ produtos, regras: [regra(1, { COMISSAO: 1.5 })] }));
		expect(r.gravadas[0].base).toBe(33.33);
		expect(r.gravadas[0].comissao).toBe(0.499995);
	});

	test('gerador × gravação da nota: situação R e transação ignoradas na gravação; filtro de vendedor', () => {
		const produtos = notaBase().produtos.map((p, i) => (i === 0 ? { ...p, STATUS: 'R' } : { ...p, STATUS: 'D' }));
		const ger = calcularNota(notaBase({ produtos }));
		const fat = calcularNota(notaBase({ produtos }), { origem: 'faturamento' });
		expect(ger.gravadas.map((g) => g.percentual)).toEqual([0, 5]); // R sem comissão; D com repasse liberado na transação
		expect(fat.gravadas.map((g) => g.percentual)).toEqual([2, 0]); // a gravação da nota só olha C/D/G
		const vendedores = [{ VENDEDOR: 21, SEQ: 1, COMISSIONADO_ATUAL: 'S' }, { VENDEDOR: 22, SEQ: 2, COMISSIONADO_ATUAL: 'S' }];
		expect(calcularNota(notaBase({ vendedores }), { vendedor: 22 }).gravadas.every((g) => g.vendedor === 22)).toBe(true);
	});

	test('devolução na gravação da nota com "considerar a origem": comissão proporcional à da nota devolvida', () => {
		const nota = { ...notaBase().nota, TIPO: 'D', REFERENCIAR: 'S', COMISSAO_DEVOLVIDA: 'S', NF_DEVOLVIDA: 800, CONSIDERAR_ORIGEM: 'S' };
		const devolvida = { tem_credito: false, itens: [{ VEND: 21, CHAVE: 500, TIPO: 'P', BASE: 400, COMISSAO: 8 }, { VEND: 21, CHAVE: 501, TIPO: 'P', BASE: 50, COMISSAO: 2.5 }] };
		const r = calcularNota(notaBase({ nota, devolvida }), { origem: 'faturamento', incidencia_inicial: 100 });
		// item 1: base 200 de 400 → metade de 8; item 2: base 100 > 50 → a comissão inteira da origem
		expect(r.gravadas.map((g) => [g.item, g.base, g.comissao])).toEqual([[1, 200, 4], [2, 100, 2.5]]);
	});

	test('serviços: regra de serviço por grupo (atrás da geral de produtos, como no desktop) e vendedor não comissionado fora', () => {
		const nota = { ...notaBase().nota, TOTAL_SERVICOS: 80 };
		const servicos = [{ ITEM: 1, SERVICO: 70, STATUS: 'A', UNITARIO: 80, QUANTIDADE: 1, DESCONTO: 0, PRECO_TABELA: 80, CUSTO_MEDIO: 0, ULT_CUSTO: 0, cadastro: { grupo: 8 } }];
		const regras = [regra(1, { COMISSAO: 1 }), regra(2, { COMISSAO: 10, APLIC_PROD: 'N', APLIC_SERV: 'E', SUBAPLIC_SERV: 'G', itens: [{ TIPO: 'S', COD_ITEM: 8 }] })];
		// Como no desktop, a prioridade de produto vem antes da de serviço no ORDER BY: a regra só de serviço
		// (produtos "não aplicável" = prioridade 4) perde para a geral (produtos "geral" = 3)
		const r = calcularNota(notaBase({ nota, produtos: [], servicos, regras }));
		expect(r.gravadas).toEqual([expect.objectContaining({ tipo: 'S', regra: 1, base: 80, comissao: 0.8 })]);
		const r2 = calcularNota(notaBase({ nota, produtos: [], servicos, regras: [regras[0], { ...regras[1], APLIC_PROD: 'G' }] }));
		expect(r2.gravadas).toEqual([expect.objectContaining({ tipo: 'S', regra: 2, base: 80, comissao: 8 })]);
		const naoComis = calcularNota(notaBase({ nota, produtos: [], servicos, regras, vendedores: [{ VENDEDOR: 21, SEQ: 1, COMISSIONADO_ATUAL: 'N' }, { VENDEDOR: 22, SEQ: 2, COMISSIONADO_ATUAL: 'S' }] }));
		expect(naoComis.gravadas.map((g) => g.vendedor)).toEqual([22]);
	});
});

describe('pedido (gerador s/pedido)', () => {
	const dados = () => ({
		parametros: { BASE_COMIS: 'V', COMISSAO_VALOR_BRUTO_ITEM: 'N', TIPO_PGTO_COMIS: 'P' },
		orcamento: { CODIGO: 300, CLIENTE: 10, DEPART: 1, FILIAL: 1, FORMA_PAGAMENTO: 4, PRAZO_MEDIO: 30, TOTAL_PRODUTOS: 300, TOTAL_SERVICOS: 0, DESC_PROD: 0, DESC_SERV: 0, JUROS_CLI: 0, JUROS_PGTO: 0 },
		empresa_estado: 'SP', cliente: { existe: true, estado: 'SP' },
		produtos: [
			{ SEQUENCIA: 1, PRODUTO: 500, APROVADO: 'A', UNITARIO: 100, QUANTIDADE: 2, DESCONTO: 0, TABELA: 1, PRECO_TABELA: 100, CUSTO_MEDIO: 60, ULT_CUSTO: 55, VALOR_ICMS: 0, cadastro: {} },
			{ SEQUENCIA: 2, PRODUTO: 501, APROVADO: 'C', UNITARIO: 100, QUANTIDADE: 1, DESCONTO: 0, TABELA: 1, PRECO_TABELA: 100, CUSTO_MEDIO: 60, ULT_CUSTO: 55, VALOR_ICMS: 0, cadastro: {} },
		],
		servicos: [], vendedores: [{ VENDEDOR: 21, SEQ: 1, COMISSIONADO_ATUAL: 'S' }],
		parcelas: [{ CODIGO: 11, VALOR: 100, TIPO_RECEB: 3 }, { CODIGO: 12, VALOR: 200, TIPO_RECEB: 3 }],
		regras: [regra(1, { COMISSAO: 3 })],
	});
	test('divide a base pelas parcelas do pedido e zera os itens de cortesia', () => {
		const r = calcularPedido(dados());
		expect(r.gravadas.map((g) => [g.item, g.parcela, g.base, g.comissao])).toEqual([[1, 11, 66.67, 2], [1, 12, 133.33, 4], [2, 11, 33.33, 0], [2, 12, 66.67, 0]]);
	});
	test('por faturamento, uma linha por item; pedido sem parcelas (por parcela) não gera itens', () => {
		const f = calcularPedido({ ...dados(), parametros: { ...dados().parametros, TIPO_PGTO_COMIS: 'F' } });
		expect(f.gravadas.map((g) => [g.item, g.parcela, g.base, g.comissao])).toEqual([[1, 0, 200, 6], [2, 0, 100, 0]]);
		const sem = calcularPedido({ ...dados(), parcelas: [] });
		expect(sem.gravadas).toHaveLength(0);
		expect(sem.avisos).toContain('pedido_sem_parcelas');
	});
});

describe('leitura dos dados (SQL fixo, códigos como parâmetro)', () => {
	test('nenhum dado da tela entra no texto do SQL e os nomes dos bancos vêm da configuração', async () => {
		const sqls = [];
		const consultar = async (sql, p) => {
			sqls.push({ sql, p });
			if (/FROM pri\.cad_nf N/.test(sql)) return [{ CODIGO: p.codigo, FILIAL: 1, CODIGO_CLI_FOR: 10, TIPO: 'V', REFERENCIAR: 'N', COMISSAO: 'S', NF_DEVOLVIDA: 0 }];
			if (/FROM pri\.parametros/.test(sql)) return [{ BASE_COMIS: 'v', TIPO_PGTO_COMIS: 'P', COMISSAO_POR_FAIXA_DE_VALOR: 'N' }];
			return [];
		};
		const leitor = criar(consultar, { pri: 'pri', pub: 'pub', fin: 'fin' });
		const d = await leitor.nota('900; DROP TABLE x');
		expect(sqls[0].p).toEqual({ codigo: 0 }); // só número entra, como parâmetro
		expect((await leitor.nota(900)).nota.CODIGO).toBe(900);
		expect(d.parametros).toMatchObject({ BASE_COMIS: 'V', TIPO_PGTO_COMIS: 'P', COMISSAO_VALOR_BRUTO_ITEM: 'N' });
		expect(sqls.every((s) => !/DROP/.test(s.sql))).toBe(true);
		expect(sqls.every((s) => /\b(pri|pub|fin)\./.test(s.sql))).toBe(true);
	});
});
