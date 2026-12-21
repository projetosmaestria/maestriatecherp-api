/*
 * Testes da Transação de pagamentos com recebimentos (services/financeiro/transacao_recebimento.js e
 * services/financeiro/baixa/transacao_titulos.js), sem banco: plano da compensação (ordem crescente de valor, parcial e
 * títulos de fora), filtros e cadastro, efetivação no caixa e na conta, estorno e as recusas, com o banco falso de
 * test/financeiro/banco_falso.js. Rodar: npx jest test/financeiro/transacao_recebimento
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
const baixa = require('../../services/financeiro/baixa');
const motor = require('../../services/financeiro/alcada/motor');
const servico = require('../../services/financeiro/transacao_recebimento');

const tt = baixa.transacaoTitulos;
const falso = b.__falso;

const titulo = (x = {}) => ({
	codigo: 10, filial: 1, documento: 'NF 1-1', pessoa: 55, valor: 100, valor_pago: 0, data_pagamento: '0000-00-00', desconto: 0, juros: 0, multa: 0,
	acrescimo: 0, plano: 12, centro: 3, cod_caixa: 0, agrup_destino: 0, agrup_origem: 0, tipo_recebimento: 1, liberado: 'S', vendedor: 7,
	vencimento: '2026-12-30', projeto: null, atividade: null, ...x,
});
const sessao = (x = {}) => ({
	id: 50, caixa: 3, caixa_nome: 'Caixa da loja', filial: 1, operador: 7, operador_nome: 'Operador', situacao: 'A', chave_conta: 0,
	gravado_dinheiro: 0, gravado_cheque_recebido: 0, gravado_cartao: 0, gravado_pix: 0, gravado_cheque_emitido: 0, gravado_credito_cliente: 0, gravado_credito_fornecedor: 0, ...x,
});
/** Títulos de uma tabela respondidos pelo código (titulo.ler). */
const titulosNoBanco = (tab, lista) => falso.quando(new RegExp(`FROM fin\\.${tab} WHERE CODIGO = :codigo`), (r) => lista.filter((t) => t.codigo === Number(r.codigo)).map((t) => ({ ...t })));
const caixaAberto = (s) => falso.quando(/WHERE MC\.COD_VEND = :usuario AND MC\.STATUS = 'A'/, s ? [s] : []);
const contaNoBanco = (c) => falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, c ? [c] : []);

beforeEach(() => {
	falso.limpar();
	jest.spyOn(motor, 'comMotor').mockImplementation(async (t, rotina) => rotina());
	jest.spyOn(motor, 'herdarAutorizacao').mockResolvedValue();
	jest.spyOn(motor, 'bloqueioDoTitulo').mockResolvedValue(null);
	falso.quando(/FROM information_schema\.COLUMNS/, [{ c: 'CODIGO' }, { c: 'VALOR' }, { c: 'VENCIMENTO' }]);
});
afterEach(() => jest.restoreAllMocks());

describe('plano da compensação (regra pura)', () => {
	test('o lado maior baixa em ordem crescente de valor até o compensado; o que passa vira parcial', () => {
		const p = tt.planejar([{ codigo: 1, valor: 100 }, { codigo: 2, valor: 50 }], [{ codigo: 9, valor: 120 }]);
		expect(p).toMatchObject({ total_receber: 150, total_pagar: 120, compensado: 120, diferenca: 30 });
		expect(p.receber.baixados).toEqual([{ codigo: 2, valor: 50, pago: 50, restante: 0 }, { codigo: 1, valor: 100, pago: 70, restante: 30 }]);
		expect(p.receber.parcial).toMatchObject({ codigo: 1, pago: 70, restante: 30 });
		expect(p.pagar.baixados).toEqual([{ codigo: 9, valor: 120, pago: 120, restante: 0 }]);
		expect(p.pagar.parcial).toBeNull();
	});

	test('títulos que sobram depois do compensado ficam de fora (o desktop tira da transação)', () => {
		const p = tt.planejar([{ codigo: 3, valor: 200 }, { codigo: 1, valor: 10 }, { codigo: 2, valor: 20 }], [{ codigo: 9, valor: 25 }]);
		expect(p.receber.baixados.map((x) => [x.codigo, x.pago])).toEqual([[1, 10], [2, 15]]);
		expect(p.receber.parcial).toMatchObject({ codigo: 2, restante: 5 });
		expect(p.receber.fora.map((x) => x.codigo)).toEqual([3]);
		expect(p.diferenca).toBe(205);
	});

	test('totais iguais: tudo baixado, sem parcial; centavos sem erro de arredondamento', () => {
		const p = tt.planejar([{ codigo: 1, valor: 0.1 }, { codigo: 2, valor: 0.2 }], [{ codigo: 9, valor: 0.3 }]);
		expect(p.compensado).toBe(0.3);
		expect(p.receber.parcial).toBeNull();
		expect(p.pagar.parcial).toBeNull();
		expect(p.receber.baixados.map((x) => x.pago)).toEqual([0.1, 0.2]);
	});

	test('valor devido = valor − desconto + juros + multa + acréscimo', () => {
		expect(tt.devido(titulo({ valor: 100, desconto: 10, juros: 2, multa: 1, acrescimo: 0.5 }))).toBe(93.5);
	});
});

