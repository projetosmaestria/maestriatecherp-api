/*
 * Testes dos Parâmetros gerais da Imobiliária (services/imobiliaria/parametros_imobiliaria.js e o controller), sem banco:
 *   - leitura: empresa liberada (404 se não), empresa sem parâmetros (vazia), nomes de serviços, contas e históricos,
 *     itens repetidos marcados;
 *   - validação (422): códigos inválidos ou inexistentes, listas com itens repetidos e itens incompletos;
 *   - gravação: inclusão da empresa nova e alteração, listas regravadas na mesma transação;
 *   - auditoria (antes/depois com as listas) e log do desktop com o texto do desktop; 403 sem 460.01; opções com a
 *     empresa do login quando "Exigir a empresa nos cadastros" está ligado.
 * Rodar: npx jest test/imobiliaria/parametros_imobiliaria
 */
const mockEstado = { regras: [], executados: [], transacoes: 0 };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(async (fn) => { mockEstado.transacoes++; return fn({ id: 'tx' }); }),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', config: () => '0' }));

const mockPermissoes = new Set(['460.01']);
const mockFiliais = { lista: null };
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockFiliais.lista),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async () => true),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 2 })) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/imobiliaria/parametros_imobiliaria');
const controller = require('../../controllers/imobiliaria/parametros_imobiliaria');

const quando = (padrao, resposta) => mockEstado.regras.unshift([padrao, resposta]);
const espaco = (s) => s.replace(/\s+/g, ' ').trim();
beforeEach(() => {
	mockEstado.regras = [];
	mockEstado.executados = [];
	mockEstado.transacoes = 0;
	mockPermissoes.clear();
	mockPermissoes.add('460.01');
	mockFiliais.lista = null;
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const repl = opcoes.replacements || {};
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) {
			mockEstado.executados.push({ sql: espaco(sql), repl, transacao: !!opcoes.transaction });
			return [1, 1];
		}
		const regra = mockEstado.regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		return typeof regra[1] === 'function' ? regra[1](repl, sql) : regra[1];
	});
});

function resposta() {
	const r = { statusCode: 200, corpo: null };
	r.status = jest.fn((s) => { r.statusCode = s; return r; });
	r.json = jest.fn((c) => { r.corpo = c; return r; });
	return r;
}
const req = (extra = {}) => ({ userId: 5, query: {}, params: {}, body: {}, ...extra });

