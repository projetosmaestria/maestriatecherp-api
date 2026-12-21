/*
 * Nota de débito de pagamento antecipado (chamado 52508): regras puras (prazo, rateio, CFOP, pedido, motivo), a pendência
 * na antecipação, o estorno, o faturamento do pedido (referência e dispensa) e as regras da transação. Sem banco.
 * Rodar: npx jest test/vendas/nota_debito_antecipacao.test
 */
const mockBanco = { consultar: null, executar: null, inserir: null };
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: (...a) => mockBanco.consultar(...a), executar: (...a) => mockBanco.executar(...a), inserir: (...a) => mockBanco.inserir(...a),
		agora: () => ({ data: '2027-03-10', hora: '10:00:00' }),
	};
});
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));

const regras = require('../../services/vendas/nota_debito_antecipacao/regras');
const parametros = require('../../services/vendas/nota_debito_antecipacao/parametros');
const registro = require('../../services/vendas/nota_debito_antecipacao/registro');
const faturamento = require('../../services/vendas/nota_debito_antecipacao/faturamento');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const transacaoRegras = require('../../utils/transacao_regras');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
let comandos;
/** Banco falso: `respostas` = [[regex, linhas | função]]; information_schema responde que a estrutura existe. */
function banco(respostas = []) {
	comandos = [];
	mockBanco.consultar = jest.fn(async (sql, p) => {
		const s = norm(sql);
		if (/information_schema/.test(s)) return [{ n: 1 }];
		const r = respostas.find(([re]) => re.test(s));
		if (!r) throw new Error(`consulta não prevista: ${s.slice(0, 140)}`);
		return typeof r[1] === 'function' ? r[1](p) : r[1];
	});
	mockBanco.executar = jest.fn(async (sql, p) => { comandos.push({ sql: norm(sql), p }); return 1; });
	mockBanco.inserir = jest.fn(async (sql, p) => { comandos.push({ sql: norm(sql), p }); return 77; });
}
beforeEach(() => { parametros.limparCache(); });

describe('prazo da nota de débito', () => {
	test.each([
		['2027-01-11', '2027-01-16'], // recebimento + 5 dias
		['2027-01-29', '2027-02-03'], // dia 3 do mês seguinte vem antes
		['2027-01-31', '2027-02-03'],
		['2027-02-27', '2027-03-03'],
		['2027-12-29', '2028-01-03'], // virada do ano
		['2027-12-10', '2027-12-15'],
	])('recebido em %s: emitir até %s', (data, prazo) => { expect(regras.prazo(data)).toBe(prazo); });

	test('exige a nota a partir do início (padrão 01/01/2027)', () => {
		expect(regras.exigeNota('2026-12-31', '')).toBe(false);
		expect(regras.exigeNota('2027-01-01', '')).toBe(true);
		expect(regras.exigeNota('2026-12-20', '2026-12-01')).toBe(true);
	});

	test('a venda em até 5 dias do recebimento dispensa a nota', () => {
		expect(regras.dispensaPelaVenda('2027-01-10', '2027-01-15')).toBe(true);
		expect(regras.dispensaPelaVenda('2027-01-10', '2027-01-16')).toBe(false);
	});

	test('situação do prazo', () => {
		expect(regras.situacaoPrazo('2027-01-09', '2027-01-10')).toBe('VENCIDO');
		expect(regras.situacaoPrazo('2027-01-10', '2027-01-10')).toBe('VENCE_HOJE');
		expect(regras.situacaoPrazo('2027-01-11', '2027-01-10')).toBe('VENCE_AMANHA');
		expect(regras.situacaoPrazo('2027-01-15', '2027-01-10')).toBe('NO_PRAZO');
	});

	test('CFOP 5.949 na mesma UF e 6.949 em outra', () => {
		expect(regras.cfop('PR', 'pr')).toBe('5.949');
		expect(regras.cfop('PR', 'SP')).toBe('6.949');
		expect(regras.cfop('PR', '')).toBe('5.949');
	});
});