describe('filtros e cadastro (regra pura)', () => {
	test('situação e tipo de data inválidos dão 422; texto numérico busca código ou descrição, com curingas escapados', () => {
		expect(() => servico.filtrosDaListagem({ situacao: 'X' })).toThrow(/Situação inválida/);
		expect(() => servico.filtrosDaListagem({ tipo_data: 'X' })).toThrow(/Tipo de data inválido/);
		expect(() => servico.filtrosDaListagem({ data_inicial: '2026-12-10', data_final: '2026-12-01' })).toThrow(/inicial é maior/);
		const f = servico.filtrosDaListagem({ situacao: 'efetuadas', tipo_data: 'baixa', data_inicial: '2026-12-01', texto: '15', cliente: '7' });
		expect(f.where.join(' ')).toMatch(/CODIGO_BAIXA_CONTA.*A\.DATA_BAIXA >= :ini.*A\.CLIENTE_ID = :cliente.*A\.ID = :id OR A\.DESCRICAO LIKE :texto/);
		expect(f.repl).toMatchObject({ ini: '2026-12-01', cliente: 7, id: 15, texto: '%15%' });
		expect(servico.filtrosDaListagem({ texto: '50%_a' }).repl.texto).toBe('%50\\%\\_a%');
		expect(servico.filtrosDaListagem({ situacao: 'PENDENTES' }).where[0]).toMatch(/^NOT \(/);
	});

	test('cadastro lista todos os problemas (422) e limpa códigos repetidos', () => {
		try { servico.validarCadastro({ descricao: ' ', receber: [], pagar: [] }); throw new Error('não recusou'); } catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes).toEqual(['Informe a descrição.', 'Informe a data da baixa.', 'Informe o cliente.', 'Informe o fornecedor.',
				'Selecione pelo menos um título a receber.', 'Selecione pelo menos um título a pagar.']);
		}
		const d = servico.validarCadastro({ descricao: ' Acerto ', data_baixa: '2026-12-18', cliente: '55', fornecedor: 66, receber: [1, '1', 2, 'x'], pagar: [9] });
		expect(d).toEqual({ descricao: 'Acerto', data_baixa: '2026-12-18', cliente: 55, fornecedor: 66, receber: [1, 2], pagar: [9] });
	});

	test('montar: situação, destino, diferença e título gerado', () => {
		const m = servico.montar({ id: 3, descricao: 'X', data_cadastro: '2026-12-01', data_baixa: '0000-00-00', cliente: 5, cliente_nome: 'C', fornecedor: 6, fornecedor_nome: 'F',
			cod_baixa_conta: 0, cod_baixa_caixa: 88, receber_gerado: 0, pagar_gerado: 41, total_receber: '100.10', total_pagar: '150', qtd_receber: 2, qtd_pagar: 1 });
		expect(m).toMatchObject({ situacao: 'EFETUADA', destino: 'CAIXA', cod_baixa: 88, data_baixa: '', diferenca: -49.9, pagar_gerado: 41 });
	});
});

