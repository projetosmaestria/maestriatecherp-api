/*
 * Testes da Consulta imposto de renda e do Informe de rendimentos (services/imobiliaria/imposto_renda*.js,
 * informe_rendimentos.js e o controller), sem banco:
 *   - geração (GerarMovimentoGeral do desktop corrigido): base Dimob (aluguel - desconto do recebimento quitado, F/FT pelo
 *     valor, saldo em aberto não soma, E/X/IR fora), recebimento pulado (outro locatário, já declarado em ano anterior)
 *     mantém a marca, taxa Dimob = taxa do informe, IR zero = empresa assume (locatário da empresa só naquele mês),
 *     informe pelos pagamentos (RA/RF/TA/IR, mês do informe), linha da empresa (Ingá: base = Dimob, sem taxa, pagamentos
 *     do proprietário original sem a marca), mês zerado não grava;
 *   - gravação numa transação (rollback quando um INSERT falha), trava de concorrência (GET_LOCK e no processo), escopo
 *     de um proprietário e de um par (limpeza pela locação), "todos" em duas passadas (ano + proprietário empresa);
 *   - simulação: nada é gravado e as marcas do ano contam como limpas;
 *   - ordens: única por empresa/ano (409), 422, 403 sem a permissão, 404 de empresa não liberada, troca de ano com
 *     movimento bloqueada, exclusão tudo ou nada numa transação, auditoria I/A/E e o log do desktop;
 *   - gerar: 403 sem a 458.04, 202 com a notificação; corrigir ligações só supervisor;
 *   - informe: agrupamento por proprietário/locatário/imóvel/locação, meses, totais, 404 de empresa não liberada, 403.
 * Rodar: npx jest test/imobiliaria/imposto_renda
 */
const mockEstado = { regras: [], executados: [], transacoes: [], proximoId: 900 };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(),
}));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn(async () => [[], 1]) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', config: () => '0' }));

const mockPermissoes = new Set(['458.01', '458.02', '458.03', '458.04', '462.01']);
const mockFiliais = { lista: null };
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockFiliais.lista),
	condicao: jest.fn(async (req, coluna) => {
		const lista = mockFiliais.lista;
		if (lista === null) return '';
		return lista.length ? ` AND ${coluna} IN (${lista.join(',')})` : ' AND 1 = 0';
	}),
	liberada: jest.fn(async (req, f) => mockFiliais.lista === null || mockFiliais.lista.includes(Number(f))),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 77), texto: (v, m) => String(v || '').slice(0, m) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const geracao = require('../../services/imobiliaria/imposto_renda_geracao');
const ir = require('../../services/imobiliaria/imposto_renda');
const informe = require('../../services/imobiliaria/informe_rendimentos');
const controller = require('../../controllers/imobiliaria/imposto_renda');

const { calcularMes, sqlGeral, condicaoMovimento, proprietarioDoDocumento, emAndamento } = geracao._interno;

/** Respostas do banco: a primeira regra (mais recente) cujo padrão casa com o SQL. */
const quando = (padrao, resposta) => mockEstado.regras.unshift([padrao, resposta]);
const sqlLimpo = (s) => s.replace(/\s+/g, ' ').trim();
beforeEach(() => {
	mockEstado.regras = [];
	mockEstado.executados = [];
	mockEstado.transacoes = [];
	mockEstado.proximoId = 900;
	mockPermissoes.clear();
	['458.01', '458.02', '458.03', '458.04', '462.01'].forEach((p) => mockPermissoes.add(p));
	mockFiliais.lista = null;
	emAndamento.clear();
	jest.clearAllMocks();
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const repl = opcoes.replacements || {};
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) {
			const regra = mockEstado.regras.find(([padrao]) => padrao.test(sql));
			if (regra && typeof regra[1] === 'function') await regra[1](repl, sql);
			mockEstado.executados.push({ sql: sqlLimpo(sql), repl, transacao: !!opcoes.transaction });
			return opcoes.type === 'INSERT' ? [mockEstado.proximoId++, 1] : [{ affectedRows: 1 }, { affectedRows: 1 }];
		}
		if (/IS_FREE_LOCK/.test(sql)) return [{ livre: 1 }];
		const regra = mockEstado.regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		return typeof regra[1] === 'function' ? regra[1](repl, sql) : regra[1];
	});
	principal.transaction.mockImplementation(async (cb) => {
		const tx = { situacao: 'aberta' };
		mockEstado.transacoes.push(tx);
		try {
			const r = await cb(tx);
			tx.situacao = 'commit';
			return r;
		} catch (erro) {
			tx.situacao = 'rollback';
			throw erro;
		}
	});
});

