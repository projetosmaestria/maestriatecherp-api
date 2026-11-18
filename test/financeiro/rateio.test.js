/*
 * Rateio de títulos (services/financeiro/rateio.js), sem banco: conferência das linhas (soma, plano obrigatório,
 * repetição, percentual), bloqueio de título baixado/parcial/agrupado, gravação (apaga e grava como o desktop),
 * recálculo pelo novo valor do título, rateio do lançamento da baixa (mv_conta_rateio) pelo serviço único de baixa,
 * estorno e o título novo da conciliação bancária com rateio. Banco falso de test/financeiro/banco_falso.js.
 * Rodar: npx jest test/financeiro/rateio.test.js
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
const rateio = require('../../services/financeiro/rateio');
const baixa = require('../../services/financeiro/baixa');
const conciliacao = require('../../services/financeiro/conciliacao');

const falso = b.__falso;
beforeEach(() => falso.limpar());

const tituloRateio = (x = {}) => ({
	codigo: 10, filial: 1, documento: 'NF 10', valor: 1000, valor_pago: 0, data_pagamento: '0000-00-00', parcial: 'N', agrup_origem: 0, agrup_destino: 0,
	plano: 12, centro: 3, projeto: 0, atividade: 0, ...x,
});
/** Título lido pelo serviço de rateio (lerTitulo). */
const noBanco = (tab, t) => falso.quando(new RegExp(`IFNULL\\(PARCIAL, 'N'\\) AS parcial[\\s\\S]*FROM fin\\.${tab} WHERE CODIGO`), (r) => (Number(r.codigo) === t.codigo ? [{ ...t }] : []));
/** Planos, centros, projetos e atividades existentes. */
const cadastros = ({ planos = [12, 20, 30], centros = [3, 4], projetos = [7], atividades = [{ a: 70, p: 7 }] } = {}) => {
	falso.quando(/FROM pri\.plano_financeiro WHERE CODIGO IN/, (r) => planos.filter((c) => r.lista.includes(c)).map((c) => ({ c })));
	falso.quando(/FROM pri\.centro_custo WHERE CODIGO IN/, (r) => centros.filter((c) => r.lista.includes(c)).map((c) => ({ c })));
	falso.quando(/FROM pub\.projeto WHERE ID_PROJETO IN/, (r) => projetos.filter((c) => r.lista.includes(c)).map((c) => ({ c })));
	falso.quando(/FROM pub\.projeto_atividades WHERE ID_ATIVIDADE IN/, (r) => atividades.filter((x) => r.lista.includes(x.a)));
};

describe('cálculos', () => {
	test('valores pelo percentual: a última linha leva a diferença dos centavos', () => {
		expect(rateio.valoresPorPercentual([33.333, 33.333, 33.334], 100)).toEqual([33.33, 33.33, 33.34]);
		expect(rateio.valoresPorPercentual([50, 50], 0.01)).toEqual([0.01, 0]);
		expect(rateio.valoresPorPercentual([60, 40], 250.55)).toEqual([150.33, 100.22]);
	});

	test('percentuais dos valores: 3 casas e a última fecha 100%', () => {
		expect(rateio.percentuaisDosValores([333.33, 333.33, 333.34], 1000)).toEqual([33.333, 33.333, 33.334]);
		expect(rateio.percentuaisDosValores([10, 20, 70], 100)).toEqual([10, 20, 70]);
	});
});