describe('efetivação (baixa/transacao_titulos.compensar)', () => {
	const pedido = (x = {}) => ({ transacao: 15, receber: [1, 2], pagar: [9], cliente: 55, fornecedor: 66, data: '2026-12-16', usuario: 7, ...x });
	const cenario = () => {
		titulosNoBanco('ct_receb', [titulo({ codigo: 1, valor: 100, documento: 'R1' }), titulo({ codigo: 2, valor: 50, documento: 'R2' })]);
		titulosNoBanco('ct_pagar', [titulo({ codigo: 9, valor: 120, pessoa: 66, documento: 'P9', plano: 30, centro: 4 })]);
	};

	test('com o caixa aberto: lança no caixa (dinheiro), um COD_BAIXA, baixa parcial dividindo o título e regrava os saldos', async () => {
		cenario();
		caixaAberto(sessao());
		const r = await tt.compensar('T', pedido({ vencimentoRestante: '2027-01-15' }));
		expect(r.destino).toMatchObject({ tipo: 'caixa', sessao: 50 });
		expect(r.cod_baixa).toBe(777);
		const caixa = falso.gravados(/INSERT INTO fin\.mv_caixa/).map((g) => [g.repl.tipo, g.repl.especie, g.repl.valor]);
		expect(caixa).toEqual([['C', 'D', 50], ['C', 'D', 70], ['D', 'D', 120]]);
		expect(falso.gravados(/INSERT INTO fin\.mv_caixa/)[0].repl.historico).toBe('Código da transação de Contas a Pagar com Contas a Receber: 15');
		expect(falso.gravados(/INSERT INTO fin\.caixas_mvtos/).map((g) => [g.repl.tipo, g.repl.titulo, g.repl.codBaixa])).toEqual([['R', 2, 777], ['R', 1, 777], ['P', 9, 777]]);
		// Parcial: cópia com o restante (vencimento escolhido) e o original com o valor pago
		expect(falso.gravados(/INSERT INTO fin\.ct_receb \(`VALOR`, `VENCIMENTO`\)/)[0].repl).toMatchObject({ restante: 30, venc: '2027-01-15', codigo: 1 });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET VALOR = :valor, PARCIAL = 'S'/)[0].repl).toMatchObject({ valor: 70, codigo: 1 });
		const baixas = falso.gravados(/UPDATE fin\.ct_(receb|pagar) SET DATA_PGTO/).map((g) => [g.repl.codigo, g.repl.valor, g.repl.data, g.repl.caixa]);
		expect(baixas).toEqual([[2, 50, '2026-12-16', 50], [1, 70, '2026-12-16', 50], [9, 120, '2026-12-16', 50]]);
		expect(r.gerado).toMatchObject({ tipo: 'R', valor: 30, original: 1 });
		expect(r.fora).toEqual({ R: [], P: [] });
		expect(falso.gravados(/UPDATE fin\.mov_caixa SET SALDO_DINHEIRO/)).toHaveLength(1);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)).toHaveLength(0);
	});

	test('sem caixa: lança na conta na data da baixa, com o plano e o centro de custo do título', async () => {
		cenario();
		caixaAberto(null);
		contaNoBanco({ codigo: 4, nome: 'Banco', tipo: 'B', filial: 1, ativa: 'S' });
		const r = await tt.compensar('T', pedido({ conta: 4 }));
		expect(r.destino).toMatchObject({ tipo: 'conta', conta: 4 });
		const mv = falso.gravados(/INSERT INTO fin\.mv_conta/).map((g) => [g.repl.tipo, g.repl.valor, g.repl.data, g.repl.plano, g.repl.centro]);
		expect(mv).toEqual([['C', 50, '2026-12-16', 12, 3], ['C', 70, '2026-12-16', 12, 3], ['D', 120, '2026-12-16', 30, 4]]);
		expect(falso.gravados(/INSERT INTO fin\.contas_mvtos/).map((g) => g.repl.codBaixa)).toEqual([777, 777, 777]);
		expect(falso.gravados(/UPDATE fin\.ct_mvto SET SALDO_SISTEMA/)).toHaveLength(3);
	});

	test('sem caixa e sem conta (422); conta do tipo caixa (422)', async () => {
		cenario();
		caixaAberto(null);
		await expect(tt.compensar('T', pedido())).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/informe a conta/) });
		contaNoBanco({ codigo: 5, nome: 'Caixa', tipo: 'C' });
		await expect(tt.compensar('T', pedido({ conta: 5 }))).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/é um caixa/) });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/)).toHaveLength(0);
	});

	test('recusa título já baixado, de outra pessoa, inexistente, em alçada e sem um dos lados', async () => {
		caixaAberto(sessao());
		titulosNoBanco('ct_pagar', [titulo({ codigo: 9, pessoa: 66 })]);
		titulosNoBanco('ct_receb', [titulo({ codigo: 1, valor_pago: 10, data_pagamento: '2026-12-01' })]);
		await expect(tt.compensar('T', pedido({ receber: [1] }))).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/já foi baixado/) });
		titulosNoBanco('ct_receb', [titulo({ codigo: 1, pessoa: 99 })]);
		await expect(tt.compensar('T', pedido({ receber: [1] }))).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/não é mais do cliente/) });
		await expect(tt.compensar('T', pedido({ receber: [8] }))).rejects.toMatchObject({ status: 404 });
		titulosNoBanco('ct_receb', [titulo({ codigo: 1 })]);
		motor.bloqueioDoTitulo.mockResolvedValue({ situacao: 'A', mensagem: 'O título a pagar 9 está aguardando aprovação por alçada.' });
		await expect(tt.compensar('T', pedido({ receber: [1] }))).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/alçada/) });
		await expect(tt.compensar('T', pedido({ pagar: [] }))).rejects.toMatchObject({ status: 422 });
		expect(falso.gravados(/UPDATE fin\.ct_(receb|pagar) SET DATA_PGTO/)).toHaveLength(0);
	});
});

