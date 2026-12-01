/*
 * Agrupamento/desmembramento de títulos (services/financeiro/agrupamento.js), sem banco: parcelas como o GeraParcelas do
 * desktop, rateio por parcela, validação do pedido, gravação (títulos novos em aberto no grupo, originais marcados, rateio
 * do pagar) e o cancelamento com as recusas. Banco falso: test/financeiro/banco_falso.js. Rodar: npx jest test/financeiro/agrupamento
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), __falso: falso,
	};
});
jest.mock('../../databases/sq_principal', () => ({ transaction: async () => ({ commit: async () => {} }), query: async () => [{ ok: 1 }] }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste' }));

const b = require('../../services/financeiro/baixa/banco');
const ag = require('../../services/financeiro/agrupamento');

const falso = b.__falso;
const titulo = (x = {}) => ({
	codigo: 10, filial: 1, documento: 'NF 1', parcela: 1, pessoa: 55, pessoa_nome: 'Cliente', valor: 100, vencimento: '2026-10-01', competencia: '10/2026',
	tipo_recebimento: 3, tipo_nome: 'Boleto', plano: 12, centro: 2, agrup_origem: 0, agrup_destino: 0, desconto: 0, juros_titulo: 0, valor_pago: 0,
	data_pagamento: '0000-00-00', projeto: 0, atividade: 0, chave_mvto: 0, boleto: '', vendedor: 7, box: 4, acrescimo: 0, liberado: 'S', ...x,
});
const dados = (x = {}) => ({ filial: 1, serie: 0, pessoa: 55, tipo_recebimento: 3, plano: 12, centro: 2, vendedor: 7, ...x });

function cenario({ titulos = [titulo({ codigo: 10, valor: 100 }), titulo({ codigo: 11, valor: 50.5 })], parametros = { SEGUNDO_AGRUPAMENTO: 'N' }, gerados = [], grupo = 41 } = {}) {
	falso.limpar();
	falso.quando(/FROM pri\.parametros LIMIT 1/, [parametros]);
	falso.quando(/FROM fin\.tip_rece WHERE CODIGO IN/, [{ codigo: 3, juros: 0.1, multa: 2, carencia: 0, tipo_juros: 'S', uteis: 'N' }]);
	// títulos livres (lista e releitura travada)
	falso.quando(/FROM fin\.ct_(receb|pagar) C WHERE .*C\.CODIGO IN \(:(codigos|lista)\)/s, (r) => titulos.filter((t) => (r.codigos || r.lista).includes(t.codigo)));
	falso.quando(/GREATEST\(IFNULL\(MAX\(AGRUP_DESTINO\)/, [{ grupo }]);
	falso.quando(/SELECT (FILIAL|CODIGO|ID_PROJETO|ID_ATIVIDADE) FROM/, [{ ok: 1 }]);
	falso.quando(/FROM fin\.tip_rece WHERE CODIGO = :c$/, [{ acrescimo: 1.5 }]);
	falso.quando(/TIPO_EQUIFAX AS e/, [{ e: '1' }]);
	falso.quando(/C\.AGRUP_ORIGEM = :grupo/, gerados);
	falso.quando(/C\.AGRUP_DESTINO = :grupo/, titulos);
	falso.quando(/WHERE C\.CODIGO = :codigo/, (r) => [...titulos, ...gerados].filter((t) => t.codigo === r.codigo));
}

describe('parcelas como o desktop', () => {
	test('valores iguais e a última fecha a diferença', () => {
		expect(ag.dividir(100, 3)).toEqual([33.33, 33.33, 33.34]);
		expect(ag.dividir(10, 1)).toEqual([10]);
	});
	test('intervalo: primeira N dias depois de hoje e as demais a cada intervalo', () => {
		const p = ag.gerarParcelas({ total: 300, quantidade: 3, modo: 'intervalo', primeira: 10, intervalo: 30, hoje: '2026-11-06' });
		expect(p.map((x) => [x.parcela, x.valor, x.vencimento, x.competencia])).toEqual([
			[1, 100, '2026-11-16', '11/2026'], [2, 100, '2026-12-16', '12/2026'], [3, 100, '2027-01-15', '01/2027'],
		]);
		expect(ag.prazoMedio(p, '2026-11-06')).toBe(40);
	});
	test('dia do mês: primeira N meses depois e todas no dia escolhido (limitado ao fim do mês)', () => {
		const p = ag.gerarParcelas({ total: 90, quantidade: 3, modo: 'dia', primeira: 1, intervalo: 31, hoje: '2026-12-15' });
		expect(p.map((x) => x.vencimento)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
	});
	test('total: originais + juros + multa − desconto', () => {
		expect(ag.totalAgrupado([{ valor: 100 }, { valor: 50.5 }], { juros: 3, multa: 2, desconto: 10 })).toEqual({ base: 150.5, juros: 3, multa: 2, desconto: 10, total: 145.5 });
	});
	test('rateio de cada parcela pela proporção do valor, fechando o valor da parcela', () => {
		const r = ag.distribuirRateio([{ plano: 1, percentual: 33.333 }, { plano: 2, percentual: 66.667 }], [{ parcela: 1, valor: 100 }, { parcela: 2, valor: 50.01 }]);
		expect(r.map((x) => [x.parcela, x.plano, x.valor, x.base])).toEqual([[1, 1, 33.33, 100], [1, 2, 66.67, 100], [2, 1, 16.67, 50.01], [2, 2, 33.34, 50.01]]);
	});
});

describe('validação do pedido', () => {
	const originais = [titulo({ codigo: 10, valor: 100 }), titulo({ codigo: 11, valor: 50.5 })];
	const pedido = (x = {}) => ({ codigos: [10, 11], juros: 0, multa: 0, desconto: 0, parcelas: [{ parcela: 1, documento: 'AG-1', valor: 150.5, vencimento: '2026-12-01', competencia: '12/2026' }], dados: dados(), ...x });
	test('pedido completo não tem problemas', () => {
		expect(ag.problemasDoPedido('R', pedido(), originais)).toEqual([]);
	});
	test('lista todos os problemas de uma vez', () => {
		const erros = ag.problemasDoPedido('R', pedido({
			parcelas: [{ parcela: 1, documento: '', valor: 100, vencimento: '', competencia: '13/2026' }], dados: dados({ vendedor: 0, plano: 0 }),
		}), originais);
		expect(erros.join(' | ')).toMatch(/informe o vencimento/);
		expect(erros.join(' | ')).toMatch(/competência inválida/);
		expect(erros.join(' | ')).toMatch(/documento das parcelas 1/);
		expect(erros.join(' | ')).toMatch(/soma das parcelas \(R\$ 100,00\) é diferente do total a receber \(R\$ 150,50\)/);
		expect(erros.join(' | ')).toMatch(/plano financeiro/);
		expect(erros.join(' | ')).toMatch(/vendedor/);
	});
	test('título que deixou de estar disponível: só esse aviso (sem os de total)', () => {
		expect(ag.problemasDoPedido('R', pedido({ codigos: [10, 11, 12] }), originais)).toEqual([expect.stringMatching(/^Título\(s\) 12 não está/)]);
	});
	test('pagar não exige vendedor; rateio precisa somar 100% com plano em cada linha', () => {
		const p = pedido({ dados: dados({ vendedor: 0 }), rateio: [{ plano: 12, percentual: 60 }, { plano: 0, percentual: 30 }] });
		const erros = ag.problemasDoPedido('P', p, originais);
		expect(erros).toEqual(['Rateio, linha 2: escolha o plano financeiro.', 'O rateio precisa somar 100% (está em 90%).']);
	});
});

describe('efetivar', () => {
	const parcelas = [
		{ parcela: 1, documento: 'AG-1', valor: 80, vencimento: '2026-12-01', competencia: '12/2026' },
		{ parcela: 2, documento: 'AG-2', valor: 70.5, vencimento: '2027-01-01', competencia: '01/2027' },
	];
	test('receber: títulos novos em aberto no grupo, originais com AGRUP_DESTINO e desconto zerado', async () => {
		cenario();
		const r = await ag.efetivar('R', { codigos: [10, 11], juros: 0, multa: 0, desconto: 0, parcelas, dados: dados() }, { usuario: 9 });
		expect(r.grupo).toBe(41);
		const inserts = falso.gravados(/INSERT INTO fin\.ct_receb/);
		expect(inserts).toHaveLength(2);
		expect(inserts[0].repl).toMatchObject({ filial: 1, pessoa: 55, tipo: 3, documento: 'AG-1', valor: 80, vencimento: '2026-12-01', competencia: '12/2026', plano: 12, centro: 2, vendedor: 7, grupo: 41, acrescimo: 1.5, equifax: '1', box: 4, parcela: 1 });
		expect(inserts[0].repl.historico.toString('latin1')).toBe('Duplicata gerada a partir de agrupamento/desmembramento (origem: 10, 11)');
		expect(inserts[0].sql).toMatch(/VALOR_PAGO, DATA_PGTO/);
		const [upd] = falso.gravados(/UPDATE fin\.ct_receb SET AGRUP_DESTINO = :grupo, DESCONTO = 0/);
		expect(upd.repl).toEqual({ grupo: 41, lista: [10, 11] });
		expect(falso.gravados(/ct_rateio/)).toHaveLength(0);
		expect(r.gerados.map((g) => g.codigo)).toEqual([1000, 1001]);
	});
	test('soma diferente do total, ou título que deixou de estar livre, não grava nada', async () => {
		cenario();
		await expect(ag.efetivar('R', { codigos: [10, 11], parcelas: [{ ...parcelas[0], valor: 10 }], dados: dados() })).rejects.toMatchObject({ status: 422 });
		cenario({ titulos: [titulo({ codigo: 10, valor: 100 })] });
		await expect(ag.efetivar('R', { codigos: [10, 11], parcelas, dados: dados() })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/11 não está/) });
		expect(falso.gravados(/INSERT|UPDATE/)).toHaveLength(0);
	});
	test('com o índice financeiro ligado o agrupamento de recebimentos fica no desktop (409)', async () => {
		cenario({ parametros: { ATUALIZAR_TITULOS_INDICE_FINAN: 'S' } });
		await expect(ag.efetivar('R', { codigos: [10, 11], parcelas, dados: dados() })).rejects.toMatchObject({ status: 409 });
	});
	test('pagar com rateio: linhas por parcela no grupo e rateio dos originais marcado', async () => {
		cenario();
		const rateio = [{ plano: 12, centro: 2, projeto: 0, atividade: 0, percentual: 75 }, { plano: 13, centro: 0, projeto: 0, atividade: 0, percentual: 25 }];
		const r = await ag.efetivar('P', { codigos: [10, 11], juros: 0, multa: 0, desconto: 0, parcelas, dados: dados({ vendedor: 0 }), rateio }, { usuario: 9 });
		expect(falso.gravados(/INSERT INTO fin\.ct_pagar/)).toHaveLength(2);
		const linhas = falso.gravados(/INSERT INTO fin\.ct_rateio .*VALUES/s);
		expect(linhas.map((l) => [l.repl.titulo, l.repl.plano, l.repl.valor, l.repl.parcela, l.repl.grupo, l.repl.base])).toEqual([
			[1000, 12, 60, 1, 41, 80], [1000, 13, 20, 1, 41, 80], [1001, 12, 52.88, 2, 41, 70.5], [1001, 13, 17.62, 2, 41, 70.5],
		]);
		expect(falso.gravados(/UPDATE fin\.ct_rateio SET AGRUP_DESTINO = :grupo WHERE PAGAR_ID IN/)).toHaveLength(1);
		expect(falso.gravados(/INSERT INTO fin\.ct_rateio .*SELECT p\.CODIGO/s)).toHaveLength(1);
		expect(r.rateio).toHaveLength(4);
	});
});

describe('cancelar', () => {
	const gerado = (x = {}) => titulo({ codigo: 20, agrup_origem: 41, documento: 'AG-1', conta_desconto: 0, em_remessa: 'N', ...x });
	test('exclui os gerados (e o rateio deles) e libera os originais', async () => {
		cenario({ gerados: [gerado(), gerado({ codigo: 21 })], titulos: [titulo({ codigo: 10, agrup_destino: 41 })] });
		const r = await ag.cancelar('P', 20);
		expect(r.grupo).toBe(41);
		expect(falso.gravados(/UPDATE fin\.ct_pagar SET AGRUP_DESTINO = 0 WHERE AGRUP_DESTINO = :grupo/)).toHaveLength(1);
		const [del] = falso.gravados(/DELETE FROM fin\.ct_pagar/);
		expect(del.repl).toEqual({ lista: [20, 21], grupo: 41 });
		expect(falso.gravados(/DELETE FROM fin\.ct_rateio WHERE PAGAR_ID IN/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE fin\.ct_rateio SET AGRUP_DESTINO = 0/)).toHaveLength(1);
		// a linha de 100% criada para original sem rateio sai
		expect(falso.gravados(/DELETE r FROM fin\.ct_rateio r JOIN fin\.ct_pagar p/)).toHaveLength(1);
		expect(r.excluidos.map((x) => x.codigo)).toEqual([20, 21]);
	});
	test('recusa (409) com gerado baixado, descontado, reagrupado ou com boleto, sem gravar nada', async () => {
		cenario({ gerados: [gerado(), gerado({ codigo: 21, valor_pago: 10 }), gerado({ codigo: 22, conta_desconto: 3 }), gerado({ codigo: 23, agrup_destino: 50 }), gerado({ codigo: 24, boleto: '123' })] });
		const e = await ag.cancelar('R', 20).catch((x) => x);
		expect(e.status).toBe(409);
		expect(e.detalhes.map((d) => [d.codigo, d.motivo])).toEqual([[21, 'baixado'], [22, 'descontado'], [23, 'agrupado/desmembrado de novo'], [24, 'com boleto emitido ou em remessa']]);
		expect(falso.gravados(/UPDATE|DELETE/)).toHaveLength(0);
	});
	test('título que não veio de agrupamento: 422; invisível para o usuário: 404', async () => {
		cenario();
		await expect(ag.cancelar('R', 10)).rejects.toMatchObject({ status: 422 });
		cenario({ gerados: [gerado()] });
		await expect(ag.cancelar('R', 20, { visivel: async () => false })).rejects.toMatchObject({ status: 404 });
	});
});