describe('rateio pelos itens do pedido', () => {
	const linhas = [
		{ PRODUTO: 4, QUANTIDADE: 40, QTDE_MOV: 0, UNITARIO: 21.9, DESCONTO: 0, APROVADO: 'P' },
		{ PRODUTO: 17, QUANTIDADE: 30, QTDE_MOV: 10, UNITARIO: 12.9, DESCONTO: 30, APROVADO: 'A' },
		{ PRODUTO: 15, QUANTIDADE: 6, QTDE_MOV: 6, UNITARIO: 59.9, DESCONTO: 0, APROVADO: 'P' }, // já faturado
		{ PRODUTO: 21, QUANTIDADE: 2, QTDE_MOV: 0, UNITARIO: 39.9, DESCONTO: 0, APROVADO: 'R' }, // reprovado
	];

	test('só itens aprovados com saldo, com o desconto proporcional ao saldo', () => {
		const itens = regras.itensComSaldo(linhas);
		expect(itens.map((i) => [i.produto, i.saldo, i.liquido])).toEqual([[4, 40, 876], [17, 20, 238]]);
	});

	test('valor recebido rateado: soma exata, diferença no maior item e líquido de cada item igual ao rateado', () => {
		const r = regras.ratear(500, regras.itensComSaldo(linhas));
		expect(r.reduce((s, i) => s + i.valor, 0)).toBeCloseTo(500, 2);
		expect(r.map((i) => i.valor)).toEqual([393.18, 106.82]);
		for (const i of r) {
			expect(regras.arred(i.quantidade * i.unitario - i.desconto)).toBe(i.valor);
			expect(i.quantidade).toBe(regras.arred(i.quantidade, 4));
		}
	});

	test('valor muito pequeno: quantidade mínima de 0,0001', () => {
		const r = regras.ratear(0.01, [{ produto: 1, linha: {}, saldo: 1, liquido: 1000 }]);
		expect(r[0].quantidade).toBe(0.0001);
		expect(regras.arred(r[0].quantidade * r[0].unitario - r[0].desconto)).toBe(0.01);
	});

	test('sem itens com saldo ou sem valor: nada', () => {
		expect(regras.ratear(100, [])).toEqual([]);
		expect(regras.ratear(0, regras.itensComSaldo(linhas))).toEqual([]);
	});
});

describe('pedido da antecipação', () => {
	const pedido = { CODIGO: 50, FILIAL: 1, CLIENTE: 9, TIPO: '1', SITUACAO: 'AI' };
	test('aprovado, do mesmo cliente e empresa: aceito', () => {
		expect(regras.conferirPedido(pedido, { cliente: 9, filial: 1, codigo: 50 })).toEqual([]);
	});
	test('faturado, de outro cliente ou empresa, em aberto ou que não é pedido: recusado', () => {
		expect(regras.conferirPedido({ ...pedido, SITUACAO: 'FI' }, { cliente: 9, filial: 1, codigo: 50 })[0]).toMatch(/já foi faturado/);
		expect(regras.conferirPedido(pedido, { cliente: 8, filial: 1, codigo: 50 })).toEqual(['O pedido 50 é de outro cliente.']);
		expect(regras.conferirPedido(pedido, { cliente: 9, filial: 2, codigo: 50 })[0]).toMatch(/outra empresa/);
		expect(regras.conferirPedido({ ...pedido, SITUACAO: 'EA' }, { cliente: 9, codigo: 50 })[0]).toMatch(/só pedidos aprovados/);
		expect(regras.conferirPedido({ ...pedido, TIPO: '4' }, { cliente: 9, codigo: 50 })[0]).toMatch(/não é um pedido de venda/);
		expect(regras.conferirPedido(null, { codigo: 50 })).toEqual(['O pedido 50 não existe.']);
	});

	test('sem o pedido: 422 com a mensagem clara', async () => {
		banco();
		await expect(registro.conferirPedido(null, { orcamento: 0, cliente: 9, filial: 1 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/precisa estar ligado a um pedido de venda/) });
	});

	test('motivo obrigatório para dispensar e cancelar', () => {
		expect(regras.motivo(' ok ')).toEqual({ erro: 'Informe o motivo (pelo menos 5 caracteres).' });
		expect(regras.motivo('Cliente  desistiu')).toEqual({ motivo: 'Cliente desistiu' });
	});
});