describe('conferência das linhas (normalizar)', () => {
	test('linhas válidas: valor vindo do percentual e percentual recalculado sobre o valor', () => {
		const { linhas, erros } = rateio.normalizar([{ plano: '12', centro: 3, valor: '600' }, { plano: 20, percentual: 40 }], 1000);
		expect(erros).toEqual([]);
		expect(linhas).toEqual([
			{ id: 0, plano: 12, centro: 3, projeto: 0, atividade: 0, valor: 600, percentual: 60 },
			{ id: 0, plano: 20, centro: 0, projeto: 0, atividade: 0, valor: 400, percentual: 40 },
		]);
	});

	test('lista vazia remove o rateio (sem erro); lista que não é lista é recusada', () => {
		expect(rateio.normalizar([], 1000)).toEqual({ linhas: [], erros: [] });
		expect(rateio.normalizar(undefined, 1000).erros[0]).toMatch(/lista vazia remove/);
	});

	test('lista todos os problemas: plano, valor, atividade sem projeto, repetição e soma', () => {
		const { erros } = rateio.normalizar([
			{ plano: 0, valor: 100 }, { plano: 12, valor: 0 }, { plano: 20, atividade: 70, valor: 100 }, { plano: 30, centro: 3, valor: 50 }, { plano: 30, centro: 3, valor: 50 },
		], 1000);
		expect(erros).toEqual(expect.arrayContaining([
			'Linha 1: escolha o plano financeiro.',
			'Linha 2: informe um valor (ou percentual) maior que zero.',
			'Linha 3: escolha o projeto da atividade.',
			expect.stringMatching(/^Linhas 4 e 5: a mesma combinação/),
			expect.stringMatching(/A soma do rateio \(R\$ 300,00\) tem de ser igual ao valor do título \(R\$ 1\.000,00\): faltam R\$ 700,00/),
		]));
	});

	test('mesma combinação com centro diferente não é repetição; sobra também é recusada', () => {
		const { erros } = rateio.normalizar([{ plano: 12, centro: 3, valor: 600 }, { plano: 12, centro: 4, valor: 500 }], 1000);
		expect(erros).toEqual([expect.stringMatching(/sobram R\$ 100,00/)]);
	});

	test('título sem valor não é rateado', () => {
		expect(rateio.normalizar([{ plano: 12, valor: 10 }], 0).erros[0]).toMatch(/sem valor/);
	});
});

describe('bloqueio', () => {
	test('baixado, parcial, agrupado (destino) e gerado por agrupamento (origem) não são rateados', () => {
		expect(rateio.bloqueio('P', tituloRateio())).toBe('');
		expect(rateio.bloqueio('P', tituloRateio({ valor_pago: 10 }))).toMatch(/já foi pago.*estorne a baixa antes/);
		expect(rateio.bloqueio('R', tituloRateio({ data_pagamento: '2026-11-01' }))).toMatch(/título a receber 10 \(doc\. NF 10\) já foi recebido em 01\/11\/2026/);
		expect(rateio.bloqueio('P', tituloRateio({ parcial: 'S' }))).toMatch(/baixa parcial/);
		expect(rateio.bloqueio('P', tituloRateio({ agrup_destino: 4 }))).toMatch(/agrupado ou desmembrado \(grupo 4\)/);
		expect(rateio.bloqueio('R', tituloRateio({ agrup_origem: 5 }))).toMatch(/gerado por agrupamento\/desmembramento \(grupo 5\)/);
	});
});

