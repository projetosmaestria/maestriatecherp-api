/*
 * Testes da antecipação de cartões recebidos (services/financeiro/antecipacao_cartao e
 * controllers/financeiro/antecipacao_cartao.js), sem banco: regras da tela (as do SpeedButton3Click do
 * AntecipaCartoes.pas), cálculo dos valores, histórico, inclusão/alteração reservando os recebíveis, exclusão,
 * efetivação (pagamentos das tarifas/juros, crédito na conta, recebíveis conciliados e comissão) e estorno (com a
 * recusa quando o lançamento já está no extrato bancário), permissões 157.xx com o caminho e a auditoria.
 * Rodar: npx jest test/financeiro/antecipacao_cartao
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error {
		constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
	}
	const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
	return {
		consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn(), comTravaCodBaixa: jest.fn(async (fn) => fn()),
		FIN: () => 'dp_financeiro', PRI: () => 'dp_principal', PUB: () => 'dp_publico',
		agora: () => ({ data: '2026-12-07', hora: '10:11:12' }), r2,
		moeda: (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
		dataBr: (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''),
		dataValida: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : ''),
		ErroBaixa,
	};
});
jest.mock('../../services/financeiro/baixa', () => ({
	gerarPagamentoBaixado: jest.fn(),
	excluirPagamentoGerado: jest.fn(async () => {}),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ' AND E.FILIAL IN (1)') }));
jest.mock('../../services/financeiro/contas_acesso', () => ({ condicaoCompleta: jest.fn(async () => ' AND ct.CODIGO IN (3)') }));

const b = require('../../services/financeiro/baixa/banco');
const baixa = require('../../services/financeiro/baixa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const antecipacao = require('../../services/financeiro/antecipacao_cartao');
const regras = require('../../services/financeiro/antecipacao_cartao/regras');
const controller = require('../../controllers/financeiro/antecipacao_cartao');

const corpo = (extra = {}) => ({
	conta: 3, cartao: 1, data_antecipacao: '2026-12-07', recebiveis: [11, 12], recebido: '180,00', plano_dinheiro: 40, centro: '',
	empresa: 1, fornecedor: 5, tipo_pagamento: 2, plano_tarifa: 41, desmembrar: false, observacao: 'Banco teste', ...extra,
});

describe('regras', () => {
	test('normaliza o pedido e lista as exigências do desktop de uma vez, na ordem', () => {
		const { dados, problemas } = regras.normalizar(corpo({ recebiveis: ['11', 11, '12', 'x'], data_antecipacao: '07/12/2026', desmembrar: 'S', desmembramento: { empresa: 1, fornecedor: 6, tipo_pagamento: 2, plano: 42 } }));
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ recebiveis: [11, 12], recebido: 180, data_antecipacao: '2026-12-07', desmembrar: true, desmembramento: { fornecedor: 6, plano: 42 } });
		expect(regras.normalizar({ desmembrar: true, recebido: '0' }).problemas).toEqual([
			'Selecione ao menos um recebível de cartão.', 'Informe a conta da antecipação.', 'Informe o valor recebido na antecipação (maior que zero).',
			'Informe uma data da antecipação válida.', 'Informe a empresa do pagamento das tarifas/juros.', 'Informe o fornecedor do pagamento das tarifas/juros.',
			'Informe o tipo de pagamento das tarifas/juros.', 'Informe o cartão da antecipação.', 'Informe o plano financeiro do dinheiro.',
			'Informe o plano financeiro das tarifas/juros.', 'Informe a empresa do pagamento dos juros de antecipação.',
			'Informe o fornecedor do pagamento dos juros de antecipação.', 'Informe o tipo de pagamento dos juros de antecipação.',
			'Informe o plano financeiro dos juros de antecipação.',
		]);
	});

	test('valores: bruto, taxas do cartão, líquido, juros de antecipação e total, como os campos do desktop', () => {
		const calc = regras.calcular([{ bruto: 100, taxa: 2.5 }, { bruto: 100, taxa: 2.5 }], 180);
		expect(calc).toEqual({ quantidade: 2, bruto: 200, liquido: 195, recebido: 180, taxas_cartao: 5, juros_antecipacao: 15, total_juros: 20 });
		expect(regras.conferirValores(calc, true)).toEqual([]);
		expect(regras.conferirValores({ ...calc, recebido: 201 }, false)[0]).toMatch(/não pode passar do valor bruto/);
		expect(regras.conferirValores({ ...calc, recebido: 197 }, false)).toEqual([]);
		expect(regras.conferirValores({ ...calc, recebido: 197 }, true)[0]).toMatch(/não pode passar do valor líquido/);
	});

	test('histórico com o prefixo do desktop e observação sem o prefixo (também nos gravados pelo desktop)', () => {
		const h = regras.historico({ cartao: '0001/VISA-CRÉDITO-ADM', dataFinal: '2027-01-05', observacao: 'Banco teste' });
		expect(h).toBe('Antecipação do cartão: 0001/VISA-CRÉDITO-ADM com data final: 05/01/2027. Banco teste');
		expect(regras.observacaoDe(h)).toBe('Banco teste');
		expect(regras.observacaoDe('Antecipacao do cartao: 0002/MASTER-DÉBITO com data final: 01/02/2026. ')).toBe('');
		expect(regras.descricaoCartao({ cartao: 2, nome: 'ELO', tipo: 'C', financiamento: 'L' })).toBe('0002/ELO-CRÉDITO-LOJA');
	});

	test('pagamentos gerados ao efetuar: um só (TOTAL_JUROS) ou dois com os juros desmembrados', () => {
		const a = { desmembrar: false, total_juros: 20, valor_juros: 5, valor_desmembramento: 15, empresa: 1, fornecedor: 5, tipo_pagamento: 2, plano_tarifa: 41,
			desmembramento: { empresa: 1, fornecedor: 6, tipo_pagamento: 3, plano: 42 } };
		expect(regras.pagamentos(a)).toEqual([{ qual: 'tarifa', valor: 20, filial: 1, fornecedor: 5, tipoPagamento: 2, plano: 41 }]);
		expect(regras.pagamentos({ ...a, desmembrar: true })).toEqual([
			{ qual: 'desmembramento', valor: 15, filial: 1, fornecedor: 6, tipoPagamento: 3, plano: 42 },
			{ qual: 'tarifa', valor: 5, filial: 1, fornecedor: 5, tipoPagamento: 2, plano: 41 },
		]);
		expect(regras.pagamentos({ ...a, desmembrar: true, valor_desmembramento: 0 })).toEqual([{ qual: 'tarifa', valor: 20, filial: 1, fornecedor: 5, tipoPagamento: 2, plano: 41 }]);
		expect(regras.pagamentos({ ...a, total_juros: 0 })).toEqual([]);
	});
});

// ------------------------------------------------------------------ banco simulado
let regrasSql = [];
let comandos = [];
const quando = (padrao, resposta) => regrasSql.unshift([padrao, resposta]);
const ACESSO = { contas: ' AND ct.CODIGO IN (3)', empresas: ' AND E.FILIAL IN (1)' };
const RECEBIVEIS = {
	11: { codigo: 11, conta: 3, cartao: 1, bruto: 100, taxa: 2.5, baixado: 'N', antecipacao: 0, credito: '2027-01-05' },
	12: { codigo: 12, conta: 3, cartao: 1, bruto: 100, taxa: 2.5, baixado: 'N', antecipacao: 0, credito: '2027-02-05' },
	13: { codigo: 13, conta: 3, cartao: 1, bruto: 50, taxa: 2.5, baixado: 'N', antecipacao: 77, credito: '2027-02-05' },
	14: { codigo: 14, conta: 3, cartao: 2, bruto: 50, taxa: 2.5, baixado: 'N', antecipacao: 0, credito: '2027-02-05' },
	15: { codigo: 15, conta: 3, cartao: 1, bruto: 50, taxa: 2.5, baixado: 'S', antecipacao: 0, credito: '2027-02-05' },
};
const linhaAntec = (extra = {}) => ({
	codigo: 50, situacao: 'A', conta: 3, conta_nome: 'BANCO A', filial: 1, cartao: 1, cartao_nome: 'VISA', cartao_tipo: 'C', cartao_financiamento: 'A',
	cadastro: '2026-12-01', antecipacao: '2026-12-07', efetivacao: null, data_final: '2027-02-05', bruto: 200, total_juros: 20, valor_juros: 5,
	valor_desmembramento: 15, historico: 'Antecipação do cartão: 0001/VISA-CRÉDITO-ADM com data final: 05/02/2027. Banco teste', centro: 2, centro_nome: 'ADM',
	quantidade: 2, plano_dinheiro: 40, plano_tarifa: 41, empresa: 1, fornecedor: 5, tipo_pagamento: 2, desmembrar: 'N',
	d_empresa: 0, d_fornecedor: 0, d_tipo: 0, d_plano: 0, mvto_din: 0, mvto_tar: 0, mvto_desmembramento: 0, ...extra,
});
const recebivelDaAntec = (codigo, baixado = 'N') => ({ codigo, parcela: 1, bruto: 100, taxa: 2.5, antecipacao: 50, baixado, lancamento: '2026-11-05', credito: '2027-01-05', nsu: '123', autorizacao: 'A1' });

function prepararBanco({ antec = linhaAntec(), comissao = false } = {}) {
	regrasSql = [];
	comandos = [];
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	b.emTransacao.mockImplementation(async (tr, rotina) => rotina('t'));
	b.comTravaCodBaixa.mockImplementation(async (fn) => fn());
	let pagar = 700;
	baixa.gerarPagamentoBaixado.mockImplementation(async () => { pagar += 1; return pagar; });
	const responder = (tipo) => async (sql, repl = {}) => {
		comandos.push({ tipo, sql, repl });
		const regra = regrasSql.find(([padrao]) => padrao.test(sql));
		let resposta = regra ? regra[1] : (tipo === 'consultar' ? [] : 1);
		if (typeof resposta === 'function') resposta = resposta(repl);
		return resposta;
	};
	b.consultar.mockImplementation(responder('consultar'));
	b.executar.mockImplementation(responder('executar'));
	b.inserir.mockImplementation(responder('inserir'));
	quando(/FROM dp_financeiro.ct_mvto ct\s+WHERE ct.CODIGO = :conta/, (r) => ({ 3: [{ codigo: 3, nome: 'BANCO A', tipo: 'B', ativa: 'S' }], 7: [{ codigo: 7, nome: 'CAIXA', tipo: 'C', ativa: 'S' }] }[r.conta] || []));
	quando(/FROM dp_financeiro.ct_cartao WHERE CONTA = :conta AND CARTAO = :cartao/, (r) => (r.conta === 3 && r.cartao === 1 ? [{ cartao: 1, nome: 'VISA', tipo: 'C', financiamento: 'A' }] : []));
	quando(/FROM dp_principal.plano_financeiro WHERE CODIGO = :codigo/, (r) => ({ 40: [{ codigo: 40, nome: 'RECEITA CARTAO', tipo: 'O', ativo: 'S' }], 41: [{ codigo: 41, nome: 'TARIFAS', tipo: 'O', ativo: 'S' }], 42: [{ codigo: 42, nome: 'GRUPO', tipo: 'S', ativo: 'S' }] }[r.codigo] || []));
	quando(/FROM dp_principal.centro_custo WHERE CODIGO/, (r) => ({ 2: [{ codigo: 2, nome: 'ADM', ativo: 'S' }] }[r.codigo] || []));
	quando(/FROM dp_principal.empresas E WHERE E.FILIAL = :f/, (r) => (r.f === 1 ? [{ filial: 1 }] : []));
	quando(/FROM dp_publico.cad_forn WHERE CODIGO = :f/, (r) => ([5, 6].includes(r.f) ? [{ codigo: r.f }] : []));
	quando(/FROM dp_financeiro.tip_rece WHERE CODIGO = :c/, (r) => ([2, 3].includes(r.c) ? [{ codigo: r.c }] : []));
	quando(/FROM dp_financeiro.cartao_mvtos WHERE CODIGO IN \(:lista\)/, (r) => r.lista.map((c) => RECEBIVEIS[c]).filter(Boolean));
	quando(/INSERT INTO dp_financeiro.antec_cartao/, () => 50);
	quando(/FROM dp_financeiro.antec_cartao ac/, (r) => (antec && r.codigo === antec.codigo ? [antec] : []));
	quando(/FROM dp_financeiro.cartao_mvtos cm WHERE cm.COD_ANTECIPACAO = :codigo/, () => [recebivelDaAntec(11, antec && antec.situacao === 'B' ? 'S' : 'N'), recebivelDaAntec(12, antec && antec.situacao === 'B' ? 'S' : 'N')]);
	quando(/FROM dp_principal.parametros/, () => [{ tipo: comissao ? 'P' : 'V', liberacao: 'ACC' }]);
	quando(/INSERT INTO dp_financeiro.mv_conta/, () => 901);
	quando(/FROM dp_financeiro.mv_conta WHERE CODIGO = :id/, (r) => [{ id: r.id, conta: 3, tipo: 'C', valor: 200, conciliado: 'S' }]);
}
const sqls = (tipo) => comandos.filter((x) => x.tipo === tipo).map((x) => ({ sql: x.sql.replace(/\s+/g, ' ').trim(), repl: x.repl }));

describe('inclusão e alteração', () => {
	test('inclui: valores do desktop, DATA_FINAL = maior crédito, histórico com o prefixo e recebíveis reservados', async () => {
		prepararBanco();
		const r = await antecipacao.salvar(corpo({ centro: 2 }), ACESSO);
		expect(r).toMatchObject({ codigo: 50, acao: 'I', logs: [['1', 'ANTECIPAÇÃO DE CARTÕES RECEBIDOS - Código: 50; Data da antecipação: 07/12/2026; Valor: 200,00']] });
		const [ins] = sqls('inserir');
		expect(ins.repl).toMatchObject({
			SITUACAO: 'A', DATA_CADASTRO: '2026-12-07', CONTA: 3, CARTAO: 1, DATA_ANTECIPACAO: '2026-12-07', DATA_FINAL: '2027-02-05',
			TOTAL_GERAL: 200, TOTAL_JUROS: 20, VALOR_JUROS: 5, VALOR_DESMEMBRAMENTO: 15, PLANO_DINHEIRO: 40, PLANO_TARIFA: 41, LIG_ID_CENTROCUSTO: 2,
			EMPRESA: 1, FORNEC_PAG: 5, TIPO_PAG: 2, DESMEMBRAR_JUROS: 'N', FORNECEDOR_DESMEMBRAMENTO: 0,
			HISTORICO: 'Antecipação do cartão: 0001/VISA-CRÉDITO-ADM com data final: 05/02/2027. Banco teste',
		});
		expect(sqls('consultar').find((x) => /cartao_mvtos WHERE CODIGO IN/.test(x.sql)).sql).toMatch(/FOR UPDATE$/);
		expect(sqls('executar').map((x) => [x.sql, x.repl])).toEqual([['UPDATE dp_financeiro.cartao_mvtos SET COD_ANTECIPACAO = :id WHERE CODIGO IN (:lista)', { id: 50, lista: [11, 12] }]]);
	});

	test('recebível de outra antecipação, de outro cartão ou já conciliado: 409 com a lista e nada gravado', async () => {
		prepararBanco();
		await expect(antecipacao.salvar(corpo({ recebiveis: [11, 13, 14, 15, 99] }), ACESSO)).rejects.toMatchObject({
			status: 409,
			detalhes: { erros: ['O recebível 13 já está na antecipação 77.', 'O recebível 14 não é da conta e do cartão escolhidos.', 'O recebível 15 já foi conciliado.', 'Recebível 99 não encontrado.'] },
		});
		expect(sqls('inserir')).toEqual([]);
		expect(sqls('executar')).toEqual([]);
	});

	test('conta caixa, cartão de fora, plano sintético, fornecedor e tipo inexistentes: 422 com tudo', async () => {
		prepararBanco();
		await expect(antecipacao.salvar(corpo({ conta: 7, plano_tarifa: 42, fornecedor: 9, tipo_pagamento: 8, empresa: 4 }), ACESSO)).rejects.toMatchObject({
			status: 422,
			detalhes: { erros: [
				'A conta 7 - CAIXA é do tipo caixa e não recebe antecipação de cartões.', 'O cartão 1 não existe ou está inativo na conta 7 - CAIXA.',
				'Pagamento das tarifas/juros: empresa 4 não encontrada ou não liberada para você.', 'Pagamento das tarifas/juros: fornecedor 9 não encontrado.',
				'Pagamento das tarifas/juros: tipo de pagamento 8 não encontrado ou inativo.', 'Pagamento das tarifas/juros: o plano financeiro 42 - GRUPO não é operacional.',
			] },
		});
	});

	test('valor recebido acima do bruto: 422', async () => {
		prepararBanco();
		await expect(antecipacao.salvar(corpo({ recebido: 250 }), ACESSO)).rejects.toMatchObject({ status: 422, detalhes: { erros: [expect.stringMatching(/não pode passar do valor bruto/)] } });
	});

	test('altera em aberto: solta os recebíveis que saíram e reserva os escolhidos; efetuada não altera', async () => {
		prepararBanco();
		const r = await antecipacao.salvar(corpo({ recebiveis: [11], recebido: 95 }), ACESSO, 50);
		expect(r).toMatchObject({ codigo: 50, acao: 'A', logs: [['2', expect.stringMatching(/Código: 50; .*Valor: 100,00$/)]] });
		const ex = sqls('executar');
		expect(ex[0].sql).toMatch(/^UPDATE dp_financeiro.antec_cartao SET .*TOTAL_GERAL = :TOTAL_GERAL.* WHERE CODIGO = :codigo$/);
		expect(ex[0].repl).toMatchObject({ TOTAL_GERAL: 100, TOTAL_JUROS: 5, DATA_FINAL: '2027-01-05', codigo: 50 });
		expect(ex[0].repl).not.toHaveProperty('DATA_CADASTRO');
		expect(ex.slice(1).map((x) => x.sql)).toEqual([
			'UPDATE dp_financeiro.cartao_mvtos SET COD_ANTECIPACAO = 0 WHERE COD_ANTECIPACAO = :codigo AND CODIGO NOT IN (:lista)',
			'UPDATE dp_financeiro.cartao_mvtos SET COD_ANTECIPACAO = :id WHERE CODIGO IN (:lista)',
		]);
		prepararBanco({ antec: linhaAntec({ situacao: 'B' }) });
		await expect(antecipacao.salvar(corpo(), ACESSO, 50)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/já foi efetuada/) });
		prepararBanco({ antec: null });
		await expect(antecipacao.salvar(corpo(), ACESSO, 50)).rejects.toMatchObject({ status: 404 });
	});

	test('exclui em aberto liberando os recebíveis, com o log do desktop', async () => {
		prepararBanco();
		const r = await antecipacao.excluir(50, ACESSO);
		expect(r.logs).toEqual([['3', 'EXCLUSÃO DA ANTECIPAÇÃO DE CARTÕES - Código: 50; Valor: 200,00; Data de cadastro: 01/12/2026; Data de efetivação: ']]);
		expect(sqls('executar').map((x) => x.sql)).toEqual([
			'UPDATE dp_financeiro.cartao_mvtos SET COD_ANTECIPACAO = 0 WHERE COD_ANTECIPACAO = :codigo',
			'DELETE FROM dp_financeiro.antec_cartao WHERE CODIGO = :codigo',
		]);
	});
});

describe('efetuar e estornar', () => {
	test('efetua: pagamento das tarifas/juros, crédito do bruto conciliado, situação B, recebíveis conciliados e comissão', async () => {
		prepararBanco({ comissao: true });
		const r = await antecipacao.efetuar(50, ACESSO);
		expect(b.comTravaCodBaixa).toHaveBeenCalled();
		expect(baixa.gerarPagamentoBaixado).toHaveBeenCalledTimes(1);
		expect(baixa.gerarPagamentoBaixado.mock.calls[0][2]).toMatchObject({
			data: '2026-12-07', dataLancamento: '2026-12-07', valor: 20, plano: 41, filial: 1, fornecedor: 5, tipoPagamento: 2, conta: 3, centro: 2, documento: '50',
		});
		expect(sqls('inserir')[0].repl).toMatchObject({ conta: 3, tipo: 'C', valor: 200, plano: 40, centro: 2, data: '2026-12-07', conciliado: 'S', conciliacao: '2026-12-07' });
		const ex = sqls('executar');
		expect(ex.map((x) => x.sql)).toEqual([
			'UPDATE dp_financeiro.ct_mvto SET SALDO_SISTEMA = SALDO_SISTEMA + :valor WHERE CODIGO = :conta',
			'UPDATE dp_financeiro.ct_mvto SET SALDO_CONCILIADO = SALDO_CONCILIADO + :valor WHERE CODIGO = :conta',
			"UPDATE dp_financeiro.antec_cartao SET SITUACAO = 'B', DATA_EFETIVACAO = :hoje, MVTO_DIN = :din, MVTO_TAR = :tar, MVTO_DESMEMBRAMENTO = :des WHERE CODIGO = :codigo",
			"UPDATE dp_financeiro.cartao_mvtos SET BAIXADO = 'S' WHERE COD_ANTECIPACAO = :codigo",
			"UPDATE dp_principal.comis_pgto SET LIBERADO = 'S', DATA_LIB = :data WHERE CARTAO_MVTOS_ID IN (:lista)",
		]);
		expect(ex[2].repl).toEqual({ hoje: '2026-12-07', din: 901, tar: 701, des: 0, codigo: 50 });
		expect(ex[4].repl).toEqual({ data: '2026-12-01', lista: [11, 12] });
		expect(r.logs).toContainEqual(['5', 'ANTECIPAÇÃO DE CARTÕES - Código: 50; Valor: 200,00']);
	});

	test('efetua com os juros desmembrados: dois pagamentos (juros de antecipação e taxas do cartão)', async () => {
		prepararBanco({ antec: linhaAntec({ desmembrar: 'S', d_empresa: 1, d_fornecedor: 6, d_tipo: 3, d_plano: 43 }) });
		await antecipacao.efetuar(50, ACESSO);
		expect(baixa.gerarPagamentoBaixado.mock.calls.map((c) => [c[2].valor, c[2].fornecedor, c[2].plano])).toEqual([[15, 6, 43], [5, 5, 41]]);
		expect(sqls('executar').find((x) => /antec_cartao SET SITUACAO = 'B'/.test(x.sql)).repl).toMatchObject({ tar: 702, des: 701 });
	});

	test('não efetua a já efetuada nem a de data futura', async () => {
		prepararBanco({ antec: linhaAntec({ situacao: 'B' }) });
		await expect(antecipacao.efetuar(50, ACESSO)).rejects.toMatchObject({ status: 409 });
		prepararBanco({ antec: linhaAntec({ antecipacao: '2026-12-08' }) });
		await expect(antecipacao.efetuar(50, ACESSO)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/08\/12\/2026/) });
		expect(baixa.gerarPagamentoBaixado).not.toHaveBeenCalled();
	});

	test('estorna: exclui o crédito e os pagamentos, volta para aberta e bloqueia a comissão não paga', async () => {
		prepararBanco({ antec: linhaAntec({ situacao: 'B', efetivacao: '2026-12-07', mvto_din: 901, mvto_tar: 701 }), comissao: true });
		const r = await antecipacao.estornar(50, ACESSO);
		expect(baixa.excluirPagamentoGerado).toHaveBeenCalledWith('t', 701);
		const ex = sqls('executar').map((x) => x.sql);
		expect(ex).toContain('DELETE FROM dp_financeiro.mv_conta WHERE CODIGO = :id');
		expect(ex).toContain('UPDATE dp_financeiro.ct_mvto SET SALDO_SISTEMA = SALDO_SISTEMA - :valor WHERE CODIGO = :conta');
		expect(ex).toContain("UPDATE dp_financeiro.antec_cartao SET SITUACAO = 'A', DATA_EFETIVACAO = '0000-00-00', MVTO_DIN = 0, MVTO_TAR = 0, MVTO_DESMEMBRAMENTO = 0 WHERE CODIGO = :codigo");
		expect(ex).toContain("UPDATE dp_financeiro.cartao_mvtos SET BAIXADO = 'N' WHERE COD_ANTECIPACAO = :codigo");
		expect(ex).toContain("UPDATE dp_principal.comis_pgto SET LIBERADO = 'N', DATA_LIB = '0000-00-00' WHERE CARTAO_MVTOS_ID IN (:lista) AND COMIS_PAGA = 0");
		expect(r.logs.map((l) => l[0])).toEqual(['3', '5']);
		expect(r.logs[1][1]).toBe('ESTORNO DA ANTECIPAÇÃO DE CARTÕES - Código: 50; Valor em dinheiro: 200,00; Data de cadastro: 01/12/2026; Data de efetivação: 07/12/2026');
	});

	test('estorno recusado quando um lançamento já está conciliado no extrato bancário; em aberto não estorna', async () => {
		prepararBanco({ antec: linhaAntec({ situacao: 'B', mvto_din: 901, mvto_tar: 701 }) });
		quando(/FROM dp_financeiro.contas_mvtos/, () => [{ id: 1, lancamento: 902, cod_baixa: 5 }]);
		quando(/FROM dp_publico.cad_extratobanco_linhas WHERE CONCILIADO = 'S'/, (r) => (r.s1 === '902' ? [{ codigo: 33 }] : []));
		await expect(antecipacao.estornar(50, ACESSO)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/linha 33/) });
		expect(sqls('executar')).toEqual([]);
		prepararBanco();
		await expect(antecipacao.estornar(50, ACESSO)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/ainda não foi efetuada/) });
	});
});

describe('consulta', () => {
	test('listagem: filtros, contas liberadas, ordem e totais', async () => {
		prepararBanco();
		quando(/LIMIT 10 OFFSET 0/, () => [linhaAntec()]);
		quando(/SELECT COUNT\(\*\) AS quantidade/, () => [{ quantidade: 1, bruto: 200, juros: 20 }]);
		const r = await antecipacao.listar({ situacao: 'todas', texto: '50', periodo: 'efetivacao', inicial: '01/12/2026', final: '2026-12-31', ordem: '[{"campo":"bruto","ordem":"desc"}]', limit: 10 }, ACESSO);
		expect(r).toMatchObject({ total: 1, resumo: { quantidade: 1, bruto: 200, juros: 20, recebido: 180 } });
		expect(r.data[0]).toMatchObject({ codigo: 50, situacao_texto: 'Em aberto', cartao_nome: '0001/VISA-CRÉDITO-ADM', recebido: 180, observacao: 'Banco teste' });
		const sel = sqls('consultar').find((x) => /LIMIT 10 OFFSET 0/.test(x.sql));
		expect(sel.sql).toMatch(/WHERE 1 = 1 AND \(ac.CODIGO = :codigo_texto .*\) AND ac.DATA_EFETIVACAO >= :inicial AND ac.DATA_EFETIVACAO <= :final AND ct.CODIGO IN \(3\) ORDER BY ac.TOTAL_GERAL DESC, ac.CODIGO DESC/);
		expect(sel.repl).toMatchObject({ codigo_texto: 50, inicial: '2026-12-01', final: '2026-12-31' });
	});

	test('recebíveis só da conta e do cartão (corrige o OR sem parênteses do desktop) com os filtros', async () => {
		prepararBanco();
		quando(/FROM dp_financeiro.cartao_mvtos cm WHERE cm.CONTA/, () => [recebivelDaAntec(11)]);
		const r = await antecipacao.recebiveis({ conta: 3, cartao: 1, antecipacao: 50, credito_final: '2027-01-31', valor_inicial: '10,00' });
		expect(r.data[0]).toMatchObject({ codigo: 11, bruto: 100, valor_taxa: 2.5, liquido: 97.5, marcado: true, conciliado: false });
		const sel = sqls('consultar').pop();
		expect(sel.sql).toMatch(/WHERE cm.CONTA = :conta AND cm.CARTAO = :cartao AND cm.BAIXADO <> 'S' AND \(cm.COD_ANTECIPACAO = 0 OR cm.COD_ANTECIPACAO = :antecipacao\) AND cm.DATA_CREDITO <= :credito_ate AND cm.VALOR_BRUTO >= :vmin/);
	});
});

describe('controller', () => {
	const resposta = () => { const res = { status: jest.fn(() => res), json: jest.fn(() => res) }; return res; };

	test('sem a 157.03: 403 com o caminho da permissão', async () => {
		prepararBanco();
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '157.03');
		const res = resposta();
		await controller.efetuar({ params: { codigo: '50' }, userId: 1 }, res);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(res.json.mock.calls[0][0]).toMatchObject({ permissao: '157.03', message: expect.stringMatching(/157 - Antecipação de cartões &gt; Marcar Efetuar \(157.03\)/) });
	});

	test('exportação (limit=-1) exige também a 157.07', async () => {
		prepararBanco();
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '157.07');
		const res = resposta();
		await controller.listar({ query: { limit: '-1' }, userId: 1 }, res);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(res.json.mock.calls[0][0].permissao).toBe('157.07');
	});

	test('inclui: 201, auditoria e log do desktop; erro de validação vira 422 com a lista', async () => {
		prepararBanco();
		const res = resposta();
		await controller.incluir({ body: corpo(), userId: 1 }, res);
		expect(res.status).toHaveBeenCalledWith(201);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'antec_cartao', acao: 'I', registroId: 50 }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', expect.stringMatching(/^ANTECIPAÇÃO DE CARTÕES RECEBIDOS - Código: 50/));
		const res2 = resposta();
		await controller.incluir({ body: {}, userId: 1 }, res2);
		expect(res2.status).toHaveBeenCalledWith(422);
		expect(res2.json.mock.calls[0][0].erros.length).toBeGreaterThan(3);
	});

	test('opções com as permissões da tela', async () => {
		prepararBanco();
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '157.05');
		quando(/FROM dp_financeiro.ct_cartao ca JOIN/, () => [{ conta: 3, conta_nome: 'BANCO A', filial: 1, cartao: 1, nome: 'VISA', tipo: 'C', financiamento: 'A', taxa: 2.5 }]);
		const res = resposta();
		await controller.opcoes({ userId: 1 }, res);
		expect(res.json.mock.calls[0][0]).toMatchObject({
			contas: [{ codigo: 3, cartoes: [{ cartao: 1, nome: '0001/VISA-CRÉDITO-ADM', taxa: 2.5 }] }], hoje: '2026-12-07',
			permissoes: { consultar: true, novo: true, efetuar: true, estornar: false },
		});
	});
});
