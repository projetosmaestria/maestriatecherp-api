/*
 * Testes do recálculo do lote contábil (services/contabil/lote_recalculo.js), sem banco: bloqueios (id, lote não
 * encontrado, manual, módulo, encerrado, competência encerrada, sem lançamentos, competência do título), recebimento
 * simples com juros/multa/desconto, baixa parcial, pagamento com taxa de administração e IR do proprietário, juros/multa/
 * desconto do pagamento, as correções em relação ao desktop (1: títulos do lote se somam; 2: pagar não mexe em baixa
 * parcial; 3: baixa parcial de um título vale para o seguinte; 7: líquido negativo passa para o movimento seguinte), o
 * aviso de encargos que não fecham com o valor pago, nomes dos bancos lidos a cada chamada e a gravação
 * (aplicarRecalculo) dentro da transação recebida.
 * Rodar: npx jest test/contabil/lote_recalculo
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));

const principal = require('../../databases/sq_principal');
const { calcularRecalculo, aplicarRecalculo, ErroRecalculo, _internos } = require('../../services/contabil/lote_recalculo');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
let executados = [];

// Cada consulta devolve a primeira resposta cuja expressão casa com o SQL (na ordem cadastrada); sem regra, [].
function responder(regras) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const texto = espaco(sql);
		executados.push({ sql: texto, replacements: opcoes.replacements, transaction: opcoes.transaction, tipo: opcoes.type });
		for (const [expressao, resposta] of regras) {
			if (expressao.test(texto)) return typeof resposta === 'function' ? resposta(texto, opcoes.replacements || {}) : resposta;
		}
		return [];
	});
}

// Envio guardado antes de o lançamento exportado voltar para a fila (services/contabil/cordilheira/envios.js)
const ehEnvio = (e) => /^INSERT IGNORE INTO contabil_lote_exportacao_envio/.test(e.sql);
function esperarEnvioAntes(comando) {
	const sql = executados.map((e) => e.sql);
	const envio = sql.findIndex((s) => ehEnvio({ sql: s }));
	expect(envio).toBeGreaterThanOrEqual(0);
	expect(envio).toBeLessThan(sql.findIndex((s) => s.startsWith(comando)));
}
const gravacoes = () => executados.filter((e) => /^(INSERT|UPDATE|DELETE)\b/.test(e.sql) && !ehEnvio(e));
const hojeBr = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).split('-').reverse().join('/');
const so = (lancs, f) => lancs.map(f);
const resumo = (l) => `${l.lig_id_debito}|${l.lig_id_credito}|${l.valor.toFixed(2)}|${l.chave_mvto}|${l.cod_baixa}|${l.tipo_lancamento}`;

// ---------------------------------------------------------------------------------------------- cenários (dados)

const LOTE = { id: 100, modulo: 'R', filial: 1, exercicio: 2026, competencia: 3, status: 'A', historico: 'Baixa 900 Filial: 1', total_lote: '0', lig_id_codbaixa: 900, lig_id_chave: 500 };
const loteRegra = (dados = {}) => [/^SELECT ID_LOTE id, MODULO modulo, FILIAL filial, EXERCICIO exercicio, COMPETENCIA competencia, STATUS status, HISTORICO historico, TOTAL_LOTE/, [{ ...LOTE, ...dados }]];
const atuaisRegra = (linhas) => [/^SELECT CHAVE_MVTO chave/, linhas];
const semEncerradas = [/FROM contabil_competencia/, []];

const PARAMETROS = [/FROM contabil_parametros WHERE FILIAL/, [{
	ID_CONTA_JUROS_RECEBIDOS: 50, ID_CONTA_JUROS_RECEBIDOS_DEBITO: 5, ID_HISTO_JUROS_RECEBIDOS: 7,
	ID_CONTA_MULTAS_RECEBIDOS: 51, ID_CONTA_MULTAS_RECEBIDOS_DEBITO: 5, ID_HISTO_MULTAS_RECEBIDOS: 8,
	ID_CONTA_DESCONTOS_CONCEDIDOS: 5, ID_CONTA_DESCONTOS_CONCEDIDOS_DEBITO: 52, ID_HISTO_DESCONTOS_CONCEDIDOS: 9,
	ID_CONTA_JUROS_PAGOS: 5, ID_CONTA_JUROS_PAGOS_DEBITO: 81, ID_HISTO_JUROS_PAGOS: 10,
	ID_CONTA_MULTAS_PAGOS: 5, ID_CONTA_MULTAS_PAGOS_DEBITO: 82, ID_HISTO_MULTAS_PAGOS: 11,
	ID_CONTA_DESCONTOS_RECEBIDOS: 83, ID_CONTA_DESCONTOS_RECEBIDOS_DEBITO: 5, ID_HISTO_DESCONTOS_RECEBIDOS: 12,
}]];
const IMOBILIARIA = [/FROM contabil_param_imobiliaria WHERE LIG_ID_FILIAL/, [{
	ID_RECEB_ALUGUEL_LOJA_ADM_DEBITO: 5, ID_REPASSE_BRUTO_DEBITO: 7000, ID_REPASSE_BRUTO_CREDITO: 5, ID_REPASSE_ALUGUEL_LOJA_ADM_DEBITO: 5,
	ID_TAXA_GERAR_CONTAB_BAIXA_PAGAR_DEBITO: 5, ID_TAXA_GERAR_CONTAB_BAIXA_PAGAR_CREDITO: 6193, IMOBILIARIA_COD_REPASSE: 6, IMOBILIARIA_REPASSE_BRUTO: 8,
}]];
const HISTORICOS = [/FROM contabil_param_imobiliaria_historico A/, (sql, r) => ({
	1: [{ id: 4, descricao: 'RECEB. ALUGUEL', imprimir: 'S' }],
	8: [{ id: 12, descricao: 'NAO IMPRIME', imprimir: 'N' }],
	6: [{ id: 6, descricao: 'REPASSE ALUGUEL', imprimir: 'S' }],
	3: [{ id: 7, descricao: 'TAXA ADM', imprimir: 'S' }],
}[r.servico] || [])];
const CONTA_MOVIMENTO = [/contas_mvtos A LEFT JOIN .*mv_conta B/, [{ cod_baixa: 900, conta_contabil: 28, lig_id_historico: 13, lig_id_historico_pagar: 14, descricao: 'BANCO', imprimir: 'N' }]];

// Recebimento: título 500 (ou outros), parcela P de aluguel 1.000,00 da locação 80
const tituloR = (dados = {}) => ({ codigo: 500, mvto_parcial: 'N', filial: 1, data_pgto: '2026-03-10', documento: 'DOC-500', valor: '1000.00', parcial: 'N', competencia: '03/2026', cod_baixa: 900, ...dados });
const linhaBaixa = (dados = {}) => ({
	ID_LIGACAO: 1, LIG_CODIGO_CT_RECEB: 500, mvto_loca: 3000, mvto_parcial: 'N', ordem: 70, repassar: 'S', decimo: 'N', locacao: 80, imovel: 90,
	servico: 1, tipo: 'P', proprietario: 60, filial: 1, parcial: 'N', juros: '0.00', multa: '0.00', acrescimo: '0.00', desconto: '0.00',
	VALOR: '1000.00', VALOR_PAGO: '1000.00', parcela: 1, data_pgto: '2026-03-10', documento: 'DOC-500', ...dados,
});
const MVTO_ALUGUEL = [/FROM mvto_locacoes MV LEFT JOIN boxes/, [{
	ID_CONTROLE: 3000, tipo: 'P', servico: 1, valor_aluguel: '1000.00', valor_desconto: '0.00', valor: '1000.00', ordem: 70, tipoadm: 'A',
	observacao: 'A-001 REF 03/2026', locacao: 80, proprietario: 60, imovel: 90, repassar: 'S',
}]];
const CONTA_LOCACAO = [/FROM locacao_contab_contas IC/, [{ conta: 6000 }]];
const HISTORICO_TITULO = [/SELECT a.LIG_ID_ORDEM_(LOCACAO|ADM) ordem, b.HISTORICO historico/, [{ ordem: 70, historico: Buffer.from('Hist título') }]];

function regrasReceber({ lote = {}, atuais = [{ chave: 500, exercicio: 2026, competencia: 3, status: 'A' }], titulos = [tituloR()], baixas = null, totalBaixado = null, extras = [] } = {}) {
	return [
		...extras,
		loteRegra(lote),
		atuaisRegra(atuais),
		semEncerradas,
		[/FROM locacao_ct_receb a INNER JOIN ordens_locacao_parcelas o/, titulos],
		PARAMETROS, IMOBILIARIA, HISTORICOS, CONTA_MOVIMENTO,
		[/FROM locacao_ct_receb LIG JOIN mvto_locacoes MV/, (sql, r) => (baixas ? baixas(r) : [linhaBaixa({ LIG_CODIGO_CT_RECEB: r.codigo })])],
		MVTO_ALUGUEL,
		[/SELECT SUM\(bx.VALOR_UTILIZADO\) total/, (sql, r) => (totalBaixado ? totalBaixado(sql, r) : [{ total: null }])],
		CONTA_LOCACAO,
		HISTORICO_TITULO,
	];
}

beforeEach(() => {
	jest.clearAllMocks();
	executados = [];
	process.env.MULTI_EMPRESA = 'N';
	process.env.DB_PREFIX = 'demo';
});

// --------------------------------------------------------------------------------------------------- bloqueios

describe('bloqueios do recálculo', () => {
	const tipoDoErro = async (promessa) => {
		try {
			await promessa;
		} catch (erro) {
			expect(erro).toBeInstanceOf(ErroRecalculo);
			expect(erro.name).toBe('ErroRecalculo');
			return erro;
		}
		throw new Error('era esperado ErroRecalculo');
	};

	test('número do lote inválido não consulta o banco', async () => {
		responder([]);
		expect((await tipoDoErro(calcularRecalculo('abc'))).tipo).toBe('invalido');
		expect((await tipoDoErro(calcularRecalculo(0))).tipo).toBe('invalido');
		expect(executados).toHaveLength(0);
	});

	test('lote não encontrado', async () => {
		responder([[/FROM contabil_lote WHERE ID_LOTE/, []]]);
		expect((await tipoDoErro(calcularRecalculo(999))).tipo).toBe('nao_encontrado');
	});

	test('lote manual (M ou D) não é recalculado', async () => {
		for (const modulo of ['M', 'D']) {
			responder([loteRegra({ modulo })]);
			const erro = await tipoDoErro(calcularRecalculo(100));
			expect(erro.tipo).toBe('manual');
		}
	});

	test('módulo fora de R/I/P é recusado (o desktop montava um SQL vazio)', async () => {
		responder([loteRegra({ modulo: 'X' })]);
		expect((await tipoDoErro(calcularRecalculo(100))).tipo).toBe('invalido');
	});

	test('lote encerrado e lote com lançamento encerrado', async () => {
		responder([loteRegra({ status: 'E' })]);
		expect((await tipoDoErro(calcularRecalculo(100))).tipo).toBe('encerrado');
		responder([loteRegra(), atuaisRegra([{ chave: 500, exercicio: 2026, competencia: 3, status: 'E' }])]);
		expect((await tipoDoErro(calcularRecalculo(100))).tipo).toBe('encerrado');
	});

	test('lote sem lançamentos', async () => {
		responder([loteRegra(), atuaisRegra([])]);
		expect((await tipoDoErro(calcularRecalculo(100))).tipo).toBe('sem_lancamentos');
	});

	test('competência encerrada do lote ou dos lançamentos atuais', async () => {
		responder([loteRegra(), atuaisRegra([{ chave: 500, exercicio: 2026, competencia: 2, status: 'A' }]),
			[/FROM contabil_competencia/, (sql, r) => (Object.keys(r).some((k) => /^m\d/.test(k) && r[k] === 2) ? [{ exercicio: 2026, mes: 2 }] : [])]]);
		const erro = await tipoDoErro(calcularRecalculo(100));
		expect(erro.tipo).toBe('encerrado');
		expect(erro.detalhes.competencias).toEqual(['02/2026']);
		const consulta = executados.find((e) => /FROM contabil_competencia/.test(e.sql));
		expect(consulta.replacements.filial).toBe(1);
	});

	test('competência encerrada no período dos lançamentos recalculados (competência do título)', async () => {
		responder(regrasReceber({
			titulos: [tituloR({ competencia: '01/2026' })],
			extras: [[/FROM contabil_competencia/, (sql, r) => (r.m0 === 1 && r.e0 === 2026 ? [{ exercicio: 2026, mes: 1 }] : [])]],
		}));
		const erro = await tipoDoErro(calcularRecalculo(100));
		expect(erro.tipo).toBe('encerrado');
		expect(erro.message).toMatch(/lançaria na competência 01\/2026/);
	});

	test('competência do título fora do formato MM/AAAA', async () => {
		responder(regrasReceber({ titulos: [tituloR({ competencia: '3/26' })] }));
		const erro = await tipoDoErro(calcularRecalculo(100));
		expect(erro.tipo).toBe('invalido');
		expect(erro.detalhes).toEqual({ titulo: 500, competencia: '3/26' });
	});
});

// ------------------------------------------------------------------------------------------------ recebimentos

describe('recebimento', () => {
	test('simples: aluguel (1º e 2º lançamentos) e juros, multa e desconto do título', async () => {
		responder(regrasReceber({ baixas: () => [linhaBaixa({ juros: '20.00', multa: '5.00', desconto: '3.00', VALOR_PAGO: '1022.00' })] }));
		const calc = await calcularRecalculo('100');
		expect(calc.avisos).toEqual([]);
		expect(so(calc.lancamentos, resumo)).toEqual([
			'5|6000|1000.00|500|900|R', // 1º: recebimento do aluguel (conta da locação)
			'28|5|1022.00|500|900|R', // 2º: conta movimento: aluguel + juros + multa - desconto
			'5|50|20.00|500|900|R', // juros recebidos
			'5|51|5.00|500|900|R', // multa recebida
			'52|5|3.00|500|900|R', // desconto concedido
		]);
		const [primeiro, segundo, juros] = calc.lancamentos;
		expect(primeiro).toMatchObject({ exercicio: 2026, competencia: 3, historico: 'RECEB. ALUGUEL A-001 REF 03/2026', lig_id_historico: 4, lig_id_ordem: 70, lig_id_servico: 1, deb_cre: 'D', status: 'A' });
		expect(segundo).toMatchObject({ historico: 'A-001 REF 03/2026', lig_id_historico: 13 });
		expect(juros).toMatchObject({ historico: 'Hist título', lig_id_historico: 7, lig_id_ordem: 70, lig_id_servico: 0 });
		expect(calc.total).toBe(2050);
		expect(calc.baixasParciais).toEqual([]);
		expect(calc.baixasRemover).toEqual([]);
		expect(calc.lote).toMatchObject({ id: 100, modulo: 'R', filial: 1, exercicio: 2026, competencia: 3, chaves: [500], chaves_sem_titulo: [] });
		expect(calc.titulos).toEqual([expect.objectContaining({ codigo: 500, competencia: '03/2026', lancamentos: 5, total: 2050 })]);
		expect(gravacoes()).toHaveLength(0); // só cálculo
	});

	test('baixa parcial: desconta o que já foi baixado, apaga as baixas do título e grava a nova (tipo com 1 letra)', async () => {
		responder(regrasReceber({
			titulos: [tituloR({ parcial: 'S', valor: '400.00' })],
			baixas: () => [linhaBaixa({ parcial: 'S' })],
			totalBaixado: () => [{ total: '300.00' }], // baixas de outros títulos do mesmo movimento
		}));
		const calc = await calcularRecalculo(100);
		expect(so(calc.lancamentos, resumo)).toEqual(['5|6000|400.00|500|900|R', '28|5|400.00|500|900|R']);
		expect(calc.baixasRemover).toEqual([{ lig_codigo_ct_receb: 500 }]);
		expect(calc.baixasParciais).toEqual([{ lig_id_mvto_loca: 3000, lig_id_servico: 1, tipo_lancamento: 'P', valor_utilizado: 400, lig_codigo_ct_receb: 500 }]);
		// as baixas do próprio título (que serão apagadas) não entram no total já baixado
		const soma = executados.find((e) => /SUM\(bx.VALOR_UTILIZADO\)/.test(e.sql));
		expect(soma.sql).toMatch(/NOT IN \(:removidos\)/);
		expect(soma.replacements).toMatchObject({ mvtoLoca: 3000, servico: 1, tipo: 'P', dataPgto: '2026-03-10', removidos: [500] });
	});

	test('correções 1 e 3: os títulos do lote se somam e a baixa parcial de um vale para o seguinte', async () => {
		responder(regrasReceber({
			atuais: [501, 502].map((chave) => ({ chave, exercicio: 2026, competencia: 3, status: 'A' })),
			titulos: [
				tituloR({ codigo: 501, parcial: 'S', valor: '400.00', data_pgto: '2026-03-10', documento: 'DOC-501' }),
				tituloR({ codigo: 502, parcial: 'S', valor: '800.00', data_pgto: '2026-03-20', documento: 'DOC-502' }),
			],
			baixas: (r) => [linhaBaixa({ LIG_CODIGO_CT_RECEB: r.codigo, parcial: 'S', data_pgto: r.codigo === 501 ? '2026-03-10' : '2026-03-20' })],
		}));
		const calc = await calcularRecalculo(100);
		// 501 baixa 400; 502 vê os 400 de 501 e baixa só os 600 que faltam do aluguel (no desktop: 800, sem enxergar os 400)
		expect(so(calc.lancamentos, resumo)).toEqual([
			'5|6000|400.00|501|900|R', '28|5|400.00|501|900|R',
			'5|6000|600.00|502|900|R', '28|5|600.00|502|900|R',
		]);
		expect(calc.baixasRemover).toEqual([{ lig_codigo_ct_receb: 501 }, { lig_codigo_ct_receb: 502 }]);
		expect(calc.baixasParciais.map((b) => [b.lig_codigo_ct_receb, b.valor_utilizado])).toEqual([[501, 400], [502, 600]]);
		expect(calc.titulos.map((t) => [t.codigo, t.lancamentos])).toEqual([[501, 2], [502, 2]]);
	});

	test('encargos que não fecham com o valor pago: aviso, sem mudar os valores (como no desktop)', async () => {
		// multa preenchida no título que o banco não cobrou: valor pago = valor + juros
		responder(regrasReceber({ baixas: () => [linhaBaixa({ juros: '20.00', multa: '5.00', VALOR_PAGO: '1020.00' })] }));
		const calc = await calcularRecalculo(100);
		expect(so(calc.lancamentos, resumo).slice(0, 2)).toEqual(['5|6000|1000.00|500|900|R', '28|5|1025.00|500|900|R']);
		expect(calc.avisos).toEqual([expect.objectContaining({ codigo: 'encargos_divergentes', mensagem: expect.stringMatching(/dá 1025.00, mas o valor pago é 1020.00/) })]);
	});

	test('título só de extra (sem aluguel): a rotina de baixa não lança; aviso do título e do lote vazio', async () => {
		responder(regrasReceber({
			baixas: () => [linhaBaixa({ tipo: 'EX', servico: 36, VALOR: '47.85', VALOR_PAGO: '47.85' })],
			extras: [[/FROM mvto_locacoes MV LEFT JOIN boxes/, [{
				ID_CONTROLE: 3001, tipo: 'EX', servico: 36, valor_aluguel: '0', valor_desconto: '0', valor: '47.85', ordem: 70, tipoadm: 'A',
				observacao: 'EXTRA: COLETA DE LIXO', locacao: 80, proprietario: 60, imovel: 90, repassar: 'N',
			}]]],
		}));
		const calc = await calcularRecalculo(100);
		expect(calc.lancamentos).toEqual([]);
		expect(calc.avisos.map((a) => [a.codigo, a.titulo])).toEqual([['titulo_sem_lancamento', 500], ['sem_resultado', undefined]]);
	});

	test('título que não volta no recálculo: aviso com o motivo', async () => {
		responder(regrasReceber({
			atuais: [500, 777].map((chave) => ({ chave, exercicio: 2026, competencia: 3, status: 'A' })),
			extras: [[/SELECT t.CODIGO codigo, t.VALOR_PAGO valor_pago/, [{ codigo: 777, valor_pago: '0.00', ligacoes: 1 }]]],
		}));
		const calc = await calcularRecalculo(100);
		expect(calc.lote.chaves_sem_titulo).toEqual([777]);
		expect(calc.lote.titulos_fora).toEqual([{ codigo: 777, motivo: 'sem_pagamento' }]);
		expect(calc.avisos).toEqual([expect.objectContaining({ codigo: 'titulo_fora_do_recalculo', mensagem: expect.stringMatching(/^Título 777: o título não tem valor pago/) })]);
	});

	test('os nomes dos bancos são lidos a cada chamada (empresa da requisição)', async () => {
		responder(regrasReceber());
		process.env.DB_PREFIX = 'empresa_a';
		await calcularRecalculo(100);
		expect(executados.some((e) => e.sql.includes('`empresa_a_financeiro`.ct_receb'))).toBe(true);
		executados = [];
		process.env.DB_PREFIX = 'empresa_b';
		await calcularRecalculo(100);
		expect(executados.some((e) => e.sql.includes('`empresa_b_financeiro`.ct_receb'))).toBe(true);
		expect(executados.some((e) => e.sql.includes('empresa_a_'))).toBe(false);
	});

	test('todas as consultas usam a transação recebida', async () => {
		responder(regrasReceber());
		const transaction = { id: 'tx-calculo' };
		await calcularRecalculo(100, { transaction });
		expect(executados.length).toBeGreaterThan(5);
		expect(executados.every((e) => e.transaction === transaction)).toBe(true);
	});
});

// ------------------------------------------------------------------------------------------------- pagamentos

const tituloP = (dados = {}) => ({ codigo: 700, mvto_parcial: 'N', filial: 1, data_pgto: '2026-03-15', documento: 'REP-700', valor: '870.00', parcial: 'N', competencia: '03/2026', cod_baixa: 950, ...dados });
const mvtoRepasse = (dados = {}) => ({
	id_controle: 11, proprietario: 60, locacao: 80, tipo: 'RA', prenota: 0, imovel: 90, ordem: 40, servico: 8, base_ir: '0.00', gerador: 500,
	valor_aluguel: '1000.00', valor_desconto: '0.00', valor: '1000.00', decimo: 'N', filial_imovel: 1, observacao_mvto: 'obs do movimento',
	historico_receb: 'A-001 REF: 03/2026 Ordem 70', ...dados,
});

function regrasPagar({ titulos = [tituloP()], ctPagar = { juros: '0', multa: '0', desconto: '0' }, taxaLigada = false, extras = [] } = {}) {
	return [
		...extras,
		loteRegra({ modulo: 'P' }),
		atuaisRegra([{ chave: 700, exercicio: 2026, competencia: 3, status: 'A' }]),
		semEncerradas,
		[/FROM contrato_adm_ct_pagar a INNER JOIN ordens_contrato_adm o/, titulos],
		PARAMETROS, IMOBILIARIA, HISTORICOS,
		[/contas_mvtos A LEFT JOIN .*mv_conta B/, [{ cod_baixa: 950, conta_contabil: 28, lig_id_historico: 13, lig_id_historico_pagar: 14, descricao: 'BANCO', imprimir: 'N' }]],
		[/SELECT P.LIG_ID_ORDEM_ADM ordem, P.LIG_ID_PRENOTA prenota/, [{ ordem: 40, prenota: 0, fornecedor: 60, fis_jur: 'F' }]],
		[/FROM contrato_adm_ct_pagar P LEFT JOIN mvto_contrato_adm M/, [mvtoRepasse(), mvtoRepasse({ id_controle: 12, tipo: 'TA', servico: 3, valor: '100.00', valor_aluguel: '0', base_ir: '0' })]],
		[/TIPO_LANCAMENTO IN \('RE', 'REE'\)/, [{ total: null }]],
		[/TIPO_LANCAMENTO IN \('EX'\)/, [{ total: null }]],
		[/M.TIPO_LANCAMENTO = 'IR'/, [{ valor: '30.00' }]], // IR do proprietário pessoa física
		[/WHERE TIPO_LANCAMENTO = 'TA' AND LIG_ID_ORDEM_ADM/, [{ id: 12, valor: '100.00', lig: taxaLigada ? 11 : 0, decimo: 'N' }]],
		[/FROM locacao_imoveis A/, [{ perc_taxa_adm: '10.00', taxa_decimo_perc: '0' }]],
		[/SELECT ID_CONTROLE id, VALOR valor, BASE_CALCULO_IR base_ir/, [{ id: 11, valor: '1000.00', base_ir: '0', valor_aluguel: '1000.00', valor_desconto: '0' }]],
		[/SELECT JUROS juros, VALOR_MULTA multa, DESCONTO desconto FROM/, [ctPagar]],
		[/SELECT a.LIG_ID_ORDEM_ADM ordem, b.HISTORICO historico/, [{ ordem: 40, historico: 'Hist pagamento' }]],
	];
}

describe('pagamento', () => {
	test('repasse com taxa de administração e IR do proprietário; liga a taxa ao lançamento base (efeito)', async () => {
		responder(regrasPagar());
		const calc = await calcularRecalculo(100);
		expect(so(calc.lancamentos, resumo)).toEqual([
			'7000|5|970.00|700|950|P', // bruto 1.000,00 - IR do proprietário 30,00
			'5|28|870.00|700|950|P', // líquido: 1.000,00 - taxa 100,00 - IR 30,00
			'5|6193|100.00|700|950|P', // taxa de administração
		]);
		expect(calc.lancamentos[0]).toMatchObject({ historico: ' A-001 REF: 03/2026 Ordem Locação 70', lig_id_historico: 12, lig_id_ordem: 40, lig_id_servico: 8 });
		expect(calc.lancamentos[1]).toMatchObject({ historico: 'REPASSE ALUGUEL A-001 REF: 03/2026 Ordem Locação 70 ', lig_id_historico: 14 });
		expect(calc.lancamentos[2]).toMatchObject({ historico: 'TAXA ADM A-001 REF: 03/2026 Ordem Locação 70', lig_id_historico: 7, lig_id_servico: 3 });
		expect(calc.efeitos).toEqual([expect.objectContaining({
			tipo: 'ligar_taxa_adm', tabela: 'mvto_contrato_adm', valores: { LIG_ID_CONTROLE: 11, PERC_TAXA_ADM: 10 }, onde: { ID_CONTROLE: 12 }, titulo: 700,
		})]);
		expect(calc.total).toBe(1940);
	});

	test('taxa já ligada: nenhum efeito', async () => {
		responder(regrasPagar({ taxaLigada: true }));
		const calc = await calcularRecalculo(100);
		expect(calc.efeitos).toEqual([]);
		expect(calc.lancamentos[1].valor).toBe(870);
	});

	test('juros, multa e desconto do título a pagar', async () => {
		responder(regrasPagar({ taxaLigada: true, ctPagar: { juros: '15.00', multa: '5.00', desconto: '2.00' } }));
		const calc = await calcularRecalculo(100);
		expect(so(calc.lancamentos.slice(3), resumo)).toEqual(['81|5|15.00|700|950|P', '82|5|5.00|700|950|P', '5|83|2.00|700|950|P']);
		expect(calc.lancamentos[3]).toMatchObject({ historico: 'Hist pagamento', lig_id_historico: 10, lig_id_ordem: 40, lig_id_servico: 0 });
	});

	test('correção 7: líquido negativo de um movimento é descontado do líquido do movimento seguinte', async () => {
		// RA 11 (aluguel 1.000,00, taxa 100,00) com extras do proprietário de 1.200,00: líquido -300,00;
		// RA 13 (aluguel 1.000,00, sem taxa): líquido 1.000,00 - 300,00 = 700,00 (o desktop gravava 1.000,00)
		responder(regrasPagar({
			taxaLigada: true,
			extras: [
				[/M.TIPO_LANCAMENTO = 'IR'/, []],
				[/TIPO_LANCAMENTO IN \('EX'\)/, [{ total: '1200.00' }]],
				[/FROM contabil_param_imobiliaria_extras E/, [{ debito: 5, credito: 6500 }]],
				[/FROM contrato_adm_ct_pagar P LEFT JOIN mvto_contrato_adm M/, [
					mvtoRepasse(),
					mvtoRepasse({ id_controle: 15, tipo: 'EX', servico: 20, valor: '1200.00', valor_aluguel: '0' }),
					mvtoRepasse({ id_controle: 13, imovel: 91, locacao: 81 }),
				]],
			],
		}));
		const calc = await calcularRecalculo(100);
		expect(so(calc.lancamentos, resumo)).toEqual([
			'7000|5|1000.00|700|950|P', // bruto do RA 11; sem 2º lançamento (líquido -300,00)
			'5|6500|1200.00|700|950|P', // extra do proprietário
			'7000|5|1000.00|700|950|P', // bruto do RA 13
			'5|28|700.00|700|950|P', // líquido do RA 13 com os -300,00 do RA 11
		]);
	});

	test('correção 2: título a pagar parcial não apaga nem grava baixa parcial', async () => {
		responder(regrasPagar({ taxaLigada: true, titulos: [tituloP({ parcial: 'S', mvto_parcial: 'S' })] }));
		const calc = await calcularRecalculo(100);
		expect(calc.baixasRemover).toEqual([]);
		expect(calc.baixasParciais).toEqual([]);
		expect(executados.some((e) => /contabil_mvto_baixa/.test(e.sql))).toBe(false);
	});
});

// ------------------------------------------------------------------------------------------------ gravação

describe('aplicarRecalculo', () => {
	const calculo = (dados = {}) => ({
		lote: { id: 100, modulo: 'R', filial: 1, titulos_fora: [] },
		lancamentos: [
			{ exercicio: 2026, competencia: 3, lig_id_debito: 5, lig_id_credito: 6000, valor: 400, historico: 'RECEB. ALUGUEL A-001', lig_id_historico: 4, chave_mvto: 500, cod_baixa: 900, tipo_lancamento: 'R', lig_id_ordem: 70, lig_id_servico: 1 },
			{ exercicio: 2026, competencia: 3, lig_id_debito: 28, lig_id_credito: 5, valor: 400.1, historico: 'A-001', lig_id_historico: 13, chave_mvto: 500, cod_baixa: 900, tipo_lancamento: 'R', lig_id_ordem: 70, lig_id_servico: 1 },
		],
		baixasParciais: [{ lig_id_mvto_loca: 3000, lig_id_servico: 1, tipo_lancamento: 'P', valor_utilizado: 400, lig_codigo_ct_receb: 500 }],
		baixasRemover: [{ lig_codigo_ct_receb: 500 }],
		efeitos: [{ tipo: 'ligar_taxa_adm', banco: 'principal', tabela: 'mvto_contrato_adm', valores: { LIG_ID_CONTROLE: 11, PERC_TAXA_ADM: 10 }, onde: { ID_CONTROLE: 12 } }],
		total: 800.1,
		avisos: [],
		...dados,
	});
	const regrasGravar = ({ lote = {}, anteriores = null } = {}) => [
		[/FROM contabil_lote WHERE ID_LOTE = :id FOR UPDATE/, [{ id: 100, modulo: 'R', filial: 1, exercicio: 2026, competencia: 3, status: 'A', historico: 'Baixa 900 Recalculado em 01/02/2026', ...lote }]],
		[/FROM contabil_lote_mvto WHERE LIG_ID_LOTE = :id ORDER BY ID_MVTO/, anteriores || [
			{ id: 1, exercicio: 2026, competencia: 3, lig_id_debito: 5, lig_id_credito: 6000, valor: '1000.00', historico: 'antigo', lig_id_historico: 4, chave_mvto: 500, cod_baixa: 900, tipo_lancamento: 'R', documento: '', status: 'A' },
		]],
		semEncerradas,
		[/SELECT DOCUMENTO documento FROM `demo_financeiro`.ct_receb/, [{ documento: 'DOC-500' }]],
	];

	test('grava tudo na transação recebida, na ordem do desktop corrigido', async () => {
		responder(regrasGravar());
		const transaction = { id: 'tx' };
		const r = await aplicarRecalculo(calculo(), { transaction });
		expect(executados.every((e) => e.transaction === transaction)).toBe(true);
		const g = gravacoes();
		expect(g.map((e) => e.sql.split(' ').slice(0, 3).join(' '))).toEqual([
			'UPDATE mvto_contrato_adm SET', // efeito
			'DELETE FROM contabil_mvto_baixa', // baixas parciais dos títulos parciais
			'DELETE FROM contabil_lote_mvto', // lançamentos antigos
			'INSERT INTO contabil_lote_mvto', 'INSERT INTO contabil_lote_mvto',
			'INSERT INTO contabil_mvto_baixa',
			'UPDATE contabil_lote SET',
		]);
		expect(g[0].sql).toBe('UPDATE mvto_contrato_adm SET LIG_ID_CONTROLE = :v_LIG_ID_CONTROLE, PERC_TAXA_ADM = :v_PERC_TAXA_ADM WHERE ID_CONTROLE = :w_ID_CONTROLE');
		expect(g[0].replacements).toEqual({ v_LIG_ID_CONTROLE: 11, v_PERC_TAXA_ADM: 10, w_ID_CONTROLE: 12 });
		expect(g[1].replacements).toEqual({ remover: [500] });
		expect(g[2].replacements).toEqual({ id: 100 });
		esperarEnvioAntes('DELETE FROM contabil_lote_mvto');
		expect(g[3].replacements).toMatchObject({ lote: 100, debito: 5, credito: 6000, valor: 400, chave: 500, documento: 'DOC-500', tipo: 'R', cod_baixa: 900, lig_id_historico: 4, servico: 1, ordem: 70 });
		expect(g[4].replacements).toMatchObject({ valor: 400.1, documento: 'DOC-500' });
		expect(g[5].replacements).toEqual({ lote: 100, mvto: 3000, servico: 1, tipo: 'P', valor: 400, titulo: 500 });
		expect(g[6].replacements).toMatchObject({ id: 100, total: 800.1, historico: `Baixa 900 Recalculado em ${hojeBr()}` });
		expect(g[6].replacements.data).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(g[6].sql).toMatch(/DATA_ALTERACAO = :data, DATA_RECALCULO = :data/);
		// documento do título lido uma vez só
		expect(executados.filter((e) => /SELECT DOCUMENTO documento/.test(e.sql))).toHaveLength(1);
		expect(r.total).toBe(800.1);
		expect(r.antes).toEqual([expect.objectContaining({ lig_id_debito: 5, lig_id_credito: 6000, valor: 1000, historico: 'antigo' })]);
		expect(r.depois.map((l) => [l.valor, l.documento])).toEqual([[400, 'DOC-500'], [400.1, 'DOC-500']]);
	});

	test('histórico com 255 caracteres no máximo e só com a data do último recálculo', () => {
		const { historicoRecalculado } = _internos;
		expect(historicoRecalculado('Baixa X', '2026-12-07')).toBe('Baixa X Recalculado em 07/12/2026');
		expect(historicoRecalculado('Baixa X Recalculado em 01/01/2026 Recalculado em 02/02/2026', '2026-12-07')).toBe('Baixa X Recalculado em 07/12/2026');
		const longo = historicoRecalculado('A'.repeat(300), '2026-12-07');
		expect(longo).toHaveLength(255);
	});

	test('lançamento sem título ou de outro tipo fica com o documento vazio; pagamento lê ct_pagar', async () => {
		responder([...regrasGravar({ lote: { modulo: 'P' } }), [/SELECT DOCUMENTO documento FROM `demo_financeiro`.ct_pagar/, [{ documento: 'REP-700' }]]]);
		const c = calculo({
			lote: { id: 100, modulo: 'P', filial: 1 },
			lancamentos: [
				{ ...calculo().lancamentos[0], tipo_lancamento: 'P', chave_mvto: 700 },
				{ ...calculo().lancamentos[1], tipo_lancamento: 'P', chave_mvto: 0 },
			],
			efeitos: [],
		});
		await aplicarRecalculo(c, { transaction: { id: 'tx' } });
		const inserts = gravacoes().filter((e) => /^INSERT INTO contabil_lote_mvto/.test(e.sql));
		expect(inserts.map((e) => e.replacements.documento)).toEqual(['REP-700', '']);
		// correção 2: no pagar não apaga nem grava baixa parcial, mesmo que o cálculo traga alguma
		expect(gravacoes().some((e) => /contabil_mvto_baixa/.test(e.sql))).toBe(false);
	});

	test('sem lançamentos: sem_lancamentos com o motivo e nada gravado', async () => {
		responder(regrasGravar());
		const c = calculo({ lancamentos: [], lote: { id: 100, modulo: 'R', titulos_fora: [{ codigo: 777, motivo: 'sem_ligacao' }] } });
		await expect(aplicarRecalculo(c, { transaction: { id: 'tx' } })).rejects.toMatchObject({ tipo: 'sem_lancamentos', message: expect.stringMatching(/título 777: o recebimento não está ligado/) });
		expect(executados).toHaveLength(0);
	});

	test('lote encerrado entre o cálculo e a gravação: nada gravado', async () => {
		responder(regrasGravar({ lote: { status: 'E' } }));
		await expect(aplicarRecalculo(calculo(), { transaction: { id: 'tx' } })).rejects.toMatchObject({ tipo: 'encerrado' });
		responder(regrasGravar({ anteriores: [{ id: 1, exercicio: 2026, competencia: 3, status: 'E' }] }));
		await expect(aplicarRecalculo(calculo(), { transaction: { id: 'tx' } })).rejects.toMatchObject({ tipo: 'encerrado' });
		responder([[/FROM contabil_competencia/, [{ exercicio: 2026, mes: 3 }]], ...regrasGravar()]);
		await expect(aplicarRecalculo(calculo(), { transaction: { id: 'tx' } })).rejects.toMatchObject({ tipo: 'encerrado', detalhes: { competencias: ['03/2026'] } });
		expect(gravacoes()).toHaveLength(0);
	});

	test('efeito desconhecido é recusado antes de gravar qualquer coisa', async () => {
		responder(regrasGravar());
		const c = calculo({ efeitos: [calculo().efeitos[0], { tipo: 'apagar_tudo', tabela: 'contabil_lote', valores: {}, onde: {} }] });
		await expect(aplicarRecalculo(c, { transaction: { id: 'tx' } })).rejects.toMatchObject({ tipo: 'invalido' });
		expect(gravacoes()).toHaveLength(0);
	});

	test('sem lote no cálculo', async () => {
		responder([]);
		await expect(aplicarRecalculo({}, {})).rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('utilitários', () => {
	test('BuscaTroca troca todas as ocorrências e o blob vem em UTF-8 ou Latin-1', () => {
		expect(_internos.buscaTroca('Ordem 1 Ordem 2', 'Ordem', 'Ordem Locação')).toBe('Ordem Locação 1 Ordem Locação 2');
		expect(_internos.texto(Buffer.from('PRÓPRIOS', 'utf8'))).toBe('PRÓPRIOS');
		expect(_internos.texto(Buffer.from('PRÓPRIOS', 'latin1'))).toBe('PRÓPRIOS');
		expect(_internos.cent('1234.56')).toBe(123456);
		expect(_internos.cent(null)).toBe(0);
		expect(_internos.reais(100110)).toBe(1001.1);
	});
});