describe('pendência na antecipação', () => {
	const respostas = (inicio, antecipado = 0) => [
		[/FROM pri\.empresa_parametros/, [{ inicio, transacao: 51, serie: 1 }]],
		[/FROM pri\.cad_orca WHERE CODIGO = :codigo/, [{ CODIGO: 50, FILIAL: 1, CLIENTE: 9, TIPO: '1', SITUACAO: 'AP' }]],
		// Pedido de R$ 500,00 em produtos aprovados (o serviço e o item não aprovado não contam)
		[/FROM pri\.pro_orca WHERE ORCAMENTO = :codigo/, [
			{ PRODUTO: 7, QUANTIDADE: 10, QTDE_MOV: 4, UNITARIO: 55, DESCONTO: 50, APROVADO: 'A' },
			{ PRODUTO: 8, QUANTIDADE: 1, QTDE_MOV: 0, UNITARIO: 900, DESCONTO: 0, APROVADO: 'N' },
		]],
		[/SUM\(VALOR\), 0\) AS VALOR FROM pri\.nota_debito_antecipacao/, [{ VALOR: antecipado }]],
		[/SELECT \* FROM pri\.nota_debito_antecipacao WHERE ID = :id/, [{ ID: 77, SITUACAO: 'PENDENTE', VALOR: 300, ORCAMENTO_ID: 50 }]],
	];

	test('recebimento depois do início: grava a pendência com o prazo', async () => {
		banco(respostas('2027-01-01'));
		const r = await registro.antecipacao(null, { filial: 1, cliente: 9, orcamento: 50, credClieId: 12, ctReceb: 900, data: '2027-01-29', valor: 300, usuario: 3 });
		expect(r).toEqual({ id: 77, prazo: '2027-02-03' });
		const ins = comandos.find((c) => /INSERT INTO pri\.nota_debito_antecipacao/.test(c.sql));
		expect(ins.p).toMatchObject({ filial: 1, cliente: 9, orcamento: 50, cred: 12, receb: 900, data: '2027-01-29', valor: 300, prazo: '2027-02-03', usuario: 3 });
	});

	test('acima do pedido: 422 com o disponível, e nada é gravado', async () => {
		banco(respostas('2027-01-01', 300));
		const erro = await registro.antecipacao(null, { filial: 1, cliente: 9, orcamento: 50, credClieId: 12, data: '2027-01-29', valor: 200.01 }).catch((e) => e);
		expect(erro).toBeInstanceOf(ErroBaixa);
		expect(erro.status || erro.codigo || 422).toBe(422);
		expect(erro.message).toMatch(/passa do valor do pedido 50.*R\$ 500,00.*R\$ 300,00.*disponível R\$ 200,00/);
		expect(comandos).toEqual([]);
	});

	test('até o disponível: grava', async () => {
		banco(respostas('2027-01-01', 300));
		expect(await registro.antecipacao(null, { filial: 1, cliente: 9, orcamento: 50, credClieId: 12, data: '2027-01-29', valor: 200 })).toMatchObject({ id: 77 });
	});

	test('link de pagamento (limitar: false): grava mesmo acima do pedido', async () => {
		banco(respostas('2027-01-01', 500));
		expect(await registro.registrar(null, { filial: 1, cliente: 9, orcamento: 50, credClieId: 12, data: '2027-01-29', valor: 100, limitar: false })).toBe(77);
	});

	test('recebimento antes do início: nada muda (sem pendência e sem exigir o pedido)', async () => {
		banco(respostas('2027-01-01'));
		expect(await registro.antecipacao(null, { filial: 1, cliente: 9, orcamento: 0, credClieId: 12, data: '2026-12-20', valor: 300 })).toBeNull();
		expect(comandos).toEqual([]);
	});

	test('depois do início e sem o pedido: 422', async () => {
		banco(respostas('2027-01-01'));
		await expect(registro.antecipacao(null, { filial: 1, cliente: 9, orcamento: 0, credClieId: 12, data: '2027-01-20', valor: 300 })).rejects.toBeInstanceOf(ErroBaixa);
	});
});