function resposta() {
	const r = { statusCode: 200, corpo: null };
	r.status = jest.fn((s) => { r.statusCode = s; return r; });
	r.json = jest.fn((c) => { r.corpo = c; return r; });
	r.headersSent = false;
	return r;
}
const req = (extra = {}) => ({ userId: 5, query: {}, params: {}, body: {}, ...extra });

/* ---------------------------------------------------------------------------------------------------------------
 * Um mês de um par (calcularMes), com o banco simulado por regras
 * ------------------------------------------------------------------------------------------------------------- */

function ctxMes(respostas, extra = {}) {
	const db = {
		consultar: jest.fn(async (sql, repl) => {
			for (const [padrao, r] of respostas) if (padrao.test(sql)) return typeof r === 'function' ? r(repl, sql) : r;
			return [];
		}),
	};
	return { db, ordem: { filial: 1, ano: 2025, exercicio_ir: 2026 }, empresa: { cnpj: '11.222.333/0001-81', proprietario: 1, cliente: 1850 },
		simular: false, marcadas: new Map(), limpeza: { repl: { ano: 2025, filial: 1 }, condicao: () => '' }, ...extra };
}
const parPadrao = { filial: 1, prop: 32, locacao: 10, imovel: 20, locatario: 300, daEmpresa: false, xProp: 32, nomeProp: 'PROPRIETÁRIO TESTE' };
const recebimento = (x) => ({ LIG_ID_PROPRIETARIO: 32, LIG_ID_LOCACAO: 10, LIG_ID_IMOVEL: 20, LIG_ID_ORDEM: 500, TIPO_LANCAMENTO: 'P', VALOR: 0, VALOR_ALUGUEL: 0,
	VALOR_DESCONTO: 0, SALDO_RECEBER: 0, LIG_CODIGO_CT_RECEB: 1, LIG_ID_MVTO_LOCA: 1, LIG_ID_LOCATARIO: 300, DECIMO: 'N', HISTORICO: Buffer.from('REF: 1/2025 PROP: TESTE', 'latin1'), ...x });
const pagamento = (x) => ({ LIG_ID_PROPRIETARIO: 32, LIG_ID_LOCACAO: 10, LIG_ID_IMOVEL: 20, LIG_ID_ORDEM_ADM: 70, TIPO_LANCAMENTO: 'RA', VALOR: 0, VALOR_ALUGUEL: 0,
	VALOR_DESCONTO: 0, LIG_CODIGO_CT_PAGAR: 9, HISTORICO: 'REPASSE', ...x });

