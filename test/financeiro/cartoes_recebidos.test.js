/*
 * Testes dos cartões recebidos (services/financeiro/cartoes_recebidos, services/financeiro/baixa/cartao_conciliacao.js
 * e controllers/financeiro/cartoes_recebidos.js), sem banco: taxa/líquido como a grid do desktop, pedidos da tela,
 * filtros da listagem, conciliação (crédito do bruto conciliado, taxa como título pago, cartão baixado, comissão P+ACC,
 * plano/centro do título original), estorno, troca de cartão com as parcelas, NSU/autorização, lançamento à mão,
 * exclusão, permissões 158/159 e logs do desktop.
 * Rodar: npx jest test/financeiro/cartoes_recebidos
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error {
		constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
	}
	const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
	return {
		consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn(), comTravaCodBaixa: jest.fn(),
		FIN: () => 'dp_financeiro', PRI: () => 'dp_principal', PUB: () => 'dp_publico',
		agora: () => ({ data: '2026-12-04', hora: '10:11:12' }), r2,
		moeda: (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
		dataBr: (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''),
		dataValida: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : ''),
		competencia: (d) => `${String(d).slice(5, 7)}/${String(d).slice(0, 4)}`,
		ascii: (t) => String(t ?? ''),
		ErroBaixa,
	};
});
// Serviço de baixa: só o título a pagar da taxa (GerarPagamento + BaixarPagamento) e o desfazer dele
jest.mock('../../services/financeiro/baixa/index', () => ({
	gerarPagamentoBaixado: jest.fn(async () => 7001),
	excluirPagamentoGerado: jest.fn(async () => {}),
}));
jest.mock('../../services/financeiro/cartoes_recebidos/consulta', () => {
	const real = jest.requireActual('../../services/financeiro/cartoes_recebidos/consulta');
	return { ...real, ler: jest.fn(), cartoes: jest.fn() };
});
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ' AND E.FILIAL IN (1)') }));
jest.mock('../../services/financeiro/contas_acesso', () => ({ condicaoCompleta: jest.fn(async () => ' AND ct.FILIAL IN (1) AND ct.CODIGO IN (3,5)') }));
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${String(v).replace(/'/g, "''")}'` }));

const b = require('../../services/financeiro/baixa/banco');
const servicoBaixa = require('../../services/financeiro/baixa/index');
const consulta = require('../../services/financeiro/cartoes_recebidos/consulta');
const regras = require('../../services/financeiro/cartoes_recebidos/regras');
const gravacao = require('../../services/financeiro/cartoes_recebidos/gravacao');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const controller = require('../../controllers/financeiro/cartoes_recebidos');

describe('regras: taxa e líquido (grid do desktop)', () => {
	test('pela taxa %, pelo líquido ou pela taxa gravada', () => {
		expect(regras.calcularTaxa(200, { percentual: '2,5' })).toEqual({ percentual: 2.5, taxa: 5, liquido: 195 });
		expect(regras.calcularTaxa(200, { liquido: '193,10' })).toEqual({ percentual: 3.45, taxa: 6.9, liquido: 193.1 });
		expect(regras.calcularTaxa(100, { taxaAtual: 3.79 })).toEqual({ percentual: 3.79, taxa: 3.79, liquido: 96.21 });
		expect(regras.calcularTaxa(100, { percentual: 0 })).toEqual({ percentual: 0, taxa: 0, liquido: 100 });
	});

	test('líquido fora do bruto, taxa negativa e bruto zerado são recusados', () => {
		expect(regras.calcularTaxa(100, { liquido: 120 }).erro).toMatch(/entre 0,00 e o bruto \(100,00\)/);
		expect(regras.calcularTaxa(100, { percentual: -1 }).erro).toMatch(/entre 0 e 100%/);
		expect(regras.calcularTaxa(0, {}).erro).toMatch(/bruto zerado/);
	});
});

describe('regras: pedidos da tela', () => {
	test('conciliação: itens sem repetição, data BR, plano obrigatório sem o título original', () => {
		const { dados, problemas } = regras.normalizarConciliacao({ itens: [{ codigo: 5, liquido: '95,00' }, 5, { codigo: 7, percentual: 2 }, 'x'], data: '04/12/2026', plano: 40 });
		expect(problemas).toEqual([]);
		expect(dados.itens).toEqual([{ codigo: 5, liquido: '95,00' }, { codigo: 7, percentual: 2 }]);
		expect(dados.data).toBe('2026-12-04');
		expect(regras.normalizarConciliacao({}).problemas).toEqual([
			'Selecione ao menos um lançamento de cartão.', 'Informe a data da conciliação.', 'Informe o plano financeiro do valor recebido.',
		]);
		expect(regras.normalizarConciliacao({ itens: [1], data: '2026-12-04', usar_titulo: true }).problemas).toEqual([]);
	});

	test('lançamento à mão: lista o que falta de uma vez', () => {
		const { problemas } = regras.normalizarNovo({ valor: '0', parcelas: 0, nsu: 'x'.repeat(21) });
		expect(problemas).toEqual([
			'Escolha a conta e o cartão.', 'Informe o cliente.', 'Informe um valor maior que zero.', 'Informe a quantidade de parcelas (1 a 99).',
			'Informe uma data de crédito válida.', 'O NSU pode ter até 20 caracteres (tem 21).',
		]);
		const ok = regras.normalizarNovo({ cartao: 4, cliente: 10, valor: '1.200,00', parcelas: '3', vencimento: '2026-12-30', nsu: ' 123 ' });
		expect(ok.problemas).toEqual([]);
		expect(ok.dados).toMatchObject({ cartao: 4, cliente: 10, valor: 1200, parcelas: 3, vencimento: '2026-12-30', nsu: '123', autorizacao: '' });
	});

	test('ações: as recusas do desktop', () => {
		const a = (rec) => Object.fromEntries(Object.entries(regras.acoes(rec)).map(([k, v]) => [k, v.pode || v.motivo]));
		expect(a({ baixado: 'N', antecipacao: 0, titulos: 1 })).toMatchObject({ conciliar: true, trocar_cartao: true, estornar: 'Não é possível estornar um cartão em aberto.', excluir: 'Não é possível excluir um lançamento gerado através da baixa de um documento.' });
		expect(a({ baixado: 'S', antecipacao: 0, titulos: 0 })).toMatchObject({ conciliar: 'Este cartão já está conciliado.', estornar: true, trocar_cartao: 'Não é possível alterar um lançamento conciliado.' });
		expect(a({ baixado: 'S', antecipacao: 9, titulos: 0 }).estornar).toBe('Não é possível estornar um cartão relacionado a uma antecipação.');
		expect(a({ baixado: 'S', antecipacao: 0, conciliado_xkey: true }).estornar).toMatch(/XKEY Conciliação/);
		expect(a({ baixado: 'N', antecipacao: 0, titulos: 0 }).excluir).toBe(true);
	});

	test('situação pela data de crédito', () => {
		expect(regras.situacao({ baixado: 'N', credito: '2026-12-01' }, '2026-12-04')).toBe('vencido');
		expect(regras.situacao({ baixado: 'N', credito: '2026-12-04' }, '2026-12-04')).toBe('hoje');
		expect(regras.situacao({ baixado: 'N', credito: '2026-12-10' }, '2026-12-04')).toBe('a_receber');
		expect(regras.situacao({ baixado: 'S', credito: '2026-12-01' }, '2026-12-04')).toBe('conciliado');
		expect(regras.situacao({ baixado: 'N', antecipacao: 3 }, '2026-12-04')).toBe('antecipado');
	});
});

describe('filtros da listagem', () => {
	const acesso = { contas: ' AND ct.CODIGO IN (3)', empresas: '' };
	test('padrão do desktop: em aberto e sem antecipação, só contas liberadas', () => {
		const { where, repl } = consulta.condicoes({}, acesso);
		expect(where).toContain('(ct.CODIGO IS NOT NULL  AND ct.CODIGO IN (3))');
		expect(where).toContain('cm.BAIXADO = :baixado');
		expect(where).toContain('cm.COD_ANTECIPACAO = 0');
		expect(repl.baixado).toBe('N');
	});

	test('todos, com antecipação, busca numérica, empresa, períodos e valores', () => {
		const { where, repl } = consulta.condicoes({
			situacao: 'todos', antecipacao: 'com', texto: '150,50', empresa: '2', cartao: 4, lancamento_inicial: '2026-12-01', credito_final: '2026-12-31',
			conciliacao_inicial: '2026-11-01', valor_inicial: '10', valor_final: '1.000,00', nsu: '77',
		}, acesso);
		expect(where).not.toContain('cm.BAIXADO = :baixado');
		expect(where).toContain('cm.COD_ANTECIPACAO <> 0');
		expect(where).toContain('cm.VALOR_BRUTO = :n0');
		expect(repl.n0).toBe(150.5);
		expect(where).toContain('cr.FILIAL IN (:empresa)');
		expect(where).toContain('ca.CODIGO = :cartao');
		expect(repl).toMatchObject({ lancamento_ini: '2026-12-01', credito_fim: '2026-12-31', conciliacao_ini: '2026-11-01', vmin: 10, vmax: 1000, nsu: '%77%' });
	});

	test('códigos da seleção ignoram os demais filtros; avançado vira SQL do catálogo', () => {
		expect(consulta.condicoes({ codigos: '5,9,5,x', situacao: 'conciliados' }, acesso)).toEqual({
			where: 'cm.CODIGO <> 0 AND (ct.CODIGO IS NOT NULL  AND ct.CODIGO IN (3)) AND cm.CODIGO IN (:codigos)', repl: { codigos: [5, 9] },
		});
		const { where } = consulta.condicoes({ avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'tipo_cartao', operador: 'em', valor: ['D'] }] }) }, acesso);
		expect(where).toMatch(/ca\.TIPO_CAR IN \('D'\)/);
	});
});

// ------------------------------------------------------------------ banco simulado
let regrasSql = [];
let comandos = [];
const quando = (padrao, resposta) => regrasSql.unshift([padrao, resposta]);
const sqls = (tipo) => comandos.filter((x) => x.tipo === tipo).map((x) => ({ sql: x.sql.replace(/\s+/g, ' ').trim(), repl: x.repl }));
const REG = {};
function lancamento(dados) {
	const rec = { conta_nome: 'BANCO A', cartao_nome: 'VISA CREDITO', historico: 'Venda 123', nsu: '111', autorizacao: 'A1', mvto_din: 0, mvto_jur: 0, antecipacao: 0, baixado: 'N', titulos: 0, lista_titulos: [], conciliado_xkey: false, ...dados };
	rec.acoes = regras.acoes(rec);
	REG[rec.codigo] = rec;
	return rec;
}
function prepararBanco() {
	regrasSql = [];
	comandos = [];
	Object.keys(REG).forEach((k) => delete REG[k]);
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	b.emTransacao.mockImplementation(async (tr, rotina) => rotina('t'));
	b.comTravaCodBaixa.mockImplementation(async (fn) => fn());
	consulta.ler.mockImplementation(async (codigo) => REG[codigo] || null);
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
	quando(/FROM dp_principal.plano_financeiro WHERE CODIGO/, (r) => ({ 40: [{ codigo: 40, nome: 'CARTOES', tipo: 'O', ativo: 'S' }], 41: [{ codigo: 41, nome: 'GRUPO', tipo: 'T', ativo: 'S' }], 60: [{ codigo: 60, nome: 'TAXAS', tipo: 'O', ativo: 'S' }] }[r.codigo] || []));
	quando(/FROM dp_principal.centro_custo WHERE CODIGO/, (r) => (r.codigo === 2 ? [{ codigo: 2, nome: 'ADM', ativo: 'S' }] : []));
	quando(/FROM dp_publico.cad_forn WHERE CODIGO/, (r) => (r.c === 9 ? [{ codigo: 9 }] : []));
	quando(/FROM dp_financeiro.tip_rece WHERE CODIGO/, (r) => (r.c === 3 ? [{ codigo: 3 }] : []));
	quando(/FROM dp_principal.empresas WHERE FILIAL/, (r) => (r.c === 1 ? [{ filial: 1 }] : []));
	quando(/TIPO_PGTO_COMIS/, [{ tipo: 'F', liberacao: 'AF' }]);
	quando(/PERMITIR_BAIXA_MULTIPLA/, [{ multipla: 'S' }]);
	let proximo = 900;
	quando(/INSERT INTO dp_financeiro.mv_conta/, () => ++proximo);
}
const acesso = { contas: '', empresas: '' };
const pagamento = { fornecedor: 9, plano: 60, centro: 2, tipo_pagamento: 3, filial: 1 };

describe('conciliar', () => {
	beforeEach(prepararBanco);

	test('crédito do bruto conciliado na data, taxa como título pago e cartão baixado; travas em ordem', async () => {
		lancamento({ codigo: 12, conta: 3, bruto: 200, taxa: 2.5 });
		lancamento({ codigo: 8, conta: 3, bruto: 100, taxa: 3 });
		const r = await gravacao.conciliar({ itens: [{ codigo: 12, liquido: '196,00' }, { codigo: 8 }], data: '2026-12-03', plano: 40, centro: 2, pagamento }, acesso);
		expect(sqls('consultar').find((x) => /FOR UPDATE/.test(x.sql)).repl.codigos).toEqual([8, 12]);
		const creditos = sqls('inserir').filter((x) => /mv_conta/.test(x.sql)).map((x) => [x.repl.conta, x.repl.tipo, x.repl.valor, x.repl.data, x.repl.conciliado, x.repl.conciliacao, x.repl.plano, x.repl.centro]);
		expect(creditos).toEqual([[3, 'C', 200, '2026-12-04', 'S', '2026-12-03', 40, 2], [3, 'C', 100, '2026-12-04', 'S', '2026-12-03', 40, 2]]);
		const saldos = sqls('executar').filter((x) => /UPDATE dp_financeiro.ct_mvto/.test(x.sql)).map((x) => x.sql.match(/SET (\w+)/)[1]);
		expect(saldos).toEqual(['SALDO_SISTEMA', 'SALDO_CONCILIADO', 'SALDO_SISTEMA', 'SALDO_CONCILIADO']);
		expect(servicoBaixa.gerarPagamentoBaixado.mock.calls.map((c) => c[2])).toEqual([
			{ data: '2026-12-03', centro: 2, valor: 4, plano: 60, filial: 1, fornecedor: 9, conta: 3, tipoPagamento: 3, documento: '12', historico: 'Venda 123' },
			{ data: '2026-12-03', centro: 2, valor: 3, plano: 60, filial: 1, fornecedor: 9, conta: 3, tipoPagamento: 3, documento: '8', historico: 'Venda 123' },
		]);
		const baixas = sqls('executar').filter((x) => /UPDATE dp_financeiro.cartao_mvtos SET BAIXADO = 'S'/.test(x.sql)).map((x) => x.repl);
		expect(baixas).toEqual([
			{ liquido: 196, percentual: 2, din: 901, jur: 7001, codigo: 12 },
			{ liquido: 97, percentual: 3, din: 902, jur: 7001, codigo: 8 },
		]);
		expect(r.totais).toEqual({ quantidade: 2, bruto: 300, taxa: 7, liquido: 293 });
		expect(r.logs.map((l) => l[1])).toEqual([
			'BAIXA DE CARTÃO RECEBIDO - Código: 12; Data da conciliação.: 03/12/2026; Valor: 200,00',
			'BAIXA DE CARTÃO RECEBIDO - Código: 8; Data da conciliação.: 03/12/2026; Valor: 100,00',
		]);
		expect(sqls('executar').some((x) => /comis_pgto/.test(x.sql))).toBe(false);
	});

	test('sem taxa não pede fornecedor; comissão liberada com P + ACC', async () => {
		quando(/TIPO_PGTO_COMIS/, [{ tipo: 'P', liberacao: 'ACC' }]);
		lancamento({ codigo: 5, conta: 3, bruto: 50, taxa: 0 });
		await gravacao.conciliar({ itens: [5], data: '2026-12-03', plano: 40 }, acesso);
		expect(servicoBaixa.gerarPagamentoBaixado).not.toHaveBeenCalled();
		expect(sqls('executar').find((x) => /comis_pgto SET LIBERADO = 'S'/.test(x.sql)).repl).toEqual({ data: '2026-12-03', codigo: 5 });
	});

	test('com taxa e sem os dados do título a pagar: 422 com a lista, nada gravado', async () => {
		lancamento({ codigo: 5, conta: 3, bruto: 50, taxa: 2 });
		await expect(gravacao.conciliar({ itens: [5], data: '2026-12-03', plano: 41 }, acesso)).rejects.toMatchObject({
			status: 422,
			detalhes: { erros: [
				'Valor recebido: escolha um plano financeiro operacional (o 41 - GRUPO é totalizador).',
				'Informe o fornecedor da taxa (a administradora do cartão).', 'Informe o plano financeiro da taxa.',
				'Informe o tipo de pagamento da taxa.', 'Informe a empresa do título da taxa.',
			] },
		});
		expect(sqls('inserir')).toEqual([]);
	});

	test('já conciliado, antecipado ou fora do alcance: 409 com cada motivo', async () => {
		lancamento({ codigo: 5, conta: 3, bruto: 50, taxa: 0, baixado: 'S' });
		lancamento({ codigo: 6, conta: 3, bruto: 50, taxa: 0, antecipacao: 4 });
		await expect(gravacao.conciliar({ itens: [5, 6, 99], data: '2026-12-03', plano: 40 }, acesso)).rejects.toMatchObject({
			status: 409,
			detalhes: { erros: [
				'Lançamento 5: Este cartão já está conciliado.',
				'Lançamento 6: Lançamento relacionado a uma antecipação: não é conciliado por aqui.',
				'Lançamento 99: não encontrado ou de uma conta não liberada para você.',
			] },
		});
	});

	test('plano e centro do título original só com "Permitir baixa múltipla" = N', async () => {
		lancamento({ codigo: 5, conta: 3, bruto: 50, taxa: 0, titulos: 1, lista_titulos: [{ titulo: 321, plano: 77, centro: 8 }] });
		await expect(gravacao.conciliar({ itens: [5], data: '2026-12-03', usar_titulo: true }, acesso)).rejects.toMatchObject({ status: 422 });
		quando(/PERMITIR_BAIXA_MULTIPLA/, [{ multipla: 'N' }]);
		const r = await gravacao.conciliar({ itens: [5], data: '2026-12-03', usar_titulo: true }, acesso);
		const credito = sqls('inserir').find((x) => /mv_conta/.test(x.sql)).repl;
		expect([credito.plano, credito.centro]).toEqual([77, 8]);
		expect(r.logs[0][1]).toBe('BAIXA DE CARTÃO RECEBIDO - Código: 5; Data da conciliação.: 03/12/2026; Valor: 50,00; Título Original: 321 / Plano: 77 / Centro Custo: 8');
	});
});

describe('estornar', () => {
	beforeEach(prepararBanco);

	test('desfaz o crédito (saldos pelo valor lançado) e a taxa, volta para em aberto e bloqueia a comissão', async () => {
		quando(/TIPO_PGTO_COMIS/, [{ tipo: 'P', liberacao: 'ACC' }]);
		quando(/FROM dp_financeiro.mv_conta WHERE CODIGO = :id/, [{ id: 901, conta: 3, tipo: 'C', valor: 200, conciliado: 'S' }]);
		lancamento({ codigo: 12, conta: 3, bruto: 200, taxa: 2, baixado: 'S', mvto_din: 901, mvto_jur: 7001 });
		const r = await gravacao.estornar(12, acesso);
		const ex = sqls('executar');
		expect(ex.filter((x) => /UPDATE dp_financeiro.ct_mvto/.test(x.sql)).map((x) => [x.sql.match(/SET (\w+) = \w+ (.)/).slice(1).join(' '), x.repl.valor])).toEqual([['SALDO_SISTEMA -', 200], ['SALDO_CONCILIADO -', 200]]);
		expect(ex.some((x) => /DELETE FROM dp_financeiro.mv_conta WHERE CODIGO = :id/.test(x.sql))).toBe(true);
		expect(servicoBaixa.excluirPagamentoGerado).toHaveBeenCalledWith('t', 7001);
		expect(ex.find((x) => /SET BAIXADO = 'N', MVTO_DIN = 0, MVTO_JUR = 0/.test(x.sql)).repl).toEqual({ codigo: 12 });
		expect(ex.some((x) => /comis_pgto SET LIBERADO = 'N'.*COMIS_PAGA = 0/.test(x.sql))).toBe(true);
		expect(r.logs.map((l) => l[0])).toEqual(['3', '5']);
	});

	test('em aberto, antecipado ou da MaestriaTech Conciliação: 409 com o motivo', async () => {
		lancamento({ codigo: 1, baixado: 'N' });
		lancamento({ codigo: 2, baixado: 'S', antecipacao: 5 });
		lancamento({ codigo: 3, baixado: 'S', conciliado_xkey: true });
		await expect(gravacao.estornar(1, acesso)).rejects.toMatchObject({ status: 409, message: 'Não é possível estornar um cartão em aberto.' });
		await expect(gravacao.estornar(2, acesso)).rejects.toMatchObject({ status: 409, message: /antecipação/ });
		await expect(gravacao.estornar(3, acesso)).rejects.toMatchObject({ status: 409, message: /XKEY Conciliação/ });
		await expect(gravacao.estornar(4, acesso)).rejects.toMatchObject({ status: 404 });
		expect(sqls('executar')).toEqual([]);
	});
});

describe('manutenção do lançamento', () => {
	beforeEach(prepararBanco);

	test('troca de cartão leva as parcelas em aberto do mesmo título e gera a pendência da conciliadora', async () => {
		lancamento({ codigo: 20, conta: 3, cartao: 1, titulos: 1, lista_titulos: [{ titulo: 555 }] });
		consulta.cartoes.mockResolvedValue([{ codigo: 44, conta: 5, cartao: 2, nome: 'MASTER', conta_nome: 'BANCO B', taxa: 3.1, integrar_conciliadora: 'S' }]);
		quando(/SELECT DISTINCT cmx.CODIGO/, [{ codigo: 21 }, { codigo: 20 }]);
		quando(/integracao_conciliadora/, [{ empresa: 1 }]);
		const r = await gravacao.trocarCartao(20, 44, acesso);
		expect(r.codigos).toEqual([20, 21]);
		expect(sqls('consultar').find((x) => /SELECT DISTINCT cmx.CODIGO/.test(x.sql)).sql).toMatch(/cmx.DOC_CARTAO <=> cm.DOC_CARTAO.*cmx.BAIXADO = 'N'/);
		expect(sqls('executar').find((x) => /SET CONTA = :conta/.test(x.sql)).repl).toEqual({ conta: 5, cartao: 2, taxa: 3.1, ids: [20, 21] });
		expect(sqls('executar').find((x) => /pendencias_integracao/.test(x.sql)).repl).toEqual({ titulo: 555, empresa: 1 });
		expect(r.logs).toHaveLength(2);
	});

	test('troca recusada: conciliado (409), mesmo cartão ou cartão fora do alcance (422)', async () => {
		lancamento({ codigo: 20, conta: 3, cartao: 1, baixado: 'S' });
		lancamento({ codigo: 21, conta: 3, cartao: 1 });
		await expect(gravacao.trocarCartao(20, 44, acesso)).rejects.toMatchObject({ status: 409 });
		consulta.cartoes.mockResolvedValue([{ codigo: 44, conta: 3, cartao: 1 }]);
		await expect(gravacao.trocarCartao(21, 44, acesso)).rejects.toMatchObject({ status: 422, message: 'O lançamento já é deste cartão.' });
		consulta.cartoes.mockResolvedValue([]);
		await expect(gravacao.trocarCartao(21, 45, acesso)).rejects.toMatchObject({ status: 422 });
	});

	test('NSU: grava, devolve o anterior e o log do desktop', async () => {
		lancamento({ codigo: 20, nsu: '111' });
		const r = await gravacao.alterarIdentificacao(20, 'nsu', ' 999 ', acesso);
		expect(sqls('executar')[0]).toEqual({ sql: 'UPDATE dp_financeiro.cartao_mvtos SET DOC_CARTAO = :doc WHERE CODIGO = :codigo', repl: { codigo: 20, doc: '999' } });
		expect(r).toMatchObject({ antes: '111', depois: '999' });
		expect(r.logs[0][1]).toMatch(/^ALTERAÇÃO DE NSU: Número Lançamento: 20; NSU Anterior: 111; NSU Novo : 999; Data : 04\/12\/2026; Hora: /);
		await expect(gravacao.alterarIdentificacao(20, 'autorizacao', 'x'.repeat(21), acesso)).rejects.toMatchObject({ status: 422 });
	});

	test('lançamento à mão de crédito loja: uma linha por parcela, com o cliente e o histórico do desktop', async () => {
		consulta.cartoes.mockResolvedValue([{ codigo: 44, conta: 3, cartao: 2, nome: 'LOJA 3X', conta_nome: 'BANCO A', taxa: 3, tipo: 'C', financiamento: 'L', intervalo: 30 }]);
		quando(/FROM dp_publico.cad_clie WHERE CODIGO/, [{ codigo: 10, nome: 'CLIENTE TESTE' }]);
		let id = 500;
		quando(/INSERT INTO dp_financeiro.cartao_mvtos/, () => ++id);
		const r = await gravacao.novo({ cartao: 44, cliente: 10, valor: '100,00', parcelas: 3, vencimento: '2027-01-03', nsu: '77', historico: 'Acerto' }, acesso);
		expect(r.codigos).toEqual([501, 502, 503]);
		const ins = sqls('inserir').map((x) => [x.repl.parcela, x.repl.bruto, x.repl.credito, x.repl.cliente, x.repl.data]);
		expect(ins).toEqual([[1, 33.33, '2027-01-03', 10, '2026-12-04'], [2, 33.33, '2027-02-02', 10, '2026-12-04'], [3, 33.34, '2027-03-04', 10, '2026-12-04']]);
		expect(sqls('inserir')[0].repl.historico).toBe('Cartão cadastrado manualmente. Cliente 10-CLIENTE TESTE. Acerto');
		expect(sqls('inserir')[0].sql).toMatch(/HISTORICO, CLIENTE\)/);
	});

	test('excluir: só o lançado à mão em aberto', async () => {
		lancamento({ codigo: 30, titulos: 1 });
		lancamento({ codigo: 31, titulos: 0 });
		await expect(gravacao.excluir(30, acesso)).rejects.toMatchObject({ status: 409, message: 'Não é possível excluir um lançamento gerado através da baixa de um documento.' });
		const r = await gravacao.excluir(31, acesso);
		expect(sqls('executar').find((x) => /DELETE FROM dp_financeiro.cartao_mvtos/.test(x.sql)).sql).toMatch(/BAIXADO = 'N' AND MVTO_DIN = 0 AND COD_ANTECIPACAO = 0 AND NOT EXISTS/);
		expect(r.logs[0]).toEqual(['3', 'LANÇAMENTO DE CARTÃO - Cód.: 31; Conta: BANCO A; CARTÃO: VISA CREDITO']);
		quando(/DELETE FROM dp_financeiro.cartao_mvtos/, 0);
		await expect(gravacao.excluir(31, acesso)).rejects.toMatchObject({ status: 409 });
	});
});

describe('controller', () => {
	beforeEach(prepararBanco);
	const resposta = () => {
		const res = { statusCode: 200, corpo: null };
		res.status = (s) => { res.statusCode = s; return res; };
		res.json = (c) => { res.corpo = c; return res; };
		return res;
	};

	test('sem 158.02: 403 com o caminho da permissão; nada gravado', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.conciliar({ body: { itens: [1], data: '2026-12-04', plano: 40 }, query: {}, params: {} }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Movimento de cartões &gt; 158 - Conciliar &gt; Marcar Conciliar \(158.02\)/);
		expect(b.inserir).not.toHaveBeenCalled();
	});

	test('a listagem aceita 158.01 ou 159.01 (Movimento)', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '159.01');
		quando(/SELECT COUNT\(\*\) AS total/, [{ total: 0, bruto: 0, liquido: 0 }]);
		const res = resposta();
		await controller.index({ query: {}, params: {} }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toEqual({ total: 0, data: [], resumo: { quantidade: 0, bruto: 0, liquido: 0, taxa: 0 } });
		expect(sqls('consultar')[0].sql).toContain('ct.FILIAL IN (1) AND ct.CODIGO IN (3,5)');
	});

	test('conciliar: 201 com os totais, auditoria por lançamento e os logs do desktop', async () => {
		lancamento({ codigo: 5, conta: 3, bruto: 50, taxa: 0 });
		const res = resposta();
		await controller.conciliar({ body: { itens: [5], data: '2026-12-03', plano: 40 }, query: {}, params: {} }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toMatchObject({ message: 'Cartão conciliado com sucesso!', totais: { quantidade: 1, bruto: 50, taxa: 0, liquido: 50 } });
		expect(res.corpo.logs).toBeUndefined();
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cartao_mvtos', registroId: 5, acao: 'A' }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', expect.stringMatching(/^BAIXA DE CARTÃO RECEBIDO - Código: 5/));
	});

	test('erro de regra vira a resposta da API (409 com a lista)', async () => {
		lancamento({ codigo: 5, conta: 3, bruto: 50, taxa: 0, baixado: 'S' });
		const res = resposta();
		await controller.conciliar({ body: { itens: [5], data: '2026-12-03', plano: 40 }, query: {}, params: {} }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.erros).toEqual(['Lançamento 5: Este cartão já está conciliado.']);
	});
});
