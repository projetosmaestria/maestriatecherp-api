/*
 * Testes da Ordem de Faturamento (services/vendas/ordem_faturamento e o controller), sem banco, com o banco falso de
 * test/financeiro/banco_falso.js: leitura e conferência do formulário, busca e listagem (empresas liberadas, resumo,
 * valor total), a seleção de pedidos de cada tipo (com a correção do pedido em duas ordens), a gravação numa transação
 * (cabeçalho e seleção conferidos de novo, desconto, alteração só em aberto, pedidos tirados soltando as parcelas), a
 * exclusão só sem faturamentos, o relatório e as permissões do item 330.
 * Rodar: npx jest test/vendas/ordem_faturamento.test.js
 */
jest.mock('../../utils/banco_empresa', () => {
	const caches = [];
	return {
		banco: (n) => ({ financeiro: 'fin', principal: 'pri', publico: 'pub' }[n] || `x_${n}`), prefixo: () => 'x', multiEmpresa: () => false, config: () => '',
		chave: () => 'x',
		porEmpresa: (f) => { const c = { v: f() }; caches.push([c, f]); return () => c.v; },
		__reset: () => caches.forEach(([c, f]) => { c.v = f(); }),
	};
});
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('../financeiro/banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: jest.fn((t, rotina) => rotina(t || 'T')),
		agora: () => ({ data: '2026-12-09', hora: '10:00:00' }),
		__falso: falso,
	};
});
jest.mock('../../databases/sq_principal', () => ({ escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`, query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	verificarCodificarPk: (v) => v,
	verificarDecodificarPk: (v) => v,
	verificarPermissao: jest.fn(async () => true),
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => null),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async () => true),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const bancoEmpresa = require('../../utils/banco_empresa');
const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const regras = require('../../services/vendas/ordem_faturamento/regras');
const consulta = require('../../services/vendas/ordem_faturamento/consulta');
const gravacao = require('../../services/vendas/ordem_faturamento/gravacao');
const relatorio = require('../../services/vendas/ordem_faturamento/relatorio');
const servico = require('../../services/vendas/ordem_faturamento');
const controller = require('../../controllers/vendas/ordem_faturamento');

const falso = b.__falso;

/* Estrutura do banco: todas as colunas novas presentes. */
function estruturaCompleta() {
	const colunas = {
		ordens_fatur: ['CODIGO', 'UTILIZAR_NBS_INFORMADO', 'ITEM_SERVICO_NBS', 'CODIGO_SERVICO_MUNICIPIO', 'TRIBUTACAO_MUNICIPIO_ID'],
		cad_orca: ['MERCADOLIVRE_FULFILLMENT', 'B2W_FULFILLMENT', 'MAGALU_FULFILLMENT'],
		transacoes: ['FATPRODUTOS', 'FATURAR_SERVICO_VALOR_RECEBIMENTO', 'FATURAR_PRODUTO_VALOR_RECEBIMENTO', 'DISTRIBUICAO'],
		importacao_planilha_servicos_itens: ['ID_PEDIDO', 'CODIGO_SERVICO_MUNICIPIO'],
	};
	falso.quando(/information_schema\.COLUMNS/, (repl) => (colunas[repl.tabela] || []).map((c) => ({ c })));
}

beforeEach(() => {
	falso.limpar();
	jest.restoreAllMocks();
	jest.clearAllMocks();
	bancoEmpresa.__reset();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.permitidas.mockImplementation(async () => null);
	filiais.condicao.mockImplementation(async () => '');
	filiais.liberada.mockImplementation(async () => true);
	estruturaCompleta();
});

/* ---------- Regras ---------- */

describe('regras', () => {
	test('competência aceita MM/AAAA e AAAA-MM e recusa mês inválido', () => {
		expect(regras.competencia('1/2027')).toBe('01/2027');
		expect(regras.competencia('2027-02')).toBe('02/2027');
		expect(regras.competencia('13/2027')).toBe('');
		expect(regras.mesDaCompetencia('02/2028')).toEqual({ inicio: '2028-02-01', fim: '2028-02-29' });
		expect(regras.proximaCompetencia(new Date(2026, 11, 9))).toBe('01/2027');
	});

	test('normalizar: pedidos únicos, parcelas só na ordem de recebimentos, frete e destinatário como o desktop', () => {
		const d = regras.normalizar({
			empresa: '1', transacao: '5', serie: '3', plano: '120', tipo: 'pedidos', venc_contrato: '2027-01',
			pedidos: [{ codigo: 10, desconto: '1.234' }, { codigo: 10, desconto: 5 }, { codigo: 0 }], parcelas: [1, 2],
			nao_faturar_frete: 'N', considerar_frete_recebimento: 'N', destinatario: 'RESPONSAVEL', tipo_utilizacao: 'xx',
		});
		expect(d.pedidos).toEqual([{ codigo: 10, desconto: 1.23 }]);
		expect(d.parcelas).toEqual([]);
		expect(d.considerar_frete_recebimento).toBe('S');
		expect(d.destinatario).toBe('CLIENTE');
		expect(d.tipo_utilizacao).toBe('');
		const r = regras.normalizar({ tipo: 'recebimentos', parcelas: ['7', 7, 8], pedidos: [{ codigo: 1 }], destinatario: 'responsavel' });
		expect(r.parcelas).toEqual([7, 8]);
		expect(r.pedidos).toEqual([]);
		expect(r.destinatario).toBe('RESPONSAVEL');
		expect(regras.normalizar({ tipo: 'invalido' }).tipo).toBe('todos');
	});

	test('validar: campos obrigatórios e ao menos um pedido', () => {
		const erros = regras.validar(regras.normalizar({}));
		expect(erros).toEqual(expect.arrayContaining([
			'Informe a empresa.', 'Informe a transação.', 'Informe a série.', 'Informe o plano de contas.',
			'Informe o vencimento dos contratos (mês/ano).', 'Selecione ao menos um contrato/pedido.',
		]));
		expect(regras.validar(regras.normalizar({ tipo: 'recebimentos' }))).toContain('Selecione ao menos um recebimento.');
	});

	test('tipo da série e conferência do item de serviço e do tipo de utilização', () => {
		expect(regras.tipoDaSerie({ modelo: '99', origem: 'P' })).toBe('servico');
		expect(regras.tipoDaSerie({ modelo: '55', mod_sintegra: '99', origem: 'P' })).toBe('servico');
		expect(regras.tipoDaSerie({ modelo: '99', origem: 'T' })).toBe('');
		expect(regras.tipoDaSerie({ modelo: '22' })).toBe('comunicacao');
		const d = regras.normalizar({ item_servico: 5, utilizar_nbs: 'S', item_servico_nbs: 9 });
		expect(regras.validarComSerie(d, '')).toEqual([]);
		expect(d).toMatchObject({ item_servico: 0, utilizar_nbs: 'N', item_servico_nbs: 0, tipo_utilizacao: 'OU' });
		expect(regras.validarComSerie(regras.normalizar({}), 'servico')[0]).toMatch(/item da lista de serviços/);
		expect(regras.validarComSerie(regras.normalizar({}), 'comunicacao')[0]).toMatch(/tipo de utilização/);
	});

	test('desconto da ordem dentro do total sem descontos', () => {
		expect(regras.descontoValido(-1, 100)).toBe(0);
		expect(regras.descontoValido(100, 100)).toBe(100);
		expect(regras.descontoValido(100.01, 100)).toBeNull();
		expect(regras.valorAFaturar(100, 12.5)).toBe(87.5);
	});
});

/* ---------- Consulta ---------- */

describe('consulta', () => {
	test('busca rápida: cada palavra no código, empresa, transação ou série', () => {
		const repl = {};
		const sql = consulta.condicaoTexto('matriz 12', repl);
		expect(sql).toMatch(/o\.CODIGO LIKE :c0 OR e\.RAZAO_SOCIAL LIKE :p0/);
		expect(sql).toMatch(/\) AND \(/);
		expect(repl).toMatchObject({ p0: '%matriz%', c1: '12%' });
		expect(consulta.condicaoTexto('  ', {})).toBeNull();
	});

	test('situações pedidas: padrão em aberto, inválidas ignoradas', () => {
		expect(consulta.situacoesPedidas(undefined)).toEqual(['A']);
		expect(consulta.situacoesPedidas('f,x,c')).toEqual(['F', 'C']);
		expect(consulta.situacoesPedidas('x')).toEqual(['A', 'F', 'C']);
	});

	test('listar: empresas liberadas, resumo por situação e valor total só das ordens da página', async () => {
		filiais.condicao.mockImplementation(async () => ' AND o.FILIAL IN (1,3)');
		falso.quando(/GROUP BY o\.SITUACAO/, [{ situacao: 'A', qtd: 2 }, { situacao: 'F', qtd: 5 }]);
		falso.quando(/ORDER BY o\.CODIGO DESC/, [
			{ codigo: 9, situacao: 'A', data_cadastro: '2026-12-01', empresa: 1, empresa_reduzido: 'MATRIZ', transacao: 5, transacao_nome: 'VENDA', serie_nome: 'NF', lote: 0, recebimentos: 'N' },
			{ codigo: 8, situacao: 'A', empresa: 3, empresa_reduzido: 'FILIAL', transacao: 7, transacao_nome: 'SERVICO', lote: 0, recebimentos: 'S' },
		]);
		falso.quando(/FROM pri\.cad_orca O WHERE O\.ORDEM_FATUR IN/, (repl) => (repl.ordens.includes(9) ? [{ ordem: 9, total: 150.456 }] : []));
		falso.quando(/FROM pri\.par_orca PO LEFT JOIN fin\.ct_receb/, (repl) => (repl.ordens.includes(8) ? [{ ordem: 8, total: 80 }] : []));
		const r = await consulta.listar({ situacoes: 'A' }, { userId: 1 });
		expect(r.total).toBe(2);
		expect(r.resumo).toEqual({ A: 2, F: 5, C: 0 });
		expect(r.data.map((d) => [d.codigo, d.total, d.empresa_nome, d.transacao_nome])).toEqual([
			[9, 150.46, '01 / MATRIZ', '005 / VENDA'], [8, 80, '03 / FILIAL', '007 / SERVICO'],
		]);
		const sqlLista = falso.consultar.mock.calls.map(([sql]) => sql).find((s) => /ORDER BY o\.CODIGO DESC/.test(s));
		expect(sqlLista).toMatch(/o\.FILIAL IN \(1,3\)/);
		expect(sqlLista).toMatch(/o\.SITUACAO IN \(:situacoes\)/);
	});

	test('filtro avançado inválido vira erro de validação', async () => {
		await expect(consulta.listar({ avancado: '{"op":"E","itens":[{"campo":"situacao","operador":"em","valor":[]}]}' }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('linha da grade: desconto padrão do pedido, desconto da ordem e valor a faturar', () => {
		const base = { codigo: 1, total_geral: 90, desc_prod: 8, desc_serv: 2, desc_ordem: 0, sit_separ: 'I', tipo: '1', situacao: 'AI', numero_nf: 0 };
		expect(consulta.formatarPedido(base, false)).toMatchObject({ total_sem_desconto: 100, desconto: 10, valor: 90, desconto_editavel: true, situacao_nome: 'Em aberto' });
		expect(consulta.formatarPedido({ ...base, desc_ordem: 25, sit_separ: 'N', numero_nf: 42, serie_nf: 'NF' }, false))
			.toMatchObject({ desconto: 25, valor: 75, desconto_editavel: false, faturamento: 'NF-000000042' });
		expect(consulta.formatarPedido({ ...base, valor_pago: 33, parcela: 7, documento: 'D1' }, true)).toMatchObject({ desconto: 0, valor: 33, parcela: 7, documento: 'D1' });
	});

	test('seleção de pedidos: condição do tipo, empresa, fulfillment e a correção do pedido em outra ordem', async () => {
		falso.quando(/SELECT DISTINCT/, []);
		await consulta.pedidosDisponiveis({ tipo: 'pedidos', empresa: '2', serie: 3, texto: 'joao' });
		let sql = falso.consultar.mock.calls.map(([s]) => s).find((s) => /SELECT DISTINCT/.test(s));
		expect(sql).toMatch(/O\.SIT_SEPAR <> 'N' AND O\.SITUACAO = 'AI'/);
		expect(sql).toMatch(/O\.FILIAL = :empresa/);
		expect(sql).toMatch(/MERCADOLIVRE_FULFILLMENT = 'N'/);
		expect(sql).toMatch(/O\.ORDEM_FATUR IS NULL OR O\.ORDEM_FATUR <= 0 OR O\.ORDEM_FATUR NOT IN/);
		expect(sql).toMatch(/O\.SERIE = :serie OR O\.SERIE = 0/);
		expect(sql).toMatch(/CRT\.DOCUMENTO LIKE :texto/);

		falso.consultar.mockClear();
		await consulta.pedidosDisponiveis({ tipo: 'contratos', empresa: 'qualquer', venc_contrato: '02/2027' });
		sql = falso.consultar.mock.calls.map(([s]) => s).find((s) => /SELECT DISTINCT/.test(s));
		const repl = falso.consultar.mock.calls.find(([s]) => /SELECT DISTINCT/.test(s))[1];
		expect(sql).toMatch(/O\.TIPO = '4'/);
		expect(sql).toMatch(/PO\.VENCIMENTO BETWEEN :mesInicio AND :mesFim/);
		expect(sql).toMatch(/N\.DATA_EMISSAO BETWEEN :mesInicio AND :mesFim/);
		expect(sql).toMatch(/O\.FILIAL = 0/);
		expect(sql).not.toMatch(/O\.ORDEM_FATUR IS NULL OR O\.ORDEM_FATUR <= 0 OR O\.ORDEM_FATUR NOT IN/);
		expect(repl).toMatchObject({ mesInicio: '2027-02-01', mesFim: '2027-02-28' });

		falso.consultar.mockClear();
		filiais.permitidas.mockImplementation(async () => [1, 3]);
		await consulta.pedidosDisponiveis({ tipo: 'recebimentos', vencimento_de: '2026-12-01' }, { userId: 2 });
		sql = falso.consultar.mock.calls.map(([s]) => s).find((s) => /SELECT DISTINCT/.test(s));
		expect(sql).toMatch(/CR\.CHAVE_MVTO IS NULL OR CR\.CHAVE_MVTO = 0/);
		expect(sql).toMatch(/CR\.VENCIMENTO >= :vencimentoDe/);
		expect(sql).toMatch(/O\.FILIAL IN \(0,1,3\)/);
	});

	test('seleção limitada a 5.000 linhas', async () => {
		falso.quando(/SELECT DISTINCT/, Array.from({ length: consulta.LIMITE_SELECAO + 1 }, (_, i) => ({ codigo: i + 1, total_geral: 1 })));
		const r = await consulta.pedidosDisponiveis({ tipo: 'os' });
		expect(r.data).toHaveLength(consulta.LIMITE_SELECAO);
		expect(r.limitado).toBe(true);
	});

	test('banco sem a tabela de ordens', async () => {
		falso.limpar();
		falso.quando(/information_schema\.COLUMNS/, []);
		await expect(consulta.listar({})).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});
});

/* ---------- Gravação ---------- */

const TRANSACOES = {
	convencional: [
		{ codigo: 5, nome: '005 / VENDA', series: [{ codigo: 3, nome: 'NF', tipo: '' }, { codigo: 4, nome: 'NS', tipo: 'servico' }], fatura_servico_recebimento: 'S', fatura_produto_recebimento: 'N' },
	],
};
const PEDIDOS = [
	{ codigo: 10, total_sem_desconto: 100, desconto: 5, desconto_editavel: true, devolucao: false },
	{ codigo: 11, total_sem_desconto: 50, desconto: 2, desconto_editavel: false, devolucao: false },
	{ codigo: 12, total_sem_desconto: 30, desconto: 0, desconto_editavel: false, devolucao: true },
];

function prepararGravacao({ antes = null, disponiveis = PEDIDOS, multi = false } = {}) {
	jest.spyOn(consulta, 'empresas').mockResolvedValue([{ codigo: 1, nome: '01 / MATRIZ' }]);
	jest.spyOn(consulta, 'multiFaturamento').mockResolvedValue(multi);
	jest.spyOn(consulta, 'transacoesDaEmpresa').mockResolvedValue(TRANSACOES);
	jest.spyOn(consulta, 'pedidosDisponiveis').mockResolvedValue({ data: disponiveis });
	jest.spyOn(consulta, 'lerOuFalhar').mockImplementation(async (codigo) => (antes && codigo === antes.codigo_real && !falso.gravados(/INSERT INTO pri\.ordens_fatur|UPDATE pri\.ordens_fatur/).length
		? antes : { ...(antes || {}), codigo: codigo, codigo_real: codigo, situacao: 'A', pedidos: [], faturamentos: [] }));
	falso.quando(/FROM pri\.plano_financeiro WHERE CODIGO = :c AND TIPO = 'O'/, (repl) => (repl.c === 120 ? [{ CODIGO: 120 }] : []));
	falso.quando(/FROM pri\.ordens_fatur WHERE CODIGO = :codigo FOR UPDATE/, (repl) => (antes && repl.codigo === antes.codigo_real ? [{ CODIGO: repl.codigo }] : []));
	falso.quando(/FROM pub\.lista_servicos WHERE CODIGO = :c/, (repl) => (repl.c === 105 ? [{ csm: '0107' }] : []));
	falso.quando(/importacao_planilha_servicos_itens/, (repl) => (repl.p === 10 ? [{ csm: 'P10' }] : []));
}

const corpo = (extra = {}) => ({
	empresa: 1, transacao: 5, serie: 3, plano: 120, tipo: 'pedidos', venc_contrato: '01/2027',
	pedidos: [{ codigo: 10, desconto: 7 }, { codigo: 11, desconto: 40 }], ...extra,
});

describe('gravação', () => {
	test('inclui a ordem, liga os pedidos (desconto só no pedido com separação I) e as parcelas do mês', async () => {
		prepararGravacao();
		const r = await gravacao.salvar(null, corpo());
		const insert = falso.gravados(/INSERT INTO pri\.ordens_fatur/)[0];
		expect(insert.repl).toMatchObject({ FILIAL: 1, TRANSACAO: 5, SERIE: 3, PLANO_CONTAS: 120, VENC_CONTR: '01/2027', SITUACAO: 'A', DATA_CADASTRO: '2026-12-09', ITEM_SERVICO: 0, TIPO_UTILIZACAO: 'OU' });
		expect(insert.repl).not.toHaveProperty('MULTI_FATURAMENTO');
		const pedidos = falso.gravados(/UPDATE pri\.cad_orca SET ORDEM_FATUR = :codigo, DESC_ORDEM/);
		expect(pedidos.map((g) => [g.repl.pedido, g.repl.desconto, g.repl.csm])).toEqual([[10, 7, 'P10'], [11, 2, null]]);
		expect(pedidos[0].sql).toMatch(/CODIGO_SERVICO_MUNICIPIO = :csm/);
		expect(pedidos[1].sql).not.toMatch(/CODIGO_SERVICO_MUNICIPIO/);
		const parcelas = falso.gravados(/UPDATE pri\.par_orca SET ORDEM_FATUR = :codigo/);
		expect(parcelas[0].repl).toMatchObject({ inicio: '2027-01-01', fim: '2027-01-31' });
		expect(r.avisos[0]).toMatch(/valor dos produtos/);
		expect(consulta.pedidosDisponiveis).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'pedidos', empresa: 'todas', codigos: [10, 11] }), null, 'T');
	});

	test('recusa transação, série e plano fora da empresa, pedido indisponível, devolução sem agrupar e desconto alto', async () => {
		prepararGravacao();
		await expect(gravacao.salvar(null, corpo({ transacao: 9 }))).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringMatching(/transação 9 não é de saída/) });
		await expect(gravacao.salvar(null, corpo({ serie: 99 }))).rejects.toMatchObject({ message: expect.stringMatching(/não é uma das séries/) });
		await expect(gravacao.salvar(null, corpo({ plano: 7 }))).rejects.toMatchObject({ message: expect.stringMatching(/plano de contas não existe/) });
		await expect(gravacao.salvar(null, corpo({ pedidos: [{ codigo: 99 }] }))).rejects.toMatchObject({ message: expect.stringMatching(/Não estão mais disponíveis.*99/) });
		await expect(gravacao.salvar(null, corpo({ pedidos: [{ codigo: 12 }] }))).rejects.toMatchObject({ message: expect.stringMatching(/devolução/) });
		await expect(gravacao.salvar(null, corpo({ pedidos: [{ codigo: 10, desconto: 100.01 }] }))).rejects.toMatchObject({ message: expect.stringMatching(/passa do total/) });
		await expect(gravacao.salvar(null, corpo({ empresa: 2 }))).rejects.toMatchObject({ message: expect.stringMatching(/empresa 2 não está ativa/) });
		expect(falso.gravados(/INSERT|UPDATE|DELETE/)).toHaveLength(0);
		await expect(gravacao.salvar(null, corpo({ pedidos: [{ codigo: 12 }], agrupar: 'S' }))).resolves.toBeTruthy();
	});

	test('série de serviço pede o item e grava o código no município', async () => {
		prepararGravacao();
		await expect(gravacao.salvar(null, corpo({ serie: 4 }))).rejects.toMatchObject({ message: expect.stringMatching(/item da lista de serviços/) });
		await gravacao.salvar(null, corpo({ serie: 4, item_servico: 105, utilizar_nbs: 'S' }));
		expect(falso.gravados(/INSERT INTO pri\.ordens_fatur/)[0].repl).toMatchObject({ ITEM_SERVICO: 105, CODIGO_SERVICO_MUNICIPIO: '0107', UTILIZAR_NBS_INFORMADO: 'S' });
	});

	test('alteração: só em aberto; pedidos tirados soltam as parcelas desta ordem; lote e vencimento ficam', async () => {
		const antes = {
			codigo: 50, codigo_real: 50, situacao: 'A', situacao_nome: 'Em aberto', recebimentos: false, lote: 7, venc_contrato: '12/2026',
			pedidos: PEDIDOS.slice(0, 2), faturamentos: [],
		};
		prepararGravacao({ antes });
		await gravacao.salvar('50', corpo({ pedidos: [{ codigo: 10, desconto: 3 }], venc_contrato: '05/2030', lote: 99 }));
		expect(falso.gravados(/UPDATE pri\.ordens_fatur SET/)[0].repl).toMatchObject({ VENC_CONTR: '12/2026', LOTE_PED: 7, codigoOrdem: 50 });
		expect(falso.gravados(/SET ORDEM_FATUR = 0, DESC_ORDEM = 0 WHERE CODIGO IN \(:tirar\)/)[0].repl.tirar).toEqual([11]);
		expect(falso.gravados(/UPDATE pri\.par_orca SET ORDEM_FATUR = 0 WHERE ORCAMENTO IN \(:tirar\) AND ORDEM_FATUR = :codigo AND FATURADO = 'N'/)).toHaveLength(1);
		// Nos pedidos que continuam as parcelas não são religadas
		expect(falso.gravados(/UPDATE pri\.par_orca SET ORDEM_FATUR = :codigo/)).toHaveLength(0);
		expect(consulta.pedidosDisponiveis).not.toHaveBeenCalled();

		falso.limpar();
		estruturaCompleta();
		prepararGravacao({ antes: { ...antes, situacao: 'F', situacao_nome: 'Faturada' } });
		await expect(gravacao.salvar('50', corpo())).rejects.toMatchObject({ tipo: 'situacao' });
		await expect(gravacao.salvar('51', corpo())).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});

	test('alteração da ordem de recebimentos: parcelas tiradas e novas', async () => {
		const antes = {
			codigo: 60, codigo_real: 60, situacao: 'A', situacao_nome: 'Em aberto', recebimentos: true, lote: 0, venc_contrato: '12/2026',
			pedidos: [{ parcela: 1 }, { parcela: 2 }], faturamentos: [],
		};
		prepararGravacao({ antes });
		await gravacao.salvar('60', corpo({ tipo: 'pedidos', parcelas: [2], pedidos: [] }));
		expect(falso.gravados(/par_orca SET ORDEM_FATUR = 0 WHERE CODIGO IN \(:tirar\)/)[0].repl.tirar).toEqual([1]);
		expect(falso.gravados(/par_orca SET ORDEM_FATUR = :codigo WHERE CODIGO IN \(:novas\)/)[0].repl.novas).toEqual([2]);
		expect(falso.gravados(/UPDATE pri\.ordens_fatur SET/)[0].repl.ORDEM_FATURAMENTO_RECEBIMENTO).toBe('S');
	});

	test('multifaturamento grava as transações de garantia, cortesia e assinatura', async () => {
		prepararGravacao({ multi: true });
		consulta.transacoesDaEmpresa.mockResolvedValue({ ...TRANSACOES, garantia: [{ codigo: 8, nome: '008 / GAR', series: [{ codigo: 6 }] }], cortesia: [], assinatura: [] });
		await expect(gravacao.salvar(null, corpo({ cortesia: { transacao: 9 } }))).rejects.toMatchObject({ message: expect.stringMatching(/transação 9 de cortesia/) });
		await gravacao.salvar(null, corpo({ garantia: { transacao: 8, serie: 6, plano: 120 } }));
		expect(falso.gravados(/INSERT INTO pri\.ordens_fatur/)[0].repl).toMatchObject({ MULTI_FATURAMENTO: 'S', TRANSGAR: 8, SERIEGAR: 6, PLANCONTASGAR: 120, TRANSCOR: null });
	});

	test('exclusão só sem faturamentos, soltando pedidos e parcelas', async () => {
		falso.quando(/FROM pri\.ordens_fatur WHERE CODIGO = :codigo FOR UPDATE/, [{ CODIGO: 70 }]);
		jest.spyOn(consulta, 'lerOuFalhar').mockResolvedValue({ codigo: 70, faturamentos: [{ nota: 'NF-000000001' }] });
		await expect(gravacao.excluir('70')).rejects.toMatchObject({ tipo: 'em_uso', message: expect.stringMatching(/Estorne a ordem no SAX desktop/) });
		expect(falso.gravados(/UPDATE|DELETE/)).toHaveLength(0);

		consulta.lerOuFalhar.mockResolvedValue({ codigo: 70, faturamentos: [] });
		await gravacao.excluir('70');
		expect(falso.gravados(/UPDATE pri\.cad_orca SET ORDEM_FATUR = 0, DESC_ORDEM = 0, FATUR_ORDEM = 0 WHERE ORDEM_FATUR = :codigo/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE pri\.cad_orca[^]*SITUACAO/)).toHaveLength(0);
		expect(falso.gravados(/UPDATE pri\.par_orca SET ORDEM_FATUR = 0 WHERE ORDEM_FATUR = :codigo/)).toHaveLength(1);
		expect(falso.gravados(/DELETE FROM pri\.ordens_fatur/)).toHaveLength(1);
	});
});

/* ---------- Relatório ---------- */

describe('relatório', () => {
	test('opções: produtos, parcelas e vendedores só por pedido', () => {
		expect(relatorio.opcoesRelatorio({ por: 'produto', produtos: '1', parcelas: '1', quantidade: 'separada', custo: 'ultimo', valores: 'N' }))
			.toEqual({ por: 'produto', valores: false, quantidade: 'separada', custo: 'ultimo', rentabilidade: false, produtos: false, parcelas: false, vendedores: false });
		expect(relatorio.opcoesRelatorio({}).por).toBe('pedido');
	});

	test('por produto: quantidade separada, último custo e totais com rentabilidade', async () => {
		jest.spyOn(consulta, 'lerOuFalhar').mockResolvedValue({ codigo: 5, codigo_real: 5, empresa_nome: '01 / MATRIZ', situacao_nome: 'Em aberto' });
		falso.quando(/GROUP BY PO\.PRODUTO, PO\.ITEM_UNID/, [{ produto: 1, descricao: 'A', quantidade: 2, total: 100, custo: 60, peso: 1 }, { produto: 2, descricao: 'B', quantidade: 1, total: 0, custo: 5, peso: 0 }]);
		const r = await relatorio.gerar(5, { por: 'produto', quantidade: 'separada', custo: 'ultimo' });
		const sql = falso.consultar.mock.calls.map(([s]) => s).find((s) => /ITEM_UNID/.test(s));
		expect(sql).toMatch(/SUM\(PO\.QTDE_SEPARADA\)/);
		expect(sql).toMatch(/PO\.ULT_CUSTO/);
		expect(r.linhas[0]).toMatchObject({ rentabilidade: 40, percentual: 40 });
		expect(r.linhas[1].percentual).toBe(0);
		expect(r.totais).toEqual({ peso: 1, total: 100, custo: 65, rentabilidade: 35, percentual: 35 });
	});
});

/* ---------- Controller ---------- */

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((c) => { res.corpo = c; return res; });
	return res;
}

describe('controller', () => {
	test('consultas exigem 330.01', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '330.01');
		const res = resposta();
		await controller.index({ query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('330.01');
		expect(res.corpo.message).toMatch(/330 - Ordens de faturamento/);
	});

	test('incluir exige 330.02, registra a auditoria e o log do desktop', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '330.02');
		let res = resposta();
		await controller.create({ body: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(403);

		helper.verificarPermissao.mockImplementation(async () => true);
		const ordem = { codigo: 77, codigo_real: 77, empresa_nome: '01 / MATRIZ', pedidos: [{ codigo: 10, desconto: 1 }], recebimentos: false };
		jest.spyOn(servico, 'salvar').mockResolvedValue({ antes: null, depois: ordem, avisos: ['x'] });
		res = resposta();
		await controller.create({ body: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo.avisos).toEqual(['x']);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'I', tabela: 'ordens_fatur', registroId: 77 }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', 'ORDEM DE FATURAMENTO - Cód.: 77');
	});

	test('erros de regra viram status HTTP (409 situação/em uso, 404, 422)', async () => {
		const casos = [['situacao', 409], ['em_uso', 409], ['nao_encontrado', 404], ['invalido', 422]];
		for (const [tipo, status] of casos) {
			jest.spyOn(servico, 'excluir').mockRejectedValueOnce(new regras.ErroOrdem(tipo, 'msg', { faturamentos: [] }));
			const res = resposta();
			await controller.delete({ params: { id: '1' }, userId: 1 }, res);
			expect(res.statusCode).toBe(status);
		}
	});

	test('relatório exige 330.09', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '330.09');
		const res = resposta();
		await controller.relatorio({ params: { id: '1' }, query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('330.09');
	});
});
