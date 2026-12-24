/*
 * Testes de Contábil > Lançamentos contábeis (services/contabil/lancamento.js e controllers/contabil/lancamento.js), sem
 * banco: busca rápida (valor, número, data, competência, texto nas contas), filtros da listagem (lote, conta, valor,
 * título a pagar/receber, situação, origem), alteração sem mudança (não grava), validação com a lista completa,
 * bloqueio do lançamento encerrado e da competência encerrada (409, também dentro da transação), gravação (lançamento
 * volta a ficar pendente de exportação, total do lote refeito), log no lançamento e no lote e as permissões 164.03/.06.
 * Rodar: npx jest test/contabil/lancamento
 */
const mockEstado = { executados: [], liberadas: null, permissoes: new Set(['164.01', '164.03', '164.06']) };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async (req, coluna) => (mockEstado.liberadas ? ` AND ${coluna} IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (nome) => `demo_${nome}` }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/lancamento');
const controller = require('../../controllers/contabil/lancamento');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();

function responder(regras) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const texto = espaco(sql);
		mockEstado.executados.push({ sql: texto, replacements: opcoes.replacements, transaction: opcoes.transaction });
		for (const [expressao, resposta] of regras) {
			if (expressao.test(texto)) return typeof resposta === 'function' ? resposta(texto, opcoes.replacements) : resposta;
		}
		return [];
	});
}
// Envio guardado antes de o lançamento exportado voltar para a fila (services/contabil/cordilheira/envios.js)
const ehEnvio = (e) => /^INSERT IGNORE INTO contabil_lote_exportacao_envio/.test(e.sql);
function esperarEnvioAntes(comando) {
	const sql = mockEstado.executados.map((e) => e.sql);
	const envio = sql.findIndex((s) => ehEnvio({ sql: s }));
	expect(envio).toBeGreaterThanOrEqual(0);
	expect(envio).toBeLessThan(sql.findIndex((s) => s.startsWith(comando)));
}
const gravacoes = () => mockEstado.executados.filter((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql) && !ehEnvio(e));

// Lançamento como o SELECT_BASE da consulta devolve
const linhaBanco = (dados = {}) => ({
	id: 501, lote: 50, filial: 1, empresa_nome: 'Empresa Demo', exercicio: 2026, mes: 11, lote_exercicio: 2026, lote_mes: 11,
	data_lancamento: '2026-11-30', lote_data_alteracao: '2026-11-30', conta_debito: 17, debito_contabil: '3.01.001', debito_nome: 'Salários',
	debito_no_plano: 'S', conta_credito: 9102, credito_contabil: '1.1.01.002', credito_nome: 'Banco conta movimento', credito_no_plano: 'S',
	valor: 100, complemento: 'Salários', historico_codigo: 0, historico_nome: null, tipo: 'D', titulo: 0, cod_baixa: 0, documento: '',
	situacao_mvto: 'A', situacao_lote: 'A', lote_exportacao: 7, servico: 0, modulo: 'M', lote_historico: 'Folha de pagamento',
	lote_com_encerrado: 'N', competencia_encerrada: null, ...dados,
});
const loteBanco = (dados = {}) => ({
	codigo: 50, filial: 1, empresa_nome: 'Empresa Demo', exercicio: 2026, mes: 11, competencia_codigo: 35, data_lancamento: '2026-11-30',
	situacao: 'A', historico: 'Folha de pagamento', modulo: 'M', titulo: 0, cod_baixa: 0, baixa_multipla: 'N', total_informado: 150,
	total: 150, competencia_encerrada: 'N', lancamentos_encerrados: 0, qtd_lancamentos: 2, conta_debito: 0, conta_credito: 0, qtd_exportados: 1, ...dados,
});
const PLANO = [
	{ codigo: 1, tipo: 'T', nome: 'Receitas' },
	{ codigo: 17, tipo: 'O', nome: 'Salários' },
	{ codigo: 22, tipo: 'O', nome: 'Aluguel' },
	{ codigo: 9102, tipo: 'O', nome: 'Banco conta movimento' },
];

/** Regras da consulta; `linha` é o lançamento gravado, atualizado pelo UPDATE (para a releitura depois de gravar). */
function regrasBase({ linha = linhaBanco(), lote = loteBanco(), transacao = { situacao_lote: 'A', situacao_mvto: 'A', filial: 1, exercicio: 2026, mes: 11, mvto_exercicio: 2026, mvto_mes: 11 }, encerrada = false, soma = { total: 160, qtd: 2, debito: 22, credito: 9102 } } = {}) {
	const atual = { ...linha };
	return [
		[/FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo\.ID_LOTE = m\.LIG_ID_LOTE LEFT JOIN empresas e .* WHERE m\.ID_MVTO = :codigo/, () => (linha ? [{ ...atual }] : [])],
		[/FROM contabil_lote lo LEFT JOIN empresas e ON e\.FILIAL = lo\.FILIAL WHERE lo\.ID_LOTE = :codigo/, () => [lote]],
		[/FROM contabil_lote_mvto m LEFT JOIN contabil_historico/, () => []],
		[/SELECT CODIGO codigo, TIPO tipo, TRIM\(NOME\) nome FROM plano_financeiro/, (t, r) => PLANO.filter((c) => r.codigos.includes(c.codigo))],
		[/FROM plano_(contabil|financeiro) WHERE CODIGO IN/, []],
		[/SELECT ID_HISTORICO codigo FROM contabil_historico WHERE ID_HISTORICO = :codigo/, (t, r) => (r.codigo === 9201 ? [{ codigo: 9201 }] : [])],
		[/FROM contabil_historico WHERE ID_HISTORICO IN/, (t, r) => r.codigos.filter((c) => c === 9201).map((c) => ({ codigo: c, descricao: 'Recebimento de aluguel' }))],
		[/FOR UPDATE$/, () => (transacao ? [transacao] : [])],
		[/SELECT 1 x FROM contabil_lote_mvto WHERE LIG_ID_LOTE = :lote AND STATUS = 'E'/, []],
		[/SELECT 1 x FROM contabil_competencia/, () => (encerrada ? [{ x: 1 }] : [])],
		[/SELECT COALESCE\(SUM\(VALOR\), 0\) total, COUNT\(\*\) qtd/, () => [soma]],
		[/TRIM\(DOCUMENTO\) documento FROM demo_financeiro\.ct_receb/, [{ documento: 'DOC-NOVO' }]],
		[/FROM demo_financeiro\.ct_receb r LEFT JOIN/, [{ codigo: 1198, documento: 'DOC-NOVO', parcela: 1, vencimento: '2026-11-20', valor: 3200, pessoa: 'Pousada Demo' }]],
		[/^UPDATE contabil_lote_mvto SET/, (t, r) => {
			Object.assign(atual, { conta_debito: r.debito, conta_credito: r.credito, valor: r.valor, complemento: r.complemento, historico_codigo: r.historico, documento: r.documento, lote_exportacao: 0 });
			return [];
		}],
	];
}

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}
const requisicao = (corpo, id = '501') => ({ params: { id }, body: corpo, query: {}, userId: 1, headers: {} });
const corpo = (dados = {}) => ({ conta_debito: 22, conta_credito: 9102, valor: '110,00', historico_codigo: 0, complemento: 'Salários', ...dados });

beforeEach(() => {
	jest.clearAllMocks();
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['164.01', '164.03', '164.06']);
});

describe('busca rápida e filtros', () => {
	test('valor, número, data, competência e texto nas contas', () => {
		expect(servico.condicaoTexto('1.234,56')).toEqual({ sql: 'm.VALOR = :busca_valor', repl: { busca_valor: 1234.56 } });
		expect(servico.condicaoTexto('R$ 89,9').repl).toEqual({ busca_valor: 89.9 });
		expect(servico.condicaoTexto('1198').sql).toContain('m.CHAVE_MVTO = :busca_num');
		expect(servico.condicaoTexto('1198').sql).toContain('m.LIG_ID_LOTE = :busca_num');
		expect(servico.condicaoTexto('30/11/2026').repl).toEqual({ busca_data: '2026-11-30' });
		expect(servico.condicaoTexto('11/2026').repl).toEqual({ busca_mes: 11, busca_ano: 2026 });
		const texto = servico.condicaoTexto('Banco');
		expect(texto.sql).toContain('plano_financeiro WHERE NOME LIKE :busca_texto');
		expect(texto.sql).toContain('m.DOCUMENTO LIKE :busca_texto');
		expect(servico.condicaoTexto('50%_x').repl).toEqual({ busca_texto: '%50\\%\\_x%' });
		expect(servico.condicaoTexto(' ')).toBeNull();
	});

	test('lote, conta, valor, título a pagar/receber, situação, origem e empresas liberadas', async () => {
		mockEstado.liberadas = [1, 2];
		const { condicao, repl } = await servico.condicaoListagem({}, {
			lote: '50', conta: '9102', valor_inicial: '100', valor_final: '1.000,00', titulo_pagar: '77', titulo_receber: 'x',
			situacao: 'E', origem: 'M',
		}, { permitido: () => true });
		expect(condicao).toContain('m.LIG_ID_LOTE = :lote');
		expect(condicao).toContain('(m.LIG_ID_DEBITO = :conta OR m.LIG_ID_CREDITO = :conta)');
		expect(condicao).toContain("(m.CHAVE_MVTO = :titulo_pagar AND m.TIPO_LANCAMENTO = 'P')");
		expect(condicao).not.toContain('titulo_receber');
		expect(condicao).toContain("(m.STATUS = 'E' OR lo.STATUS = 'E')");
		expect(condicao).toContain("IFNULL(lo.MODULO, 'M') NOT IN ('P', 'R', 'I')");
		expect(condicao).toContain('lo.FILIAL IN (1,2)');
		expect(repl).toMatchObject({ lote: 50, conta: 9102, valor_inicial: 100, valor_final: 1000, titulo_pagar: 77 });
	});

	test('filtro avançado inválido vira 422', async () => {
		await expect(servico.condicaoListagem({}, { avancado: '{"op":"E","itens":[{"campo":"nao_existe","operador":"igual","valor":1}]}' }, { permitido: () => true }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('alteração do lançamento', () => {
	test('sem mudança não grava nem registra', async () => {
		responder(regrasBase());
		const res = resposta();
		await controller.update(requisicao(corpo({ conta_debito: 17, valor: '100' })), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.sem_mudanca).toBe(true);
		expect(gravacoes()).toEqual([]);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('validação com a lista completa (422)', async () => {
		responder(regrasBase());
		const res = resposta();
		await controller.update(requisicao(corpo({ conta_debito: 9102, valor: '0', historico_codigo: 5 })), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual([
			'O valor precisa ser maior que zero.',
			'A conta a débito e a conta a crédito precisam ser diferentes.',
			'O histórico padrão 5 não existe.',
		]);
		const res2 = resposta();
		await controller.update(requisicao(corpo({ conta_debito: 1, conta_credito: 555 })), res2);
		expect(res2.corpo.erros).toEqual([
			'A conta a débito 1 (Receitas) é totalizadora: escolha uma conta analítica.',
			'A conta a crédito 555 não existe no plano financeiro.',
		]);
		expect(gravacoes()).toEqual([]);
	});

	test('lançamento encerrado, lote encerrado e competência encerrada (409)', async () => {
		for (const [dados, mensagem] of [
			[{ situacao_mvto: 'E' }, 'O lançamento 501 está encerrado e não pode ser alterado.'],
			[{ lote_com_encerrado: 'S' }, 'O lote 50 está encerrado: o lançamento 501 não pode ser alterado.'],
			[{ competencia_encerrada: '10/2026' }, 'A competência 10/2026 da empresa 1 está encerrada'],
		]) {
			responder(regrasBase({ linha: linhaBanco(dados) }));
			const res = resposta();
			await controller.update(requisicao(corpo()), res);
			expect(res.statusCode).toBe(409);
			expect(res.corpo.message).toContain(mensagem);
		}
		expect(gravacoes()).toEqual([]);
	});

	test('encerrado durante a edição: confere de novo na transação, com o lote travado', async () => {
		responder(regrasBase({ encerrada: true }));
		const res = resposta();
		await controller.update(requisicao(corpo()), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toBe('O lançamento 501 foi encerrado enquanto você editava e não pode ser alterado.');
		expect(gravacoes()).toEqual([]);
	});

	test('grava o lançamento pendente de exportação, refaz o total do lote e registra no lançamento e no lote', async () => {
		responder(regrasBase());
		const res = resposta();
		await controller.update(requisicao(corpo({ complemento: '  Salários de novembro ' })), res);
		expect(res.statusCode).toBe(200);
		const [mvto, lote] = gravacoes();
		expect(mvto.sql).toContain('LOTE_EXPORTACAO = 0 WHERE ID_MVTO = :codigo');
		expect(mvto.replacements).toMatchObject({ debito: 22, credito: 9102, valor: 110, complemento: 'Salários de novembro', historico: 0, codigo: 501 });
		expect(mvto.transaction).toEqual({ id: 'tx' });
		expect(lote.sql).toMatch(/^UPDATE contabil_lote SET TOTAL_LOTE = :total, DATA_ALTERACAO = :hoje WHERE ID_LOTE = :lote$/);
		expect(lote.replacements).toMatchObject({ total: 160, lote: 50 });
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		// Valores em reais com o espaço normal no lugar do espaço fixo do toLocaleString
		const [doLancamento, doLote] = auditoria.registrar.mock.calls.map((c) => JSON.parse(JSON.stringify(c[1]).replace(/\u00a0/g, ' ')));
		expect(doLancamento).toMatchObject({ tabela: 'contabil_lote_mvto', registroId: 501, acao: 'A' });
		expect(doLancamento.antes).toMatchObject({ conta_debito: '3.01.001 - Salários', valor: 'R$ 100,00', exportacao: 'Exportado (lote de exportação 7)' });
		expect(doLancamento.depois).toMatchObject({ valor: 'R$ 110,00', complemento: 'Salários de novembro', exportacao: 'Pendente' });
		expect(doLote).toMatchObject({ tabela: 'contabil_lote', registroId: 50, acao: 'A' });
		expect(doLote.antes.lancamentos[0]).toBe('Lançamento 501: D 3.01.001 / C 1.1.01.002: R$ 100,00 - Salários');
		expect(doLote.descricao).toContain('lançamento 501 alterado em Lançamentos contábeis');
		esperarEnvioAntes('UPDATE contabil_lote_mvto');
	});

	test('lote com um só lançamento: as contas do lote acompanham', async () => {
		responder(regrasBase({ soma: { total: 110, qtd: 1, debito: 22, credito: 9102 } }));
		await controller.update(requisicao(corpo()), resposta());
		const lote = gravacoes()[1];
		expect(lote.sql).toContain('CONTA_DEBITO = :debito, CONTA_CREDITO = :credito');
		expect(lote.replacements).toMatchObject({ total: 110, debito: 22, credito: 9102 });
	});

	test('lançamento da integração: mantém o título e relê o documento', async () => {
		responder(regrasBase({ linha: linhaBanco({ modulo: 'R', tipo: 'R', titulo: 1198, cod_baixa: 5022, documento: 'DOC-ANTIGO' }) }));
		const res = resposta();
		await controller.update(requisicao(corpo()), res);
		expect(res.statusCode).toBe(200);
		expect(gravacoes()[0].replacements.documento).toBe('DOC-NOVO');
		expect(gravacoes()[0].sql).not.toContain('CHAVE_MVTO');
		expect(auditoria.registrar.mock.calls[0][1].descricao).toContain('alteração manual em lançamento gerado pela integração (Receber, título 1198, baixa 5022)');
	});

	test('permissões: 164.03 e, nos lançamentos da integração, 164.06 (403 com o caminho)', async () => {
		responder(regrasBase());
		mockEstado.permissoes = new Set(['164.01']);
		let res = resposta();
		await controller.update(requisicao(corpo()), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '164.03' });
		expect(res.corpo.message).toContain('alterar lançamentos contábeis');

		responder(regrasBase({ linha: linhaBanco({ modulo: 'P', tipo: 'P', titulo: 77 }) }));
		mockEstado.permissoes = new Set(['164.01', '164.03']);
		res = resposta();
		await controller.update(requisicao(corpo()), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '164.06' });
		expect(gravacoes()).toEqual([]);
	});

	test('lançamento de empresa não liberada: 404', async () => {
		responder(regrasBase({ linha: null }));
		const res = resposta();
		await controller.update(requisicao(corpo()), res);
		expect(res.statusCode).toBe(404);
	});
});