describe('geração: um mês', () => {
	test('base Dimob: aluguel - desconto do recebimento quitado, faturamento pelo valor, saldo em aberto e IR fora; informe e taxa', async () => {
		const ctx = ctxMes([
			[/FROM `dp_principal`\.mvto_locacoes a\s+LEFT OUTER JOIN/, [
				recebimento({ LIG_ID_ORDEM: 500, TIPO_LANCAMENTO: 'P', VALOR_ALUGUEL: 1000, VALOR_DESCONTO: 100, LIG_CODIGO_CT_RECEB: 1 }),
				recebimento({ LIG_ID_ORDEM: 501, TIPO_LANCAMENTO: 'FT', VALOR: 250, VALOR_ALUGUEL: 999, LIG_CODIGO_CT_RECEB: 2 }),
				recebimento({ LIG_ID_ORDEM: 502, TIPO_LANCAMENTO: 'P', VALOR_ALUGUEL: 700, SALDO_RECEBER: 50, LIG_CODIGO_CT_RECEB: 3 }),
				recebimento({ LIG_ID_ORDEM: 503, TIPO_LANCAMENTO: 'IR', VALOR: 80, LIG_CODIGO_CT_RECEB: 4 }),
			]],
			[/SELECT pp\.ANO_DIMOB ano/, [{ ano: 0 }]],
			[/a\.TIPO_LANCAMENTO = 'TA' AND a\.DEFINITIVO = 'S'/, [{ VALOR: 55 }]],
			[/a\.TIPO_LANCAMENTO = 'IR'\s+AND p\.DATA_PGTO/, [{ LIG_ID_LOCACAO: 10, LIG_ID_IMOVEL: 20, VALOR: 80, LIG_ID_MVTO_DIMOB: 0 }]],
			[/FROM `dp_principal`\.mvto_contrato_adm a\s+JOIN/, [
				pagamento({ TIPO_LANCAMENTO: 'RA', VALOR: 850, VALOR_ALUGUEL: 1000, VALOR_DESCONTO: 100 }),
				pagamento({ TIPO_LANCAMENTO: 'RF', VALOR: 250, VALOR_ALUGUEL: 300 }),
				pagamento({ TIPO_LANCAMENTO: 'RE', VALOR: 999 }),
				pagamento({ TIPO_LANCAMENTO: 'TA', VALOR: 115 }),
				pagamento({ TIPO_LANCAMENTO: 'IR', VALOR: 40 }),
			]],
		]);
		const r = await calcularMes(ctx, parPadrao, 3);
		expect(r.linha).toMatchObject({
			competencia: 3, locatario: 300, proprietario: 32, empresa_assume: 'N', mes_informe: 3,
			valor_aluguel_dimob: 1150, base_calculo: 1150, valor_taxa: 115, valor_ir: 40, valor_ir_dimob: 40,
			// fora da linha da empresa, a taxa da Dimob é a do informe
			valor_taxa_dimob: 115,
		});
		// a observação é o histórico do último recebimento somado, lido em latin1
		expect(r.linha.observacao).toBe('REF: 1/2025 PROP: TESTE');
		expect(r.pulados.size).toBe(0);
	});

	test('recebimento de outro locatário ou já declarado em ano anterior é pulado (não soma e não é marcado)', async () => {
		const anos = { 1: [{ ano: 2024 }], 2: [], 3: [{ ano: 2025 }] };
		const ctx = ctxMes([
			[/FROM `dp_principal`\.mvto_locacoes a\s+LEFT OUTER JOIN/, [
				recebimento({ LIG_CODIGO_CT_RECEB: 1, VALOR_ALUGUEL: 100 }),
				recebimento({ LIG_CODIGO_CT_RECEB: 2, VALOR_ALUGUEL: 200 }),
				recebimento({ LIG_CODIGO_CT_RECEB: 3, VALOR_ALUGUEL: 300 }),
			]],
			[/SELECT pp\.ANO_DIMOB ano/, (repl) => anos[repl.c]],
		]);
		const r = await calcularMes(ctx, parPadrao, 1);
		expect(r.linha.valor_aluguel_dimob).toBe(300);
		expect([...r.pulados]).toEqual([0, 1]);
	});

	test('IR com valor zero: a empresa assume (linha em nome do cliente da empresa)', async () => {
		const ctx = ctxMes([
			[/FROM `dp_principal`\.mvto_locacoes a\s+LEFT OUTER JOIN/, [recebimento({ VALOR_ALUGUEL: 1000 })]],
			[/SELECT pp\.ANO_DIMOB ano/, [{ ano: 0 }]],
			[/a\.TIPO_LANCAMENTO = 'IR'\s+AND p\.DATA_PGTO/, [{ LIG_ID_LOCACAO: 10, LIG_ID_IMOVEL: 20, VALOR: 0, VALOR_ORIGINAL: 150, LIG_ID_MVTO_DIMOB: 0 }]],
		]);
		const r = await calcularMes(ctx, parPadrao, 2);
		expect(r.linha).toMatchObject({ empresa_assume: 'S', locatario: 1850, valor_aluguel_dimob: 1000 });
	});

	test('IR já ligado a outra linha (LIG_ID_MVTO_DIMOB) não conta como "empresa assume"', async () => {
		const ctx = ctxMes([
			[/FROM `dp_principal`\.mvto_locacoes a\s+LEFT OUTER JOIN/, [recebimento({ VALOR_ALUGUEL: 1000 })]],
			[/SELECT pp\.ANO_DIMOB ano/, [{ ano: 0 }]],
			[/a\.TIPO_LANCAMENTO = 'IR'\s+AND p\.DATA_PGTO/, [{ LIG_ID_LOCACAO: 10, LIG_ID_IMOVEL: 20, VALOR: 0, LIG_ID_MVTO_DIMOB: 444 }]],
		]);
		const r = await calcularMes(ctx, parPadrao, 2);
		expect(r.linha).toMatchObject({ empresa_assume: 'N', locatario: 300 });
	});

	test('mês sem recebimento e sem pagamento não gera linha; o mês seguinte volta ao locatário da locação', async () => {
		const ctx = ctxMes([]);
		expect((await calcularMes(ctx, parPadrao, 4)).linha).toBeNull();
		const ctx2 = ctxMes([[/FROM `dp_principal`\.mvto_contrato_adm a\s+JOIN/, [pagamento({ TIPO_LANCAMENTO: 'RA', VALOR: 500 })]]]);
		const r = await calcularMes(ctx2, parPadrao, 5);
		// sem recebimento: empresa assume volta a "N" (o desktop carregava o "S" do mês anterior)
		expect(r.linha).toMatchObject({ locatario: 300, empresa_assume: 'N', base_calculo: 500, observacao: 'REPASSE' });
	});

	test('linha da empresa (aluguel não repassado): informe = Dimob, sem taxa, nome do proprietário no histórico', async () => {
		const ctx = ctxMes([
			[/FROM `dp_principal`\.mvto_locacoes a\s+LEFT OUTER JOIN/, (repl, sql) => {
				expect(sql).toMatch(/a\.REPASSAR = 'N' AND p\.HISTORICO LIKE CONVERT\(:historico USING latin1\)/);
				expect(repl.historico).toBe('%PROPRIETÁRIO TESTE%');
				return [recebimento({ VALOR_ALUGUEL: 600 })];
			}],
			[/SELECT pp\.ANO_DIMOB ano/, [{ ano: 0 }]],
			[/a\.TIPO_LANCAMENTO = 'TA' AND a\.DEFINITIVO = 'S'/, () => { throw new Error('a linha da empresa não lê a taxa'); }],
			[/FROM `dp_principal`\.mvto_contrato_adm a\s+JOIN/, [pagamento({ TIPO_LANCAMENTO: 'RA', VALOR: 9999 }), pagamento({ TIPO_LANCAMENTO: 'TA', VALOR: 60 })]],
		]);
		const r = await calcularMes(ctx, { ...parPadrao, daEmpresa: true, xProp: 1 }, 6);
		expect(r.linha).toMatchObject({ proprietario: 1, valor_aluguel_dimob: 600, base_calculo: 600, valor_taxa: 0, valor_taxa_dimob: 0 });
	});
});

