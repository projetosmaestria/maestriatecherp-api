/*
 * Correção dos títulos pelo índice financeiro (services/financeiro/indice_titulo.js) e o efeito dela na baixa, na baixa
 * parcial, no título agrupado, no retorno do banco e no estorno (services/financeiro/baixa/receber.js), sem banco.
 * Rodar: npx jest test/financeiro/indice_titulo.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), comTravaCodBaixa: (trabalho) => trabalho(), proximoCodigoBaixa: async () => 777,
		__falso: falso,
	};
});
const b = require('../../services/financeiro/baixa/banco');
const indice = require('../../services/financeiro/indice_titulo');
const receber = require('../../services/financeiro/baixa/receber');

const falso = b.__falso;
const HOJE = b.agora().data;
const TODAS = { '102.17': true, '102.22': true, '102.24': true, '102.25': true, '102.37': true };
const MESES = [{ mes: '2026-07-01', percentual: 1 }, { mes: '2026-08-01', percentual: 2 }, { mes: '2026-09-01', percentual: -0.5 }];

describe('cálculo', () => {
	const base = { valor: 1000, vencimento: '2026-06-20', meses: MESES, ate: '2026-12-31' };
	test('simples: cada mês sobre o valor original; capitalizado: sobre o mês anterior', () => {
		expect(indice.calcular({ ...base, forma: 'SIMPLES' })).toEqual({
			original: 1000, corrigido: 1025, meses: [
				{ mes: '2026-07-01', percentual: 1, base: 1000, calculado: 1010 }, { mes: '2026-08-01', percentual: 2, base: 1010, calculado: 1030 },
				{ mes: '2026-09-01', percentual: -0.5, base: 1030, calculado: 1025 }],
		});
		expect(indice.calcular({ ...base, forma: 'CAPITALIZADO' }).meses.map((m) => m.calculado)).toEqual([1010, 1030.2, 1025.05]);
	});
	test('só os meses depois do vencimento e até a data; fora de ordem é ordenado', () => {
		expect(indice.calcular({ ...base, vencimento: '2026-07-01' }).meses.map((m) => m.mes)).toEqual(['2026-08-01', '2026-09-01']);
		expect(indice.calcular({ ...base, ate: '2026-08-15', meses: [...MESES].reverse() })).toMatchObject({ corrigido: 1030, meses: [{ mes: '2026-07-01' }, { mes: '2026-08-01' }] });
		expect(indice.calcular({ ...base, vencimento: '2026-12-01' })).toEqual({ original: 1000, corrigido: 1000, meses: [] });
		expect(indice.calcular({ ...base, vencimento: '0000-00-00' }).meses).toEqual([]);
	});
});

const titulo = (x = {}) => ({
	codigo: 10, filial: 1, documento: 'NF 1', pessoa: 55, valor: 1000, valor_pago: 0, data_pagamento: '0000-00-00', desconto: 0, juros: 0, multa: 0, acrescimo: 0, plano: 12, centro: 3,
	cod_caixa: 0, agrup_destino: 0, agrup_origem: 0, tipo_recebimento: 1, liberado: 'S', vendedor: 7, projeto: null, atividade: null, chave_mvto: 0, vencimento: '2026-06-20', ...x,
});
function cenario({ titulos = [titulo()], ligado = 'S', params = {}, regra = {}, forma = 'SIMPLES', comIndice = [10] } = {}) {
	falso.quando(/FROM fin\.ct_receb WHERE CODIGO = :codigo/, (r) => titulos.filter((t) => t.codigo === Number(r.codigo)).map((t) => ({ ...t })));
	falso.quando(/FROM fin\.ct_receb R LEFT JOIN pub\.cad_clie/, () => titulos.map((t) => ({ codigo: t.codigo, cliente: t.pessoa, cliente_nome: 'Cliente Teste', antecipado: 'N', cartoes: 0 })));
	falso.quando(/CAMPO_CREDITO_BAIXA_RECEBER/, [{ campo_credito: 'C', credito_outro_cliente: 'N', atual_data_receb: 'N', desc_max: 10, conciliacao_baixa: 'N', empresa_cheque: 'N', tipo_comissao: 'P', liberacao_comissao: 'AP', ...params }]);
	falso.quando(/FROM pri\.empresas WHERE FILIAL IN/, [{ filial: 1, bloq_cred_cli: 'N', doc_obrigatorio: 'N' }]);
	falso.quando(/FROM fin\.tip_rece WHERE CODIGO IN/, [{ codigo: 1, nome: 'Boleto', juros: 0, multa: 0, carencia: 0, tipo_juros: 'S', uteis: 'N', movimento_conta: 'S', antecipado: 'N', plano_juros: 0, plano_multa: 0, plano_desconto: 0, ...regra }]);
	falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, (r) => [{ codigo: Number(r.conta), nome: 'Banco', tipo: 'B', filial: 1, ativa: 'S' }]);
	falso.quando(/ATUALIZAR_TITULOS_INDICE_FINAN/, [{ v: ligado }]);
	falso.quando(/JOIN fin\.indice_financeiro I/, (r) => titulos.filter((t) => comIndice.includes(t.codigo) && r.lista.includes(t.codigo)).map((t) => ({ codigo: t.codigo, indice: 3, nome: 'IGP-M', forma, valor: t.valor, vencimento: t.vencimento })));
	falso.quando(/FROM fin\.item_indice_financeiro/, MESES.map((m) => ({ ...m, indice: 3 })));
}
const op = { usuario: 7, permissoes: TODAS };
const corrigidos = () => falso.gravados(/UPDATE fin\.ct_receb SET VALOR = :valor, VALOR_SEM_ATUALIZACAO = :original/).map((g) => g.repl);

beforeEach(() => falso.limpar());

describe('baixa pelo valor corrigido', () => {
	test('preparar: valor corrigido, original à parte e juros sobre o original', async () => {
		cenario({ regra: { juros: 0, multa: 2 } });
		const { titulos: [t] } = await receber.preparar({ codigos: [10], data: HOJE, usuario: 7 });
		expect(t).toMatchObject({ valor: 1025, multa: 20, correcao: { indice: 'IGP-M', forma: 'SIMPLES', valor_original: 1000, meses: 3 } });
	});
	test('grava corrigido, original e o cálculo mês a mês encadeado', async () => {
		cenario();
		const r = await receber.baixar({ titulos: [10], conta: 5, formas: { dinheiro: 1025 } }, op);
		expect(r).toMatchObject({ total: 1025, pago: 1025 });
		expect(corrigidos()).toEqual([{ valor: 1025, original: 1000, codigo: 10 }]);
		expect(falso.gravados(/INSERT INTO fin\.calculo_indice_financeiro/)[0].repl).toEqual({ hoje: HOJE, base: '2026-06-20', codigo: 10, forma: 'SIMPLES' });
		const itens = falso.gravados(/INSERT INTO fin\.item_calculo_indice_financeiro/).map((g) => g.repl);
		expect(itens.map((i) => [i.base, i.calculado])).toEqual([[1000, 1010], [1010, 1030], [1030, 1025]]);
		expect(itens[0].anterior).toBeNull();
		expect(itens[2].anterior).toBeGreaterThan(itens[1].anterior);
		expect(r.titulos[0]).toMatchObject({ correcao: { original: 1000, corrigido: 1025 }, antes: { valor: 1000 }, depois: { valor: 1025, valor_sem_atualizacao: 1000 } });
	});
	test('parâmetro desligado, título sem índice ou sem mês a aplicar: valor do título', async () => {
		for (const c of [{ ligado: 'N' }, { comIndice: [] }, { titulos: [titulo({ vencimento: HOJE })] }]) {
			falso.limpar();
			cenario(c);
			const r = await receber.baixar({ titulos: [10], conta: 5, formas: { dinheiro: 1000 } }, op);
			expect(r.pago).toBe(1000);
			expect(corrigidos()).toEqual([]);
			expect(falso.gravados(/calculo_indice_financeiro/)).toEqual([]);
		}
	});
	test('parcial: o restante mantém o vencimento e fica sem a correção; as duas partes somam o original', async () => {
		cenario();
		await receber.baixar({ titulos: [10], conta: 5, parcial: true, formas: { dinheiro: 410 } }, op);
		const [novo] = falso.gravados(/INSERT INTO fin\.ct_receb/);
		const [c] = corrigidos();
		expect(c).toEqual({ valor: 410, original: 400, codigo: 10 });
		expect(novo.repl).toMatchObject({ restante: 600, venc: '2026-06-20' });
	});
	test('parcial com o vencimento na data do recebimento: o restante já fica corrigido', async () => {
		cenario({ params: { atual_data_receb: 'S' } });
		await receber.baixar({ titulos: [10], conta: 5, parcial: true, formas: { dinheiro: 410 } }, op);
		expect(falso.gravados(/INSERT INTO fin\.ct_receb/)[0].repl).toMatchObject({ restante: 615, venc: HOJE });
	});
	test('título agrupado: originadores no valor original e pagos pelo corrigido', async () => {
		cenario({ titulos: [titulo({ agrup_origem: 5 })] });
		falso.quando(/FROM fin\.ct_receb WHERE AGRUP_DESTINO = :grupo ORDER BY CODIGO/, (r) => (Number(r.grupo) === 5 ? [1, 2].map((codigo) => ({ codigo, documento: `NF ${codigo}`, pessoa: 55, valor: 500, valor_pago: 0, data_pagamento: '', desconto: 0, juros: 0, acrescimo: 0, chave_mvto: 700, agrup_destino: 5, agrup_origem: 0, vencimento: '2026-06-01', parcial: 'N' })) : []));
		falso.quando(/IFNULL\(MAX\(AGRUP_DESTINO\), 0\) \+ 1/, [{ grupo: 9 }]);
		await receber.baixar({ titulos: [10], conta: 5, formas: { dinheiro: 1025 } }, op);
		expect(falso.gravados(/UPDATE fin\.ct_receb SET VALOR = :valor, VALOR_PAGO = :pago/).map((g) => [g.repl.valor, g.repl.pago])).toEqual([[500, 512.5], [500, 512.5]]);
		expect(falso.gravados(/INSERT INTO fin\.ct_receb/)).toHaveLength(0);
	});
});

describe('baixa pelo retorno do banco', () => {
	test('banco recebeu o valor original: baixa o corrigido com desconto e devolve a diferença', async () => {
		cenario();
		const r = await receber.baixarPeloBanco('T', { titulo: 10, data: HOJE, valorPago: 1000, conta: 5 });
		expect(r.diferenca_indice).toEqual({ original: 1000, corrigido: 1025, diferenca: -25 });
		expect(r).toMatchObject({ pago: 1000 });
		expect(corrigidos()).toEqual([{ valor: 1025, original: 1000, codigo: 10 }]);
	});
	test('valor igual ao corrigido: sem diferença; título sem índice: nada a avisar', async () => {
		cenario();
		expect((await receber.baixarPeloBanco('T', { titulo: 10, data: HOJE, valorPago: 1025, conta: 5 })).diferenca_indice.diferenca).toBe(0);
		falso.limpar();
		cenario({ comIndice: [] });
		expect((await receber.baixarPeloBanco('T', { titulo: 10, data: HOJE, valorPago: 1000, conta: 5 })).diferenca_indice).toBeUndefined();
	});
});

test('estorno: volta o valor original, apaga o cálculo e mostra os dois valores no histórico', async () => {
	cenario({ titulos: [titulo({ valor: 1025, valor_pago: 1025, data_pagamento: HOJE })] });
	falso.quando(/VALOR_SEM_ATUALIZACAO IS NOT NULL/, [{ codigo: 10, original: 1000 }]);
	falso.quando(/SELECT GREATEST\(IFNULL\(\(SELECT MAX\(COD_BAIXA\)/, [{ cod: 0 }]);
	const r = await receber.estornar({ codigo: 10 });
	expect(falso.gravados(/VALOR = COALESCE\(VALOR_SEM_ATUALIZACAO, VALOR\)/)[0].repl).toEqual({ lista: [10] });
	expect(falso.gravados(/DELETE FROM fin\.calculo_indice_financeiro/)[0].repl).toEqual({ lista: [10] });
	expect(r.titulos[0]).toMatchObject({ antes: { valor: 1025, valor_sem_atualizacao: 1000 }, depois: { valor: 1000, valor_sem_atualizacao: '' } });
});

describe('leitura', () => {
	test('cálculo gravado: original e corrigido pelos meses; sem cálculo, null', async () => {
		expect(await indice.gravado(10)).toBeNull();
		falso.quando(/FROM fin\.calculo_indice_financeiro WHERE CONTA_RECEBER_ID/, [{ id: 4, data_calculo: '2026-12-01', forma: 'CAPITALIZADO' }]);
		falso.quando(/FROM fin\.item_calculo_indice_financeiro WHERE/, [{ mes: '2026-07-01', percentual: '1.00', base: '1000.00', calculado: '1010.00' }]);
		expect(await indice.gravado(10)).toMatchObject({ forma: 'CAPITALIZADO', original: 1000, corrigido: 1010 });
	});
	test('marcas da listagem; base sem as colunas não falha', async () => {
		falso.quando(/ATUALIZAR_TITULOS_INDICE_FINAN/, [{ v: 'S' }]);
		falso.quando(/IFNULL\(MOEDA_ID, 0\) > 0/, [{ codigo: 1, moeda: 1, indice: 0 }]);
		const m = await indice.marcas('R', [1]);
		expect([m.usa_indice, m.titulos.get(1)]).toEqual([true, { tem_moeda: true, tem_indice: false }]);
		expect((await indice.marcas('P', [1])).usa_indice).toBe(false);
		falso.quando(/ATUALIZAR_TITULOS_INDICE_FINAN|MOEDA_ID/, () => { throw new Error("Unknown column 'X' in 'field list'"); });
		const v = await indice.marcas('R', [1]);
		expect([v.usa_indice, v.titulos.size]).toEqual([false, 0]);
	});
});