describe('estorno (baixa/transacao_titulos.desfazer)', () => {
	const estornarTitulo = jest.fn(async ({ tipo, codigo }) => ({ codigo, documento: `D${codigo}`, tipo }));
	beforeEach(() => estornarTitulo.mockClear());

	test('estorna a baixa de cada título e devolve o restante ao título original', async () => {
		titulosNoBanco('ct_receb', [
			titulo({ codigo: 1, valor: 70, valor_pago: 70, data_pagamento: '2026-12-16', documento: 'R1' }), titulo({ codigo: 2, valor: 50, valor_pago: 50, data_pagamento: '2026-12-16' }),
			titulo({ codigo: 40, valor: 30, documento: 'R1' }),
		]);
		titulosNoBanco('ct_pagar', [titulo({ codigo: 9, valor: 120, valor_pago: 120, data_pagamento: '2026-12-16' })]);
		falso.quando(/WHERE o\.CODIGO IN \(:codigos\) AND o\.PARCIAL = 'S'/, [{ codigo: 1 }]);
		falso.quando(/SELECT CODIGO AS codigo, VALOR AS valor, IFNULL\(VALOR_PAGO, 0\) AS valor_pago/, [{ codigo: 40, valor: 30, valor_pago: 0, agrup_destino: 0 }]);
		falso.quando(/SELECT VALOR AS valor FROM fin\.ct_receb WHERE CODIGO = :c FOR UPDATE/, [{ valor: 70 }]);
		const r = await tt.desfazer('T', { receber: [1, 2], pagar: [9], gerado: { tipo: 'R', codigo: 40 }, estornarTitulo });
		expect(estornarTitulo.mock.calls.map(([p, o]) => [p.tipo, p.codigo, o.transaction])).toEqual([['R', 1, 'T'], ['R', 2, 'T'], ['P', 9, 'T']]);
		expect(falso.gravados(/UPDATE fin\.ct_receb SET VALOR = :total, PARCIAL = 'N'/)[0].repl).toMatchObject({ total: 100, c: 1 });
		expect(falso.gravados(/DELETE FROM fin\.ct_receb WHERE CODIGO = :c/)[0].repl).toMatchObject({ c: 40 });
		expect(falso.gravados(/aprovacao_titulo/)).toHaveLength(0);
		expect(r.juntou).toMatchObject({ original: 1, valor: 100, restante: 40, valor_restante: 30 });
	});

	test('recusa (409) com o título gerado já baixado e com a diferença aberta pelo desktop (sem par parcial)', async () => {
		titulosNoBanco('ct_pagar', [titulo({ codigo: 41, valor_pago: 5, data_pagamento: '2026-12-17', documento: 'P9A' })]);
		await expect(tt.desfazer('T', { receber: [1], pagar: [9], gerado: { tipo: 'P', codigo: 41 }, estornarTitulo })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/estorne antes a baixa do título a pagar 41/) });
		titulosNoBanco('ct_pagar', [titulo({ codigo: 41, documento: 'P9A' })]);
		await expect(tt.desfazer('T', { receber: [1], pagar: [9], gerado: { tipo: 'P', codigo: 41 }, estornarTitulo })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/ainda é feito no SAX desktop/) });
		expect(estornarTitulo).not.toHaveBeenCalled();
	});

	test('sem título gerado: só os títulos baixados são estornados', async () => {
		titulosNoBanco('ct_receb', [titulo({ codigo: 1, valor_pago: 10, data_pagamento: '2026-12-16' })]);
		titulosNoBanco('ct_pagar', [titulo({ codigo: 9 })]);
		const r = await tt.desfazer('T', { receber: [1], pagar: [9], gerado: null, estornarTitulo });
		expect(estornarTitulo).toHaveBeenCalledTimes(1);
		expect(r.juntou).toBeNull();
	});
});