describe('geração: escopo e SQL', () => {
	test('pares do ano: aluguel faturado e repasse pago; a linha da empresa só com o proprietário empresa', () => {
		const ordem = { filial: 1, ano: 2025 };
		const empresa = { proprietario: 1, cnpj: 'X' };
		const todos = sqlGeral(ordem, { proprietario: 0, locatario: 0, locacao: 0, imovel: 0 }, empresa, false);
		expect(todos.sql.match(/UNION DISTINCT/g)).toHaveLength(1);
		expect(todos.repl).toMatchObject({ ini: '2025-01-01', fim: '2025-12-31', filial: 1 });
		const comEmpresa = sqlGeral(ordem, { proprietario: 1, locatario: 0, locacao: 0, imovel: 0 }, empresa, true);
		expect(comEmpresa.sql.match(/UNION DISTINCT/g)).toHaveLength(2);
		expect(comEmpresa.sql).toMatch(/a\.REPASSAR = 'N' AND a\.LIG_ID_PROPRIETARIO <> :propEmpresa/);
	});

	test('limpeza do par é pela locação (os meses "empresa assume" têm o locatário da empresa)', () => {
		const repl = {};
		const c = condicaoMovimento({ filial: 2, ano: 2025 }, { proprietario: 32, locatario: 300, locacao: 10, imovel: 0 }, repl);
		expect(c).toBe('EXERCICIO = :ano AND LIG_ID_FILIAL = :filial AND LIG_ID_PROPRIETARIO = :prop AND LIG_ID_LOCACAO = :loc');
		expect(repl).toMatchObject({ ano: 2025, filial: 2, prop: 32, loc: 10 });
	});

	test('documento do recebimento: proprietário entre as duas primeiras barras', () => {
		expect(proprietarioDoDocumento('1234/32/1')).toBe(32);
		expect(proprietarioDoDocumento('1234/ABC/1')).toBe(0);
		expect(proprietarioDoDocumento('1234/32')).toBe(0);
		expect(proprietarioDoDocumento('sem barra')).toBe(0);
	});
});

/* ---------------------------------------------------------------------------------------------------------------
 * Geração completa (gerar), com o principal simulado
 * ------------------------------------------------------------------------------------------------------------- */

function cenarioGeracao({ falharInsert = false } = {}) {
	quando(/SELECT TRIM\(CNPJ\) cnpj FROM `dp_principal`\.empresas/, [{ cnpj: '11.222.333/0001-81' }]);
	quando(/SELECT MIN\(CODIGO\) c FROM `dp_publico`\.cad_forn/, [{ c: 1 }]);
	quando(/SELECT CODIGO c FROM `dp_publico`\.cad_clie WHERE ATIVO = 'S'/, [{ c: 1850 }]);
	quando(/information_schema\.COLUMNS/, []);
	quando(/GET_LOCK/, [{ ok: 1 }]);
	quando(/RELEASE_LOCK/, [{ ok: 1 }]);
	quando(/SELECT o\.LIG_ID_FILIAL AS FILIAL/, (repl, sql) => (repl.prop === 1 || /propEmpresa/.test(sql) && repl.prop === 1 ? [] : [
		{ FILIAL: 1, LIG_ID_PROPRIETARIO: 32, LIG_ID_LOCACAO: 10, LIG_ID_IMOVEL: 20, LIG_ID_LOCATARIO: 300, CNPJ: '04.985.221/0001-17' },
	]));
	quando(/SELECT RAZAO_SOCIAL nome FROM `dp_publico`\.cad_forn/, [{ nome: 'BERTT ADM' }]);
	quando(/FROM `dp_principal`\.mvto_locacoes a\s+LEFT OUTER JOIN/, (repl) => (repl.ini === '2025-01-01' ? [recebimento({ VALOR_ALUGUEL: 1000 })] : []));
	quando(/SELECT pp\.ANO_DIMOB ano/, [{ ano: 0 }]);
	quando(/FROM `dp_principal`\.mvto_contrato_adm a\s+JOIN/, (repl) => (repl.ini === '2025-01-01' ? [pagamento({ TIPO_LANCAMENTO: 'RA', VALOR: 900 })] : []));
	quando(/SELECT ID_CONTROLE FROM `dp_principal`\.mvto_irpf_cnpj/, []);
	if (falharInsert) quando(/INSERT INTO `dp_principal`\.mvto_irpf_cnpj/, () => { throw new Error('falha simulada'); });
}