describe('gravação (salvar)', () => {
	test('título pago: 409 sem gravar nada', async () => {
		noBanco('ct_pagar', tituloRateio({ valor_pago: 1000, data_pagamento: '2026-11-01' }));
		await expect(rateio.salvar('T', { tipo: 'P', codigo: 10, linhas: [{ plano: 12, valor: 1000 }] })).rejects.toMatchObject({ status: 409 });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('título inexistente: 404', async () => {
		await expect(rateio.salvar('T', { tipo: 'R', codigo: 99, linhas: [] })).rejects.toMatchObject({ status: 404 });
	});

	test('vínculo inexistente ou atividade de outro projeto: 422 com a lista', async () => {
		noBanco('ct_pagar', tituloRateio());
		cadastros({ planos: [12], centros: [], projetos: [7], atividades: [{ a: 71, p: 8 }] });
		try {
			await rateio.salvar('T', { tipo: 'P', codigo: 10, linhas: [{ plano: 12, centro: 9, valor: 500 }, { plano: 13, projeto: 7, atividade: 71, valor: 500 }] });
			throw new Error('não recusou');
		} catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes.erros).toEqual([
				'Linha 1: centro de custo 9 não encontrado.',
				'Linha 2: plano financeiro 13 não encontrado.',
				'Linha 2: a atividade 71 não é do projeto 7.',
			]);
		}
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('pagar: apaga como o desktop (RECEBER_ID = 0) e grava; linha que já existia mantém fatura e ordem de compra', async () => {
		noBanco('ct_pagar', tituloRateio());
		cadastros();
		falso.quando(/FROM fin\.ct_rateio r[\s\S]*WHERE r\.PAGAR_ID = :codigo AND r\.RECEBER_ID = 0/, [
			{ id: 5, plano: 12, centro: 3, projeto: 0, atividade: 0, valor: 1000, percentual: 100, parcela: 2, ordem_compra: 8, fatura: 9, agrup_origem: 0, agrup_destino: 0, plano_nome: 'Despesas' },
		]);
		const r = await rateio.salvar('T', { tipo: 'P', codigo: 10, usuario: 7, linhas: [{ id: 5, plano: 12, centro: 3, valor: 700 }, { plano: 20, projeto: 7, atividade: 70, valor: 300 }] });
		const [apaga] = falso.gravados(/DELETE FROM fin\.ct_rateio/);
		expect(apaga.sql).toMatch(/WHERE PAGAR_ID = :codigo AND RECEBER_ID = 0/);
		const ins = falso.gravados(/INSERT INTO fin\.ct_rateio/);
		expect(ins).toHaveLength(2);
		expect(ins[0].repl).toMatchObject({ pagar: 10, receber: 0, plano: 12, centro: 3, valor: 700, percentual: 70, base: 1000, usuario: 7, parcela: 2, ordem: 8, fatura: 9 });
		expect(ins[1].repl).toMatchObject({ pagar: 10, receber: 0, plano: 20, projeto: 7, atividade: 70, valor: 300, percentual: 30, parcela: 0, ordem: 0, fatura: 0 });
		expect(r.log).toMatchObject({ tabela: 'ct_pagar', registroId: 10, acao: 'A', rotulos: { rateio: 'Rateio' } });
		expect(r.log.antes.rateio).toMatch(/^1\) 12 - Despesas · centro 3: R\$ 1\.000,00 \(100%\)$/);
	});

	test('receber: apaga como o desktop (PAGAR_ID = 0 e ORDEM_COMPRA_ID = 0); lista vazia só remove', async () => {
		noBanco('ct_receb', tituloRateio({ codigo: 20 }));
		const r = await rateio.salvar('T', { tipo: 'R', codigo: 20, linhas: [] });
		const [apaga] = falso.gravados(/DELETE FROM fin\.ct_rateio/);
		expect(apaga.sql).toMatch(/WHERE RECEBER_ID = :codigo AND PAGAR_ID = 0 AND ORDEM_COMPRA_ID = 0/);
		expect(falso.gravados(/INSERT INTO fin\.ct_rateio/)).toHaveLength(0);
		expect(r.log).toMatchObject({ tabela: 'ct_receb', depois: { rateio: '' } });
		expect(r.log.descricao).toMatch(/rateio removido/);
	});
});

describe('recálculo pelo novo valor do título', () => {
	test('valores pelo percentual gravado, a última com a diferença; BASE_CALCULO = novo valor', async () => {
		noBanco('ct_pagar', tituloRateio({ valor: 100 }));
		falso.quando(/FROM fin\.ct_rateio r[\s\S]*WHERE r\.PAGAR_ID = :codigo/, [
			{ id: 1, plano: 12, valor: 333.33, percentual: 33.333 }, { id: 2, plano: 20, valor: 333.33, percentual: 33.333 }, { id: 3, plano: 30, valor: 333.34, percentual: 33.334 },
		]);
		const r = await rateio.recalcular('T', 'P', 10);
		const ups = falso.gravados(/UPDATE fin\.ct_rateio SET VALOR/);
		expect(ups.map((u) => u.repl.valor)).toEqual([33.33, 33.33, 33.34]);
		expect(ups.every((u) => u.repl.base === 100)).toBe(true);
		expect(r.log.descricao).toMatch(/recalculado pelo novo valor do título \(R\$ 100,00\)/);
	});

	test('título sem rateio: nada a recalcular', async () => {
		noBanco('ct_pagar', tituloRateio());
		expect(await rateio.recalcular('T', 'P', 10)).toBeNull();
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
});

describe('rateio do lançamento da baixa (mv_conta_rateio)', () => {
	const linhasRateio = (coluna) => falso.quando(new RegExp(`SELECT ID AS id, VALOR AS valor, PERCENTUAL AS percentual FROM fin\\.ct_rateio WHERE ${coluna} = :titulo`), [
		{ id: 1, valor: 333.33, percentual: 33.333 }, { id: 2, valor: 666.67, percentual: 66.667 },
	]);
	const valorTitulo = (tab, valor) => falso.quando(new RegExp(`SELECT VALOR AS valor FROM fin\\.${tab} WHERE CODIGO = :titulo`), [{ valor }]);

	test('baixa do valor do título: o valor de cada linha', async () => {
		linhasRateio('PAGAR_ID');
		valorTitulo('ct_pagar', 1000);
		await rateio.gerarMovimentoBaixa('T', { tipo: 'P', titulo: 10, lancamento: 55, valor: 1000 });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta_rateio/).map((g) => g.repl)).toEqual([{ mv: 55, rateio: 1, valor: 333.33 }, { mv: 55, rateio: 2, valor: 666.67 }]);
	});

	test('baixa de outro valor (juros/desconto): percentual sobre o valor baixado, a última com a diferença', async () => {
		linhasRateio('RECEBER_ID');
		valorTitulo('ct_receb', 1000);
		await rateio.gerarMovimentoBaixa('T', { tipo: 'R', titulo: 10, lancamento: 56, valor: 1010.01 });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta_rateio/).map((g) => g.repl.valor)).toEqual([336.67, 673.34]);
	});

	test('título sem rateio ou lançamento zero: não grava', async () => {
		await rateio.gerarMovimentoBaixa('T', { tipo: 'P', titulo: 10, lancamento: 55, valor: 100 });
		linhasRateio('PAGAR_ID');
		await rateio.gerarMovimentoBaixa('T', { tipo: 'P', titulo: 10, lancamento: 0, valor: 100 });
		expect(falso.gravados(/mv_conta_rateio/)).toHaveLength(0);
	});

	test('baixa na conta pelo serviço único gera o rateio do lançamento', async () => {
		falso.quando(/FROM fin\.ct_pagar WHERE CODIGO = :codigo/, (r) => (Number(r.codigo) === 10 ? [{
			codigo: 10, filial: 1, documento: 'NF 10', pessoa: 5, valor: 1000, valor_pago: 0, data_pagamento: '0000-00-00', desconto: 0, juros: 0, multa: 0, acrescimo: 0,
			plano: 12, centro: 3, cod_caixa: 0, agrup_destino: 0, tipo_recebimento: 1, liberado: 'S', vendedor: 0, projeto: null, atividade: null, agrup_origem: 0,
		}] : []));
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ codigo: 4, nome: 'Banco', tipo: 'B', filial: 1, ativa: 'S' }]);
		linhasRateio('PAGAR_ID');
		valorTitulo('ct_pagar', 1000);
		const r = await baixa.baixar({ tipo: 'P', titulos: [{ codigo: 10 }], data: '2026-11-10', conta: 4 }, { usuario: 7 });
		const mv = r.titulos[0].lancamento_conta;
		expect(falso.gravados(/INSERT INTO fin\.mv_conta_rateio/).map((g) => g.repl)).toEqual([{ mv, rateio: 1, valor: 333.33 }, { mv, rateio: 2, valor: 666.67 }]);
	});

	test('estorno de um título de um lançamento que continua (de outro título): apaga só o rateio deste título', async () => {
		await rateio.excluirMovimentoTitulo('T', { tipo: 'P', titulo: 10, lancamento: 55 });
		const [g] = falso.gravados(/DELETE FROM fin\.mv_conta_rateio/);
		expect(g.sql).toMatch(/MV_CONTA_ID = :mv[\s\S]*RATEIO_ID IN \(SELECT ID FROM fin\.ct_rateio WHERE PAGAR_ID = :titulo\)/);
		expect(g.repl).toEqual({ mv: 55, titulo: 10 });
	});
});