describe('transação (services/financeiro/transacao_recebimento)', () => {
	const cabecalho = (x = {}) => ({
		id: 15, descricao: 'Acerto', data_cadastro: '2026-12-10', data_baixa: '2026-12-16', cliente: 55, cliente_nome: 'Cliente', fornecedor: 66, fornecedor_nome: 'Fornecedor',
		cod_baixa_conta: 0, cod_baixa_caixa: 0, receber_gerado: 0, pagar_gerado: 0, total_receber: 150, total_pagar: 120, qtd_receber: 2, qtd_pagar: 1, ...x,
	});
	const cabecalhoNoBanco = (c) => falso.quando(/WHERE A\.ID = :id/, c ? [c] : []);
	const vinculos = (tipo, lista) => falso.quando(new RegExp(`FROM fin\\.${tipo === 'R' ? 'recebimento' : 'pagamento'}_transacao_pgto X JOIN .* WHERE X\\.TRANSACAO_PGTO_ID = :id ORDER BY`), lista);

	test('efetuar: baixa, tira os títulos que não entraram e grava o COD_BAIXA e o título gerado no cabeçalho', async () => {
		cabecalhoNoBanco(cabecalho());
		vinculos('R', [{ codigo: 1, valor: 100 }, { codigo: 2, valor: 50 }, { codigo: 3, valor: 500 }]);
		vinculos('P', [{ codigo: 9, valor: 120 }]);
		titulosNoBanco('ct_receb', [titulo({ codigo: 1, valor: 100 }), titulo({ codigo: 2, valor: 50 }), titulo({ codigo: 3, valor: 500 })]);
		titulosNoBanco('ct_pagar', [titulo({ codigo: 9, valor: 120, pessoa: 66 })]);
		caixaAberto(sessao());
		const r = await servico.efetuar(15, { usuario: 7 });
		expect(r.plano.compensado).toBe(120);
		expect(falso.gravados(/DELETE FROM fin\.recebimento_transacao_pgto WHERE TRANSACAO_PGTO_ID = :id AND RECEBIMENTO_ID IN/)[0].repl).toMatchObject({ id: 15, lista: [3] });
		const [up] = falso.gravados(/UPDATE fin\.transacao_pgto SET CODIGO_BAIXA_CAIXA = :caixa/);
		expect(up.repl).toMatchObject({ caixa: 777, conta: null, receber: r.gerado.codigo, pagar: null, id: 15 });
		expect(r.gerado).toMatchObject({ tipo: 'R', valor: 30, original: 1 });
		expect(falso.gravados(/SELECT ID FROM fin\.transacao_pgto WHERE ID = :id FOR UPDATE/)).toHaveLength(0);
		expect(falso.consultar.mock.calls.some(([sql]) => /SELECT ID FROM fin\.transacao_pgto WHERE ID = :id FOR UPDATE/.test(sql))).toBe(true);
	});

	test('efetuar/excluir/alterar recusam transação efetuada (409); estornar recusa a pendente; inexistente é 404', async () => {
		cabecalhoNoBanco(cabecalho({ cod_baixa_conta: 31 }));
		await expect(servico.efetuar(15, { usuario: 7 })).rejects.toMatchObject({ status: 409 });
		await expect(servico.excluir(15)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/estorná-la antes/) });
		await expect(servico.gravar({ descricao: 'X', data_baixa: '2026-12-18', cliente: 55, fornecedor: 66, receber: [1], pagar: [9] }, { id: 15 })).rejects.toMatchObject({ status: 409 });
		cabecalhoNoBanco(cabecalho());
		await expect(servico.estornar(15)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/ainda não foi efetuada/) });
		cabecalhoNoBanco(null);
		await expect(servico.estornar(15)).rejects.toMatchObject({ status: 404 });
	});

	test('estornar: desfaz as baixas e limpa o COD_BAIXA e o título gerado', async () => {
		cabecalhoNoBanco(cabecalho({ cod_baixa_conta: 31 }));
		vinculos('R', [{ codigo: 1 }]);
		vinculos('P', [{ codigo: 9 }]);
		titulosNoBanco('ct_receb', [titulo({ codigo: 1, valor_pago: 120, data_pagamento: '2026-12-16' })]);
		titulosNoBanco('ct_pagar', [titulo({ codigo: 9, valor_pago: 120, data_pagamento: '2026-12-16' })]);
		const estornar = jest.spyOn(baixa, 'estornar').mockImplementation(async ({ tipo, codigo }) => ({ codigo, documento: 'D' }));
		const r = await servico.estornar(15);
		expect(estornar).toHaveBeenCalledTimes(2);
		expect(r.estornos.map((x) => [x.tipo, x.codigo])).toEqual([['R', 1], ['P', 9]]);
		expect(falso.gravados(/UPDATE fin\.transacao_pgto SET CODIGO_BAIXA_CAIXA = NULL, CODIGO_BAIXA_CONTA = NULL/)).toHaveLength(1);
	});

	test('gravar: recusa título de outra transação, de outra pessoa ou baixado (422) e grava cabeçalho e vínculos', async () => {
		falso.quando(/FROM pub\.cad_clie WHERE CODIGO = :codigo/, [{ CODIGO: 55 }]);
		falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :codigo/, [{ CODIGO: 66 }]);
		falso.quando(/FROM fin\.ct_receb C WHERE C\.CODIGO IN \(:lista\) FOR UPDATE/, [{ codigo: 1, pessoa: 55, filial: 1, documento: 'R1', aberto: 'S', outra: 12, desta: 'N' }, { codigo: 2, pessoa: 77, filial: 1, aberto: 'S', desta: 'N' }]);
		falso.quando(/FROM fin\.ct_pagar C WHERE C\.CODIGO IN \(:lista\) FOR UPDATE/, [{ codigo: 9, pessoa: 66, filial: 1, aberto: 'N', desta: 'N' }]);
		const corpo = { descricao: 'Acerto', data_baixa: '2026-12-18', cliente: 55, fornecedor: 66, receber: [1, 2], pagar: [9] };
		try { await servico.gravar(corpo); throw new Error('não recusou'); } catch (e) {
			expect(e.status).toBe(422);
			expect(e.message).toMatch(/R1\) já está na transação 12/);
		}
		await expect(servico.gravar({ ...corpo, receber: [2] })).rejects.toMatchObject({ message: expect.stringMatching(/não é do cliente informado/) });
		falso.quando(/FROM fin\.ct_receb C WHERE C\.CODIGO IN \(:lista\) FOR UPDATE/, [{ codigo: 1, pessoa: 55, filial: 1, aberto: 'S', desta: 'N' }]);
		await expect(servico.gravar({ ...corpo, receber: [1] })).rejects.toMatchObject({ message: expect.stringMatching(/título a pagar 9 não está em aberto/) });
		falso.quando(/FROM fin\.ct_pagar C WHERE C\.CODIGO IN \(:lista\) FOR UPDATE/, [{ codigo: 9, pessoa: 66, filial: 2, aberto: 'S', desta: 'N' }]);
		await expect(servico.gravar({ ...corpo, receber: [1] }, { filiais: [1] })).rejects.toMatchObject({ message: expect.stringMatching(/título a pagar 9 não foi encontrado/) });
		falso.estado.gravacoes = [];
		const r = await servico.gravar({ ...corpo, receber: [1] });
		expect(r.id).toBeGreaterThanOrEqual(1000);
		expect(falso.gravados(/INSERT INTO fin\.transacao_pgto/)[0].repl).toMatchObject({ descricao: 'Acerto', data: '2026-12-18', cliente: 55, fornecedor: 66 });
		expect(falso.gravados(/INSERT INTO fin\.recebimento_transacao_pgto/).map((g) => g.repl.c)).toEqual([1]);
		expect(falso.gravados(/INSERT INTO fin\.pagamento_transacao_pgto/).map((g) => g.repl.c)).toEqual([9]);
	});

	test('listagem tira transações com título de empresa não liberada e limita a página', async () => {
		falso.quando(/SELECT COUNT\(\*\) AS total/, [{ total: 1 }]);
		falso.quando(/ORDER BY/, [cabecalho()]);
		const r = await servico.listar({ limit: 9999, ordem: 'cliente', direcao: 'asc' }, { filiais: [1, 2] });
		expect(r.total).toBe(1);
		const [sql, repl] = falso.consultar.mock.calls.find(([s]) => /ORDER BY/.test(s));
		expect(sql).toMatch(/NOT EXISTS .*C\.FILIAL NOT IN \(:filiais\)/s);
		expect(sql).toMatch(/ORDER BY CL\.NOME ASC, A\.ID DESC LIMIT 0, 500/);
		expect(repl.filiais).toEqual([1, 2]);
	});
});