describe('geração: gravação', () => {
	test('grava numa transação: limpa o ano, grava a linha, marca recebimentos e pagamentos e o par (mvto_irpf_cnpj)', async () => {
		cenarioGeracao();
		const r = await geracao.gerar({ filial: 1, ano: 2025, exercicio_ir: 2026 }, { proprietario: 32 });
		expect(mockEstado.transacoes).toHaveLength(1);
		expect(mockEstado.transacoes[0].situacao).toBe('commit');
		const sqls = mockEstado.executados.map((e) => e.sql);
		expect(sqls.every((s, i) => mockEstado.executados[i].transacao)).toBe(true);
		expect(sqls.find((s) => s.startsWith('DELETE FROM `dp_principal`.mvto_irpf_dimob'))).toMatch(/LIG_ID_PROPRIETARIO = :prop/);
		expect(sqls.find((s) => s.startsWith('UPDATE `dp_principal`.mvto_locacoes m LEFT JOIN'))).toMatch(/SET m\.ANO_DIMOB = 0/);
		expect(sqls.filter((s) => s.startsWith('INSERT INTO `dp_principal`.mvto_irpf_dimob'))).toHaveLength(1);
		expect(sqls.find((s) => s.startsWith('UPDATE `dp_principal`.locacao_ct_receb SET ANO_DIMOB = :ano'))).toBeTruthy();
		expect(sqls.find((s) => s.startsWith('UPDATE `dp_principal`.contrato_adm_ct_pagar SET ANO_DIMOB = :ano'))).toBeTruthy();
		expect(sqls.find((s) => s.startsWith('INSERT INTO `dp_principal`.mvto_irpf_cnpj'))).toBeTruthy();
		expect(r.totais).toMatchObject({ linhas: 1, proprietarios: 1, aluguel_dimob: 1000, base_informe: 900 });
		expect(r.cnpj).toEqual([expect.objectContaining({ proprietario: 32, locacao: 10, locatario: 300, exercicio_ir: 2026 })]);
	});

	test('erro no meio: rollback (nada muda) e a trava é liberada', async () => {
		cenarioGeracao({ falharInsert: true });
		await expect(geracao.gerar({ filial: 1, ano: 2025 }, { proprietario: 32 })).rejects.toThrow('falha simulada');
		expect(mockEstado.transacoes[0].situacao).toBe('rollback');
		expect(principal.query.mock.calls.some(([sql]) => /RELEASE_LOCK/.test(sql))).toBe(true);
		expect(emAndamento.size).toBe(0);
	});

	test('trava: outra geração da mesma empresa/ano em andamento (GET_LOCK ou neste processo)', async () => {
		cenarioGeracao();
		quando(/GET_LOCK/, [{ ok: 0 }]);
		await expect(geracao.gerar({ filial: 1, ano: 2025 }, {})).rejects.toMatchObject({ tipo: 'bloqueado' });
		emAndamento.add(geracao._interno.nomeTrava(1, 2025));
		await expect(geracao.gerar({ filial: 1, ano: 2025 }, {})).rejects.toMatchObject({ tipo: 'bloqueado' });
		expect(await geracao.geracaoEmAndamento(1, 2025)).toBe(true);
	});

	test('"todos": duas passadas (o ano e depois o proprietário empresa com os aluguéis não repassados)', async () => {
		cenarioGeracao();
		await geracao.gerar({ filial: 1, ano: 2025 }, {});
		const limpezas = mockEstado.executados.filter((e) => e.sql.startsWith('DELETE FROM `dp_principal`.mvto_irpf_dimob'));
		expect(limpezas).toHaveLength(2);
		expect(limpezas[0].repl.prop).toBeUndefined();
		expect(limpezas[1].repl.prop).toBe(1);
		const geral = principal.query.mock.calls.filter(([sql]) => /SELECT o\.LIG_ID_FILIAL AS FILIAL/.test(sql)).map(([sql]) => sql);
		expect(geral[0]).not.toMatch(/propEmpresa/);
		expect(geral[1]).toMatch(/propEmpresa/);
	});

	test('simulação: calcula sem gravar e trata as marcas do ano como limpas', async () => {
		cenarioGeracao();
		const r = await geracao.gerar({ filial: 1, ano: 2025 }, { proprietario: 32 }, { simular: true });
		expect(mockEstado.executados).toHaveLength(0);
		expect(principal.transaction).not.toHaveBeenCalled();
		expect(r.linhas).toHaveLength(1);
		const base = principal.query.mock.calls.find(([sql]) => /FROM `dp_principal`\.mvto_locacoes a\s+LEFT OUTER JOIN/.test(sql))[0];
		expect(base).toMatch(/IF\(\(a\.ANO_DIMOB = 2025 AND lo\.LIG_ID_FILIAL = 1 AND a\.LIG_ID_PROPRIETARIO = 32\), 0, COALESCE\(a\.LIG_ID_MVTO_DIMOB, 0\)\)/);
	});
});