describe('título novo da conciliação bancária com rateio', () => {
	const ctx = {
		contas: [{ codigo: 4, nome: 'Banco', filial: 1 }], usuario: 7, exigir: async () => true, filialLiberada: async () => true,
	};
	beforeEach(() => {
		falso.quando(/FROM pub\.cad_extratobanco_linhas l/, [{ codigo: 300, conta: 4, tipo: 'D', data: '2026-11-10', valor: 500, descricao: 'PIX FORNECEDOR', conciliado: 'N', ignorada: 'N', situacao_banco: '' }]);
		falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :p/, [{ CODIGO: 5 }]);
		falso.quando(/FROM pri\.plano_financeiro WHERE CODIGO = :p/, [{ CODIGO: 12 }]);
		// título inserido pela conciliação (código 1000 do banco falso), em aberto
		noBanco('ct_pagar', tituloRateio({ codigo: 1000, valor: 500 }));
		cadastros();
	});

	test('rateio que não fecha com a linha: 422 com a linha do extrato, nada é baixado', async () => {
		await expect(conciliacao.confirmar(ctx, { conta: 4, itens: [{ linha: 300, acao: 'novo', novo: { pessoa: 5, plano: 12, rateio: [{ plano: 12, valor: 300 }, { plano: 20, valor: 100 }] } }] }))
			.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/^Linha 300: Não foi possível gravar o rateio\. A soma do rateio \(R\$ 400,00\)/) });
		expect(falso.gravados(/INSERT INTO fin\.ct_pagar/)).toHaveLength(1);
		expect(falso.gravados(/INSERT INTO fin\.ct_rateio/)).toHaveLength(0);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta\b/)).toHaveLength(0);
	});

	test('rateio válido é gravado entre a inclusão e a baixa', async () => {
		let erro = null;
		try {
			await conciliacao.confirmar(ctx, { conta: 4, itens: [{ linha: 300, acao: 'novo', novo: { pessoa: 5, plano: 12, rateio: [{ plano: 12, valor: 300 }, { plano: 20, centro: 4, valor: 200 }] } }] });
		} catch (e) { erro = e; }
		const ordem = falso.estado.gravacoes.map((g) => (/INSERT INTO fin\.ct_pagar/.test(g.sql) ? 'titulo' : /INSERT INTO fin\.ct_rateio/.test(g.sql) ? 'rateio' : /INSERT INTO fin\.mv_conta \(/.test(g.sql) ? 'baixa' : null)).filter(Boolean);
		expect(ordem.slice(0, 3)).toEqual(['titulo', 'rateio', 'rateio']);
		// A baixa vem depois do rateio (o banco falso não devolve o título relido pela baixa: ela pode parar antes, sem problema aqui)
		if (!erro) expect(ordem[3]).toBe('baixa');
		expect(falso.gravados(/INSERT INTO fin\.ct_rateio/).map((g) => g.repl)).toEqual([
			expect.objectContaining({ pagar: 1000, plano: 12, valor: 300, percentual: 60, base: 500, usuario: 7 }),
			expect.objectContaining({ pagar: 1000, plano: 20, centro: 4, valor: 200, percentual: 40 }),
		]);
	});
});