describe('estorno da antecipação', () => {
	test('nota de débito emitida bloqueia (estorne ou cancele a nota antes)', async () => {
		banco([[/FROM pri\.nota_debito_antecipacao WHERE CT_RECEB_ID IN/, [{ ID: 5, SITUACAO: 'EMITIDA', NOTA_DEBITO_ID: 99102, ORCAMENTO_ID: 50, VALOR: 200 }]]]);
		const r = await registro.aoEstornarTitulos(null, [900]);
		expect(r.erros[0]).toMatch(/nota de débito emitida \(nota 99102, pedido 50, R\$ 200,00\): estorne ou cancele a nota de débito antes/);
		expect(comandos).toEqual([]);
	});

	test('pendente ou dispensada vira cancelada; na simulação nada é gravado', async () => {
		const lista = [{ ID: 5, SITUACAO: 'PENDENTE', VALOR: 200 }, { ID: 6, SITUACAO: 'DISPENSADA', VALOR: 100 }];
		banco([[/FROM pri\.nota_debito_antecipacao WHERE CT_RECEB_ID IN/, lista]]);
		expect(await registro.aoEstornarTitulos(null, [900], { simular: true })).toEqual({ erros: [], canceladas: [5, 6] });
		expect(comandos).toEqual([]);
		expect(await registro.aoEstornarTitulos(null, [900])).toEqual({ erros: [], canceladas: [5, 6] });
		expect(comandos.map((c) => [c.p.id, c.p.motivo])).toEqual([[5, regras.MOTIVO_ESTORNO], [6, regras.MOTIVO_ESTORNO]]);
		expect(comandos[0].sql).toMatch(/SET SITUACAO = 'CANCELADA'/);
	});
});