/* ---------------------------------------------------------------------------------------------------------------
 * Ordens: controller
 * ------------------------------------------------------------------------------------------------------------- */

const ordemLinha = (x = {}) => ({ id: 19, filial: 1, empresa_nome: 'MARINGÁ', ano: 2025, exercicio_ir: 2026, definitivo: 'N', qtd_linhas: 0, qtd_proprietarios: 0,
	qtd_locacoes: 0, total_aluguel_dimob: 0, total_base_informe: 0, total_ir_informe: 0, ...x });

describe('ordens', () => {
	test('403 sem a 458.01 na listagem e sem a 458.02 ao incluir', async () => {
		mockPermissoes.clear();
		const r1 = resposta();
		await controller.index(req(), r1);
		expect(r1.statusCode).toBe(403);
		expect(r1.corpo.message).toMatch(/Imposto de Renda &gt; 458 - Consultar IRPF &gt; Marcar Consultar \(458\.01\)/);
		const r2 = resposta();
		await controller.salvar(req({ body: { filial: 1, ano: 2025 } }), r2);
		expect(r2.statusCode).toBe(403);
		expect(r2.corpo.permissao).toBe('458.02');
	});

	test('listagem: só as empresas liberadas', async () => {
		mockFiliais.lista = [2];
		quando(/FROM ordens_irpf O/, [ordemLinha({ filial: 2 })]);
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1, linhas: 10, base: 100, ir: 5, aluguel: 90 }]);
		const r = resposta();
		await controller.index(req(), r);
		expect(r.statusCode).toBe(200);
		expect(r.corpo.total).toBe(1);
		const sql = principal.query.mock.calls.find(([s]) => /SELECT COUNT\(\*\) total/.test(s))[0];
		expect(sql).toMatch(/O\.LIG_ID_FILIAL IN \(2\)/);
	});

	test('422 com ano inválido e exercício diferente do ano seguinte', async () => {
		quando(/SELECT FILIAL f FROM empresas/, [{ f: 1 }]);
		const r = resposta();
		await controller.salvar(req({ body: { filial: 1, ano: 2025, exercicio_ir: 2030 } }), r);
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual(['O exercício da declaração é o ano seguinte ao ano-calendário (2026).']);
		const r2 = resposta();
		await controller.salvar(req({ body: { filial: 0, ano: 1990 } }), r2);
		expect(r2.statusCode).toBe(422);
		expect(r2.corpo.erros).toHaveLength(2);
	});

	test('409: uma ordem por empresa e ano', async () => {
		quando(/SELECT FILIAL f FROM empresas/, [{ f: 1 }]);
		quando(/SELECT ID_ORDEM id FROM ordens_irpf WHERE LIG_ID_FILIAL/, [{ id: 19 }]);
		const r = resposta();
		await controller.salvar(req({ body: { filial: 1, ano: 2025 } }), r);
		expect(r.statusCode).toBe(409);
		expect(r.corpo.message).toMatch(/Já existe a ordem 19/);
		expect(mockEstado.executados).toHaveLength(0);
	});

	test('nova ordem: grava com exercício = ano + 1, auditoria I e o log do desktop', async () => {
		quando(/SELECT FILIAL f FROM empresas/, [{ f: 1 }]);
		quando(/FROM ordens_irpf O/, [ordemLinha({ id: 900 })]);
		const r = resposta();
		await controller.salvar(req({ body: { filial: 1, ano: 2025 } }), r);
		expect(r.statusCode).toBe(201);
		expect(mockEstado.executados[0].repl).toMatchObject({ filial: 1, ano: 2025, exercicio_ir: 2026 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ordens_irpf', acao: 'I', registroId: 900 }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', 'IMOBILIARIA, ORDEM IRPF 900 Filial: 1 Ano calendário: 2025 Exercício: 2026');
	});

	test('alterar: empresa/ano não mudam com movimento gerado (409)', async () => {
		quando(/SELECT FILIAL f FROM empresas/, [{ f: 1 }]);
		quando(/FROM ordens_irpf O/, [ordemLinha({ qtd_linhas: 30 })]);
		const r = resposta();
		await controller.salvar(req({ params: { id: '19' }, body: { filial: 1, ano: 2024 } }), r);
		expect(r.statusCode).toBe(409);
		expect(r.corpo.message).toMatch(/30 linha\(s\) de movimento/);
	});

	test('404: ordem de empresa não liberada', async () => {
		mockFiliais.lista = [3];
		const r = resposta();
		await controller.resumo(req({ params: { id: '19' } }), r);
		expect(r.statusCode).toBe(404);
	});

	test('excluir: tudo ou nada numa transação, com auditoria E de cada ordem', async () => {
		quando(/FROM ordens_irpf O/, (repl, sql) => (/ID_ORDEM IN \(19\)/.test(sql) ? [ordemLinha()] : []));
		const r = resposta();
		await controller.excluir(req({ params: { id: '19,20' } }), r);
		expect(r.statusCode).toBe(409);
		expect(r.corpo.message).toMatch(/Nenhuma ordem foi excluída/);
		expect(mockEstado.executados).toHaveLength(0);

		const r2 = resposta();
		await controller.excluir(req({ params: { id: '19' } }), r2);
		expect(r2.statusCode).toBe(200);
		expect(mockEstado.executados.map((e) => e.sql.split(' WHERE')[0])).toEqual([
			'DELETE FROM mvto_irpf_cnpj', 'DELETE FROM mvto_irpf_dimob', 'DELETE FROM ordens_irpf',
		]);
		expect(mockEstado.executados.every((e) => e.transacao)).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 19 }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '3', 'IMOBILIARIA, exclusão movimento Dimob!  Filial: 1 Exercício: 2025');
	});

	test('pares (Proprietários × Locatários): do ano e empresa da ordem, com a contagem', async () => {
		quando(/FROM ordens_irpf O/, [ordemLinha()]);
		quando(/SELECT COUNT\(\*\) total, COUNT\(DISTINCT a\.LIG_ID_PROPRIETARIO\)/, (repl, sql) => {
			expect(sql).not.toMatch(/FROM\s+FROM/);
			return [{ total: 1, proprietarios: 1 }];
		});
		quando(/SELECT a\.ID_CONTROLE id, a\.LIG_ID_PROPRIETARIO proprietario/, [{ id: 1, proprietario: 32, proprietario_razao: 'BERTT', locatario: 300,
			locatario_nome: 'LOJA X', locacao: 10, imovel: 20, imovel_nome: 'A-1', meses: 12, aluguel_dimob: 1000, base_informe: 900, ir_informe: 0, empresa_assume: 1 }]);
		const r = resposta();
		await controller.pares(req({ params: { id: '19' }, query: { texto: 'BERTT' } }), r);
		expect(r.statusCode).toBe(200);
		expect(r.corpo).toMatchObject({ total: 1, proprietarios: 1 });
		expect(r.corpo.data[0]).toMatchObject({ proprietario: 32, proprietario_nome: 'BERTT', locatario_nome: 'LOJA X', meses: 12, empresa_assume: 1 });
	});

	test('excluir sem a 458.03: 403', async () => {
		mockPermissoes.delete('458.03');
		const r = resposta();
		await controller.excluir(req({ params: { id: '19' } }), r);
		expect(r.statusCode).toBe(403);
		expect(r.corpo.permissao).toBe('458.03');
	});
});