// Cadastros fictícios: serviços 1-8, contas 10-30, históricos 3 e 4
const SERVICOS = { 1: 'Aluguel', 2: 'Taxa de administração', 3: 'Faturamento de loja', 4: 'IRRF sobre aluguel', 8: 'Res sperata' };
const CONTAS = { 10: ['Caixa geral', '1.1.01.001', '51'], 20: ['Aluguéis a receber', '1.1.03.002', '0'], 30: ['Receita de aluguel', '3.1.01.001', '220'] };
const HISTORICOS = { 3: ['Recebimento de aluguel', '191'], 4: ['Provisão do aluguel', ''] };
function cadastros() {
	quando(/FROM empresas WHERE FILIAL = :codigo/, (r) => (r.codigo <= 3 ? [{ filial: r.codigo, nome_fantasia: `Exemplo ${r.codigo}`, razao_social: 'Exemplo Ltda' }] : []));
	quando(/cad_serv WHERE CODIGO IN/, (r, sql) => sql.match(/IN \(([\d,]+)\)/)[1].split(',').filter((c) => SERVICOS[c])
		.map((c) => ({ codigo: Number(c), nome: SERVICOS[c], ativo: 'S' })));
	quando(/FROM plano_contabil WHERE CODIGO IN/, (r, sql) => sql.match(/IN \(([\d,]+)\)/)[1].split(',').filter((c) => CONTAS[c])
		.map((c) => ({ codigo: Number(c), nome: CONTAS[c][0], cod_contabil: CONTAS[c][1], cod_relacional: CONTAS[c][2], ana_sin: 'A', ativa: 'S' })));
	quando(/FROM contabil_historico WHERE ID_HISTORICO IN/, (r, sql) => sql.match(/IN \(([\d,]+)\)/)[1].split(',').filter((c) => HISTORICOS[c])
		.map((c) => ({ codigo: Number(c), nome: HISTORICOS[c][0], cod_relacional: HISTORICOS[c][1] })));
}
const linhaGravada = (x = {}) => ({
	id: 7, IMOBILIARIA_COD_LOCACAO: 1, IMOBILIARIA_COD_TAXAADM: 2, IMOBILIARIA_COD_REPASSE: 0, IMOBILIARIA_REPASSE_BRUTO: 0, IMOBILIARIA_COD_IRRF: 4,
	IMOBILIARIA_COD_IR_PROPRIETARIO: 0, IMOBILIARIA_COD_FATURLOJA: 3, IMOBILIARIA_RES_SPERATA: 8, ID_RECEB_ALUGUEL_LOJA_PROP_DEBITO: 10,
	ID_RECEB_ALUGUEL_LOJA_PROP_CREDITO: 30, ID_RECEB_ALUGUEL_LOJA_ADM_DEBITO: 0, REPASSE_COM_JUROS: 'S', REPASSE_COM_MULTA: 'N', REPASSE_SEM_TAXA: 'N',
	CONSIDERAR_TIPRECE_PARCELAS: 'N', lote_exportacao: 12, data_export_definitivo: '2026-01-31', ...x,
});
const corpoValido = (x = {}) => ({
	servicos: { locacao: 1, taxa: 2, faturamento_loja: 3, ir_locatario: 4, res_sperata: 8 },
	contas: { aluguel_propria_debito: 10, aluguel_propria_credito: 30, taxa_debito: 20, taxa_credito: 30 },
	opcoes: { repasse_com_juros: 'S', repasse_com_multa: 'S', repasse_sem_taxa: 'N', considerar_tiprece_parcelas: 'N' },
	historicos: [{ servico: 1, historico: 3, operacao: 'B' }, { servico: 1, historico: 4, operacao: 'P' }],
	extras: [{ servico: 8, debito: 10, credito: 30 }],
	...x,
});

describe('leitura', () => {
	test('empresa não liberada ou inexistente: 404', async () => {
		cadastros();
		mockFiliais.lista = [2];
		let res = resposta();
		await controller.ler(req({ params: { filial: '1' } }), res);
		expect(res.statusCode).toBe(404);
		mockFiliais.lista = null;
		res = resposta();
		await controller.ler(req({ params: { filial: '9' } }), res);
		expect(res.statusCode).toBe(404);
	});

	test('empresa sem parâmetros: tudo vazio, existe = false', async () => {
		cadastros();
		const r = await servico.ler(3, {});
		expect(r).toMatchObject({ existe: false, empresa: { filial: 3, nome: 'Exemplo 3' }, historicos: [], extras: [] });
		expect(Object.values(r.servicos).every((v) => v === null)).toBe(true);
		expect(r.opcoes.repasse_com_juros).toBe('N');
	});

	test('com parâmetros: nomes, códigos contábil e relacional, listas e repetidos marcados', async () => {
		cadastros();
		quando(/FROM contabil_param_imobiliaria WHERE LIG_ID_FILIAL/, [linhaGravada()]);
		quando(/FROM contabil_param_imobiliaria_historico/, [{ servico: 1, historico: 3, operacao: 'B' }, { servico: 1, historico: 3, operacao: 'B' }]);
		quando(/FROM contabil_param_imobiliaria_extras/, [{ servico: 8, debito: 10, credito: 30 }, { servico: 8, debito: 10, credito: 99 }]);
		const r = await servico.ler(1, {});
		expect(r.existe).toBe(true);
		expect(r.servicos.locacao).toEqual({ codigo: 1, nome: 'Aluguel', ativo: 'S' });
		expect(r.servicos.repasse).toBeNull();
		expect(r.contas.aluguel_propria_debito).toMatchObject({ codigo: 10, cod_contabil: '1.1.01.001', cod_relacional: '51' });
		expect(r.opcoes).toMatchObject({ repasse_com_juros: 'S', repasse_com_multa: 'N' });
		expect(r.exportacao).toEqual({ lote: 12, data_definitivo: '2026-01-31' });
		expect(r.historicos.map((h) => [h.historico_nome, h.operacao_texto, h.repetido])).toEqual([['Recebimento de aluguel', 'Baixa', false], ['Recebimento de aluguel', 'Baixa', true]]);
		expect(r.extras[1].conta_credito).toMatchObject({ codigo: 99, inexistente: true });
	});
});