describe('faturamento do pedido', () => {
	test('emitida: a venda referencia a nota de débito; pendente em até 5 dias: dispensada; fora do prazo: aviso', async () => {
		banco([[/FROM pri\.nota_debito_antecipacao WHERE ORCAMENTO_ID IN/, [
			{ ID: 1, SITUACAO: 'EMITIDA', NOTA_DEBITO_ID: 99102, ORCAMENTO_ID: 50, VALOR: 200, DATA_RECEBIMENTO: '2027-03-01' },
			{ ID: 2, SITUACAO: 'PENDENTE', ORCAMENTO_ID: 50, VALOR: 350, DATA_RECEBIMENTO: '2027-03-06', PRAZO_EMISSAO: '2027-03-11' },
			{ ID: 3, SITUACAO: 'PENDENTE', ORCAMENTO_ID: 51, VALOR: 500, DATA_RECEBIMENTO: '2027-03-01', PRAZO_EMISSAO: '2027-03-03' },
		]], [/FROM pri\.itens_ped_fatur i JOIN pri\.pro_orca/, [{ PEDIDO: 50, VALOR: 400 }, { PEDIDO: 51, VALOR: 900 }]]]);
		const r = await faturamento.aoFaturar(null, { pedidos: [50, 51], nota: 99200, dataEmissao: '2027-03-10' });
		expect(r.referenciadas).toEqual([99102]);
		expect(r.dispensadas).toEqual([2]);
		expect(comandos[0]).toMatchObject({ sql: expect.stringMatching(/^INSERT IGNORE INTO pri\.fatur_refer/), p: { nota: 99200, debito: 99102 } });
		expect(comandos.find((c) => c.p.id === 1).sql).toMatch(/SET NOTA_VENDA_ID = :nota/);
		expect(comandos.find((c) => c.p.id === 2).p).toMatchObject({ motivo: regras.MOTIVO_DISPENSA_FATURAMENTO, nota: 99200 });
		expect(comandos.find((c) => c.p.id === 3)).toBeUndefined();
		expect(r.avisos[0]).toMatch(/pedido 51 tem recebimento antecipado de R\$ 500,00 em 01\/03\/2027 sem a nota de débito/);
	});

	test('venda em até 5 dias que fatura só parte: dispensa o faturado e a nota de débito fica com o restante', async () => {
		banco([[/FROM pri\.nota_debito_antecipacao WHERE ORCAMENTO_ID IN/, [
			{ ID: 4, SITUACAO: 'PENDENTE', ORCAMENTO_ID: 50, VALOR: 30000, VALOR_DISPENSADO: 0, DATA_RECEBIMENTO: '2027-03-06', PRAZO_EMISSAO: '2027-03-11' },
			{ ID: 5, SITUACAO: 'PENDENTE', ORCAMENTO_ID: 50, VALOR: 20000, VALOR_DISPENSADO: 0, DATA_RECEBIMENTO: '2027-03-08', PRAZO_EMISSAO: '2027-03-13' },
		]], [/FROM pri\.itens_ped_fatur i JOIN pri\.pro_orca/, [{ PEDIDO: 50, VALOR: 5000 }]]]);
		const r = await faturamento.aoFaturar(null, { pedidos: [50], nota: 99300, dataEmissao: '2027-03-10' });
		expect(r.dispensadas).toEqual([]);
		const parcial = comandos.find((c) => c.p.id === 4);
		expect(parcial.sql).toMatch(/SET VALOR_DISPENSADO = :dispensado, MOTIVO = :motivo/);
		expect(parcial.p.dispensado).toBe(5000);
		expect(comandos.find((c) => c.p.id === 5)).toBeUndefined();
		expect(r.avisos[0]).toMatch(/faturou só parte dele: emita a nota de débito do restante \(R\$ 25\.000,00\)/);
	});

	test('pedidos sem antecipação: nada', async () => {
		banco([[/FROM pri\.nota_debito_antecipacao WHERE ORCAMENTO_ID IN/, []]]);
		expect(await faturamento.aoFaturar(null, { pedidos: [50], nota: 99200, dataEmissao: '2027-03-10' })).toEqual({ avisos: [], referenciadas: [], dispensadas: [] });
	});
});

describe('dispensa parcial (pura)', () => {
	const p = (ID, VALOR, DATA_RECEBIMENTO, VALOR_DISPENSADO = 0) => ({ ID, VALOR, VALOR_DISPENSADO, DATA_RECEBIMENTO });
	test('o fornecido cobre a mais antiga e parte da seguinte; fora dos 5 dias não entra', () => {
		expect(regras.dispensaParcial([p(1, 100, '2027-03-01'), p(2, 300, '2027-03-06'), p(3, 200, '2027-03-07')], 350, '2027-03-10')).toEqual([
			{ id: 2, dispensado: 300, restante: 0, total: true },
			{ id: 3, dispensado: 50, restante: 150, total: false },
		]);
	});
	test('já dispensada em parte: só o aberto conta, e o valor da nota é o restante', () => {
		expect(regras.dispensaParcial([p(1, 300, '2027-03-08', 100)], 500, '2027-03-10')).toEqual([{ id: 1, dispensado: 200, restante: 0, total: true }]);
		expect(regras.valorNota(p(1, 300, '2027-03-08', 100))).toBe(200);
	});
	test('sem produto do pedido na venda: nada é dispensado', () => {
		expect(regras.dispensaParcial([p(1, 300, '2027-03-08')], 0, '2027-03-10')).toEqual([]);
	});
});