describe('gerar e corrigir ligações (controller)', () => {
	test('gerar sem a 458.04: 403; com ela: 202 com a notificação', async () => {
		mockPermissoes.delete('458.04');
		const r = resposta();
		await controller.gerar(req({ params: { id: '19' } }), r);
		expect(r.statusCode).toBe(403);
		expect(r.corpo.permissao).toBe('458.04');

		mockPermissoes.add('458.04');
		quando(/FROM ordens_irpf O/, [ordemLinha()]);
		jest.spyOn(geracao, 'gerar').mockResolvedValueOnce({ totais: { linhas: 0, proprietarios: 0, locacoes: 0 }, cnpj: [] });
		const r2 = resposta();
		await controller.gerar(req({ params: { id: '19' }, body: {} }), r2);
		expect(r2.statusCode).toBe(202);
		expect(r2.corpo).toMatchObject({ notificacao: 77, segundo_plano: true });
		expect(notificacao.criar).toHaveBeenCalledWith(5, expect.objectContaining({ situacao: 'P', link: 'realty/income_tax_orders/view/19' }));
		await new Promise((ok) => setImmediate(ok));
	});

	test('gerar: 422 com locação de outra empresa', async () => {
		quando(/FROM ordens_irpf O/, [ordemLinha()]);
		quando(/SELECT TRIM\(RAZAO_SOCIAL\) nome FROM dp_publico\.cad_forn/, [{ nome: 'BERTT' }]);
		quando(/SELECT LIG_ID_FILIAL f FROM locacoes/, [{ f: 2 }]);
		const r = resposta();
		await controller.gerar(req({ params: { id: '19' }, body: { proprietario: 32, locacao: 10 } }), r);
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/é da empresa 2/);
	});

	test('corrigir ligações: só supervisor', async () => {
		const r = resposta();
		await controller.corrigirLigacoes(req({ params: { id: '19' }, supervisor: 'N' }), r);
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toMatch(/Só um supervisor/);
	});
});