describe('validação (422)', () => {
	test('códigos inexistentes de serviço, conta e histórico', async () => {
		cadastros();
		await expect(servico.validar(corpoValido({ servicos: { locacao: 77 }, contas: { taxa_debito: 55 }, historicos: [{ servico: 1, historico: 9, operacao: 'B' }],
			extras: [{ servico: 66, debito: 10, credito: 44 }] }))).rejects.toMatchObject({
			tipo: 'invalido',
			detalhes: { erros: expect.arrayContaining([
				'Serviço de locação: o serviço 77 não existe.',
				'Taxa de administração: Debitar: a conta contábil 55 não existe.',
				'Histórico 1: o histórico contábil 9 não existe.',
				'Extra 1: o serviço 66 não existe.',
				'Extra 1: a conta de crédito 44 não existe.',
			]) },
		});
	});

	test('repetidos nas listas (serviço + histórico + operação; serviço + contas) e itens incompletos', async () => {
		cadastros();
		const erro = await servico.validar(corpoValido({
			historicos: [{ servico: 1, historico: 3, operacao: 'B' }, { servico: 1, historico: 3, operacao: 'b' }, { servico: 1, historico: 3, operacao: 'P' }, { servico: 1, operacao: 'X' }],
			extras: [{ servico: 8, debito: 10, credito: 30 }, { servico: 8, debito: 10, credito: 30 }, { servico: 8, debito: 30, credito: 10 }, { servico: 8 }],
		})).catch((e) => e);
		expect(erro.detalhes.erros).toEqual(expect.arrayContaining([
			'Histórico 2: o serviço 1 com o histórico 3 na baixa já está na lista.',
			'Histórico 4: informe o histórico contábil.',
			'Histórico 4: informe a operação (baixa ou provisão).',
			'Extra 2: o serviço 8 com essas contas já está na lista.',
			'Extra 4: informe a conta de débito.',
			'Extra 4: informe a conta de crédito.',
		]));
		// Mesma combinação com outra operação (provisão) ou contas trocadas não é repetida
		expect(erro.detalhes.erros.join(' ')).not.toMatch(/Histórico 3|Extra 3/);
	});

	test('código negativo ou texto: inválido', async () => {
		cadastros();
		const erro = await servico.validar({ servicos: { taxa: -1 }, contas: { taxa_credito: 'abc' } }).catch((e) => e);
		expect(erro.detalhes.erros).toEqual(['Serviço da taxa de administração: código inválido.', 'Taxa de administração: Creditar: código inválido.']);
	});
});

