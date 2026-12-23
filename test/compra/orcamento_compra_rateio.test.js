/*
 * Rateio do orçamento/pedido de compra (services/compras/orcamento_compra_rateio.js), sem banco: bloqueio pela situação,
 * 100% em todas as parcelas, gravação só das linhas do pedido e recálculo quando o valor ou as parcelas mudam.
 * Rodar: npx jest test/compra/orcamento_compra_rateio.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('../financeiro/banco_falso').criar();
	return { ...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub', consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir, __falso: falso };
});

const falso = require('../../services/financeiro/baixa/banco').__falso;
const rateio = require('../../services/compras/orcamento_compra_rateio');

beforeEach(() => falso.limpar());

const pedido = (x = {}) => ({ codigo: 15, situacao: 'AI', pedido: true, plano: 12, centro: 3, projeto: 0, atividade: 0, ...x });
const linha = (parcela, plano, valor, percentual) => ({ id: parcela * 10 + plano, parcela, plano, centro: 0, projeto: 0, atividade: 0, valor, percentual, base: 0 });

function banco({ parcelas = [100, 100], gravadas = [] } = {}) {
	falso.quando(/FROM pri\.par_comp WHERE ORDEM/, parcelas.map((valor, i) => ({ parcela: i + 1, vencimento: '2027-01-10', valor })));
	falso.quando(/FROM fin\.ct_rateio r/, gravadas);
	falso.quando(/FROM pri\.plano_financeiro WHERE CODIGO IN/, (r) => [12, 20].filter((c) => r.lista.includes(c)).map((c) => ({ c })));
}
const inseridas = () => falso.gravados(/INSERT INTO fin\.ct_rateio/).map((g) => [g.repl.parcela, g.repl.plano, g.repl.valor, g.repl.percentual, g.repl.base]);
const falha = async (promessa) => { try { await promessa; } catch (e) { return e; } throw new Error('deveria recusar'); };

describe('gravar', () => {
	test.each(['CA', 'RE', 'BM', 'FP', 'FI'])('situação %s: só leitura, nada é gravado', async (situacao) => {
		banco();
		const e = await falha(rateio.salvar(null, { pedido: pedido({ situacao }), parcelas: [{ parcela: 1, linhas: [{ plano: 12, valor: 100 }] }] }));
		expect(e.status).toBe(409);
		expect(falso.estado.gravacoes).toEqual([]);
	});

	test('grava todas as parcelas e apaga só as linhas do pedido, nunca as que já foram para um título ou nota', async () => {
		banco();
		await rateio.salvar(null, { pedido: pedido(), usuario: 9, parcelas: [
			{ parcela: 1, linhas: [{ plano: 12, valor: 60 }, { plano: 20, valor: 40 }] }, { parcela: 2, linhas: [{ plano: 12, valor: 100 }] },
		] });
		expect(falso.gravados(/DELETE/)[0].sql).toMatch(/ORDEM_COMPRA_ID = :codigo AND PAGAR_ID = 0 AND RECEBER_ID = 0 AND FATURA_ID = 0/);
		expect(inseridas()).toEqual([[1, 12, 60, 60, 100], [1, 20, 40, 40, 100], [2, 12, 100, 100, 100]]);
		expect(falso.gravados(/INSERT/)[0].repl).toMatchObject({ codigo: 15, usuario: 9 });
	});

	test('guarda o percentual digitado quando ele dá os valores enviados; senão, calcula pelo valor', async () => {
		banco({ parcelas: [333.33, 333.34] });
		await rateio.salvar(null, { pedido: pedido(), parcelas: [
			{ parcela: 1, linhas: [{ plano: 12, valor: 200, percentual: 60 }, { plano: 20, valor: 133.33, percentual: 40 }] },
			{ parcela: 2, linhas: [{ plano: 12, valor: 100, percentual: 60 }, { plano: 20, valor: 233.34, percentual: 40 }] },
		] });
		expect(inseridas().map((l) => l[3])).toEqual([60, 40, 29.999, 70.001]);
	});

	test('recusa parcela sem rateio, soma que não fecha, plano inexistente e parcela que não existe mais', async () => {
		banco({ parcelas: [100, 100, 50] });
		const e = await falha(rateio.salvar(null, { pedido: pedido(), parcelas: [
			{ parcela: 1, linhas: [{ plano: 12, valor: 90 }] }, { parcela: 2, linhas: [{ plano: 99, valor: 100 }] }, { parcela: 7, linhas: [{ plano: 12, valor: 1 }] },
		] }));
		expect(e.status).toBe(422);
		expect(e.detalhes.erros).toEqual([
			expect.stringMatching(/^A 7ª parcela não existe mais/),
			expect.stringMatching(/^1ª parcela: A soma do rateio .* valor da parcela .*faltam R\$ 10,00/),
			expect.stringMatching(/^2ª parcela: Linha 1: plano financeiro 99 não encontrado/),
			expect.stringMatching(/^3ª parcela: falta o rateio/),
		]);
		expect(falso.estado.gravacoes).toEqual([]);
	});

	test('corpo sem parcelas é recusado (não apaga o rateio); lista vazia remove', async () => {
		banco({ gravadas: [linha(1, 12, 100, 100)] });
		expect((await falha(rateio.salvar(null, { pedido: pedido(), parcelas: undefined }))).status).toBe(422);
		expect(falso.estado.gravacoes).toEqual([]);
		await rateio.salvar(null, { pedido: pedido(), parcelas: [] });
		expect(falso.gravados(/DELETE/)).toHaveLength(1);
		expect(inseridas()).toEqual([]);
	});
});

describe('recalcular depois de alterar o orçamento', () => {
	const gravadas = [linha(1, 12, 60, 60), linha(1, 20, 40, 40), linha(2, 12, 100, 100)];

	test('sem rateio ou com as mesmas parcelas: não mexe em nada', async () => {
		banco();
		expect(await rateio.recalcular(null, 15)).toBeNull();
		falso.limpar();
		banco({ gravadas });
		expect(await rateio.recalcular(null, 15)).toBeNull();
		expect(falso.estado.gravacoes).toEqual([]);
	});

	test('valor mudou: mantém os percentuais de cada parcela, a última linha com a diferença', async () => {
		banco({ parcelas: [33.33, 50], gravadas });
		await rateio.recalcular(null, 15, 9);
		expect(inseridas()).toEqual([[1, 12, 20, 60, 33.33], [1, 20, 13.33, 40, 33.33], [2, 12, 50, 100, 50]]);
	});

	test('parcela nova recebe os percentuais da primeira; a que saiu perde o rateio', async () => {
		banco({ parcelas: [100, 100, 100], gravadas });
		await rateio.recalcular(null, 15);
		expect(inseridas().slice(3)).toEqual([[3, 12, 60, 60, 100], [3, 20, 40, 40, 100]]);
		falso.limpar();
		banco({ parcelas: [200], gravadas });
		await rateio.recalcular(null, 15);
		expect(inseridas()).toEqual([[1, 12, 120, 60, 200], [1, 20, 80, 40, 200]]);
	});

	test('orçamento sem parcelas: remove o rateio e avisa', async () => {
		banco({ parcelas: [], gravadas });
		expect((await rateio.recalcular(null, 15)).removido).toBe(true);
		expect(inseridas()).toEqual([]);
	});
});