/* ---------------------------------------------------------------------------------------------------------------
 * Informe de rendimentos
 * ------------------------------------------------------------------------------------------------------------- */

describe('informe de rendimentos', () => {
	test('um informe por empresa + proprietário + locatário + imóvel + locação, com os meses e os totais', async () => {
		quando(/GROUP BY a\.LIG_ID_FILIAL, a\.LIG_ID_PROPRIETARIO, a\.LIG_ID_LOCATARIO, a\.LIG_ID_IMOVEL, a\.LIG_ID_LOCACAO\s+ORDER/, [
			{ filial: 1, proprietario: 32, locatario: 300, imovel: 20, locacao: 10, exercicio_ir: 2026, proprietario_nome: 'BERTT', locatario_nome: 'LOJA X', empresa_fantasia: 'MARINGÁ' },
			{ filial: 1, proprietario: 40, locatario: 301, imovel: 21, locacao: 11, exercicio_ir: null, proprietario_nome: 'SEM MESES' },
		]);
		quando(/a\.COMPETENCIA competencia/, [
			{ filial: 1, proprietario: 32, locatario: 300, imovel: 20, locacao: 10, competencia: 1, bruto: 1000, taxa: 100, ir: 27.5 },
			{ filial: 1, proprietario: 32, locatario: 300, imovel: 20, locacao: 10, competencia: 2, bruto: 1000, taxa: 100, ir: 0 },
		]);
		quando(/FROM locacao_imoveis c JOIN boxes b/, [{ locacao: 10, nome: 'LOJA 1' }, { locacao: 10, nome: 'LOJA 2' }]);
		quando(/FROM empresas WHERE FILIAL = :f/, [{ codigo: 1, razao_social: 'IMOBILIÁRIA EXEMPLO', cnpj: '11.222.333/0001-81' }]);
		const r = await informe.gerar({ ano: 2025, filial: 1 }, {});
		expect(r.qtd_informes).toBe(1);
		expect(r.informes[0]).toMatchObject({ proprietario: 32, imoveis: 'LOJA 1,LOJA 2', exercicio_ir: 2026 });
		expect(r.informes[0].meses[0]).toEqual({ competencia: 1, mes: 'Janeiro', bruto: 1000, taxa: 100, tributado: 900, ir: 27.5, liquido: 872.5 });
		expect(r.informes[0].totais).toEqual({ bruto: 2000, taxa: 200, tributado: 1800, ir: 27.5, liquido: 1772.5 });
		expect(r.empresas[1].razao_social).toBe('IMOBILIÁRIA EXEMPLO');
	});

	test('empresa não liberada: 404; sem a 462.01: 403; sem ano: 422', async () => {
		mockFiliais.lista = [2];
		const r = resposta();
		await controller.informe(req({ query: { ano: '2025', filial: '1' } }), r);
		expect(r.statusCode).toBe(404);
		mockFiliais.lista = null;
		const r2 = resposta();
		await controller.informe(req({ query: {} }), r2);
		expect(r2.statusCode).toBe(422);
		mockPermissoes.delete('462.01');
		const r3 = resposta();
		await controller.informe(req({ query: { ano: '2025' } }), r3);
		expect(r3.statusCode).toBe(403);
		expect(r3.corpo.message).toMatch(/462 - Informe de Rendimentos &gt; Marcar Acessar \(462\.01\)/);
	});

	test('"Todas" as empresas: só as liberadas', async () => {
		mockFiliais.lista = [1, 3];
		quando(/COUNT\(DISTINCT a\.LIG_ID_FILIAL/, [{ informes: 4, proprietarios: 2 }]);
		const r = resposta();
		await controller.informe(req({ query: { ano: '2025', somente_total: '1' } }), r);
		expect(r.corpo).toEqual({ informes: 4, proprietarios: 2 });
		const sql = principal.query.mock.calls.find(([s]) => /COUNT\(DISTINCT a\.LIG_ID_FILIAL/.test(s))[0];
		expect(sql).toMatch(/a\.LIG_ID_FILIAL IN \(1,3\)/);
	});
});