describe('gravação', () => {
	test('empresa nova: inclui o registro e as listas na transação, auditoria de inclusão e log 1 do desktop', async () => {
		cadastros();
		let gravada = null;
		quando(/FROM contabil_param_imobiliaria WHERE LIG_ID_FILIAL/, () => (gravada ? [gravada] : []));
		principal.transaction.mockImplementationOnce(async (fn) => { mockEstado.transacoes++; const r = await fn({ id: 'tx' }); gravada = linhaGravada(); return r; });
		const res = resposta();
		await controller.gravar(req({ params: { filial: '3' }, body: corpoValido() }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toBe('Parâmetros da empresa incluídos.');
		expect(mockEstado.transacoes).toBe(1);
		const sqls = mockEstado.executados;
		expect(sqls.every((e) => e.transacao)).toBe(true);
		const insert = sqls.find((e) => /^INSERT INTO contabil_param_imobiliaria \(/.test(e.sql));
		expect(insert.repl).toMatchObject({ filial: 3, IMOBILIARIA_COD_LOCACAO: 1, ID_RECEB_ALUGUEL_LOJA_PROP_DEBITO: 10, REPASSE_COM_JUROS: 'S', IMOBILIARIA_COD_REPASSE: 0 });
		expect(sqls.filter((e) => /INSERT INTO contabil_param_imobiliaria_historico/.test(e.sql)).map((e) => [e.repl.servico, e.repl.historico, e.repl.operacao]))
			.toEqual([[1, 3, 'B'], [1, 4, 'P']]);
		expect(sqls.filter((e) => /INSERT INTO contabil_param_imobiliaria_extras/.test(e.sql))).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'contabil_param_imobiliaria', registroId: 3, acao: 'I', antes: null }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', 'PARAMETROS IMOBILIARIA - inclusão Filial: 3 Exemplo 3');
	});

	test('alteração: atualiza a linha existente (com FOR UPDATE), regrava as listas, auditoria com antes e depois e log 2', async () => {
		cadastros();
		quando(/FROM contabil_param_imobiliaria WHERE LIG_ID_FILIAL/, [linhaGravada()]);
		quando(/FROM contabil_param_imobiliaria_historico/, [{ servico: 1, historico: 3, operacao: 'B' }]);
		const res = resposta();
		await controller.gravar(req({ params: { filial: '1' }, body: corpoValido() }), res);
		expect(res.statusCode).toBe(200);
		const sqls = mockEstado.executados.map((e) => e.sql);
		expect(sqls.find((s) => s.startsWith('UPDATE contabil_param_imobiliaria SET'))).toContain('WHERE ID = :id');
		expect(sqls).toEqual(expect.arrayContaining([
			'DELETE FROM contabil_param_imobiliaria_historico WHERE LIG_ID_FILIAL = :filial',
			'DELETE FROM contabil_param_imobiliaria_extras WHERE LIG_ID_FILIAL = :filial',
		]));
		expect(principal.query.mock.calls.some(([sql]) => /FOR UPDATE/.test(sql))).toBe(true);
		const chamada = auditoria.registrar.mock.calls[0][1];
		expect(chamada).toMatchObject({ acao: 'A', registroId: 1 });
		expect(chamada.antes).toMatchObject({ servico_locacao: '1 - Aluguel', opcao_repasse_com_juros: 'Sim', historicos: '1 baixa: 3 - Recebimento de aluguel' });
		expect(chamada.rotulos.historicos).toBe('Históricos contábeis por serviço');
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '2', 'PARAMETROS IMOBILIARIA - alteração Filial: 1 Exemplo 1');
	});

	test('422 não grava nada', async () => {
		cadastros();
		const res = resposta();
		await controller.gravar(req({ params: { filial: '1' }, body: corpoValido({ servicos: { locacao: 77 } }) }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('Serviço de locação: o serviço 77 não existe.');
		expect(mockEstado.executados).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

describe('controller', () => {
	test('403 sem 460.01 com o caminho, nas três ações', async () => {
		mockPermissoes.clear();
		for (const [acao, r] of [['opcoes', req()], ['ler', req({ params: { filial: '1' } })], ['gravar', req({ params: { filial: '1' }, body: corpoValido() })]]) {
			const res = resposta();
			await controller[acao](r, res);
			expect([acao, res.statusCode]).toEqual([acao, 403]);
			expect(res.corpo.message).toContain('Parâmetros Gerais &gt; 460 - Parâmetros &gt; Marcar Acessar (460.01)');
		}
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('opções: com "Exigir a empresa" vem a do login (se liberada); catálogo com as explicações', async () => {
		quando(/FROM empresas WHERE COALESCE\(ATIVO/, [{ filial: 1, nome: 'Exemplo 1' }, { filial: 2, nome: 'Exemplo 2' }]);
		quando(/SELECT EXIGIR_EMPRESA e FROM parametros/, [{ e: 'S' }]);
		let res = resposta();
		await controller.opcoes(req(), res);
		expect(res.corpo).toMatchObject({ exigir_empresa: 'S', filial_inicial: 2 });
		expect(res.corpo.servicos).toHaveLength(8);
		expect(res.corpo.grupos_contas).toHaveLength(8);
		expect(res.corpo.opcoes.map((o) => o.chave)).toEqual(['considerar_tiprece_parcelas', 'repasse_com_juros', 'repasse_com_multa', 'repasse_sem_taxa']);
		expect(res.corpo.opcoes.every((o) => o.ajuda.length > 40)).toBe(true);
		quando(/SELECT EXIGIR_EMPRESA e FROM parametros/, [{ e: 'N' }]);
		res = resposta();
		await controller.opcoes(req(), res);
		expect(res.corpo).toMatchObject({ exigir_empresa: 'N', filial_inicial: 0 });
	});
});