describe('limite e tributos (puras)', () => {
	test('total antecipável: produtos aprovados inteiros, com o desconto', () => {
		expect(regras.totalAntecipavel([
			{ PRODUTO: 7, QUANTIDADE: 10, QTDE_MOV: 10, UNITARIO: 55, DESCONTO: 50, APROVADO: 'A' },
			{ PRODUTO: 0, QUANTIDADE: 1, QTDE_MOV: 0, UNITARIO: 100, DESCONTO: 0, APROVADO: 'A' },
			{ PRODUTO: 9, QUANTIDADE: 2, QTDE_MOV: 0, UNITARIO: 10, DESCONTO: 0, APROVADO: 'N' },
		])).toBe(500);
	});
	test('limite com tolerância de 1 centavo', () => {
		expect(regras.conferirLimite({ pedido: 5, valor: 100, total: 100, antecipado: 0 })).toBe('');
		expect(regras.conferirLimite({ pedido: 5, valor: 100.01, total: 100, antecipado: 0 })).toMatch(/passa do valor do pedido 5/);
		expect(regras.conferirLimite({ pedido: 5, valor: 1, total: 100, antecipado: 150 })).toMatch(/disponível R\$ 0,00/);
	});
	test('tributos da nota de débito: ICMS não tributado com a origem, PIS/COFINS 08', () => {
		expect(regras.tributosNotaDebito({ origem: 0, regime: 'N' })).toEqual({ cst: '041', cst_pis: '08', cst_cofins: '08' });
		expect(regras.tributosNotaDebito({ origem: '2', regime: 'S' })).toEqual({ cst: '2400', cst_pis: '08', cst_cofins: '08' });
		expect(regras.tributosNotaDebito({ origem: null, regime: 'SE' }).cst).toBe('0400');
	});
});

describe('transação de nota de débito', () => {
	const base = Object.fromEntries(transacaoRegras.CAMPOS.map((c) => [c.coluna, c.padrao]));
	test('marcada: "Calcular tributos" fica ligado', () => {
		const anterior = { ...base, NOME: 'Nota de débito', NATUREZA: 'Nota de débito', SERIE1: 1, TIPO: 'O', ENT_SAI: 'S', CLI_FOR: 'C', PRODUTOS: 'S', TRIBUT: 'N' };
		const r = transacaoRegras.montar(anterior, { tipo_nota_debito: 'PAGAMENTO_ANTECIPADO' }, { notaDebito: true });
		expect(r.registro.TRIBUT).toBe('S');
	});
	test('marcada: sem financeiro, estoque, crédito e comissão', () => {
		const anterior = { ...base, NOME: 'Nota de débito', NATUREZA: 'Nota de débito', SERIE1: 1, TIPO: 'O', ENT_SAI: 'S', CLI_FOR: 'C', PRODUTOS: 'S', GERA_FINANCEIRO: 'S', COMISSAO: 'S', MOV_ESTOQUE: 'SSSSSSSSSSSS' };
		const r = transacaoRegras.montar(anterior, { tipo_nota_debito: 'PAGAMENTO_ANTECIPADO' }, { notaDebito: true });
		expect(r.problemas).toEqual([]);
		expect(r.registro).toMatchObject({ TIPO_NOTA_DEBITO: 'PAGAMENTO_ANTECIPADO', GERA_FINANCEIRO: 'N', GERA_CREDITO: 'NAO_GERAR', COMISSAO: 'N', MOV_ESTOQUE: 'NNNNNNNNNNNN' });
	});
	test('de entrada: recusada', () => {
		const r = transacaoRegras.montar({ ...base, TIPO: 'C', ENT_SAI: 'E', CLI_FOR: 'F' }, { tipo_nota_debito: 'PAGAMENTO_ANTECIPADO' }, { notaDebito: true });
		expect(r.problemas.join(' ')).toMatch(/nota de débito/i);
	});
	test('base sem a coluna: o campo é ignorado', () => {
		const r = transacaoRegras.montar({ ...base, TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C' }, { tipo_nota_debito: 'PAGAMENTO_ANTECIPADO' }, {});
		expect(r.registro.TIPO_NOTA_DEBITO).toBeFalsy();
	});
});
