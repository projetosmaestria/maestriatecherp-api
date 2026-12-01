/*
 * PPCP > Operações/Apontamentos — serviço único do apontamento (services/ppcp/apontamento.js), as rotas /apontamento/*
 * do aplicativo (controllers/ppcp/apontamento.js, contrato mantido), o apontamento em lote do painel, a troca de
 * recurso/célula da operação e o catálogo de filtros/colunas (controllers/ppcp/operacoes_apontamento.js e
 * operacao_filtros.js). Sem banco: as consultas são respondidas por regras (padrão do SQL → linhas) e as gravações
 * ficam registradas para conferir.
 * Rodar: npx jest test/ppcp/apontamento_servico
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockBanco = { regras: [], gravacoes: [], proximoId: 500 };
const responder = (sql, repl) => {
	const r = mockBanco.regras.find(([padrao]) => padrao.test(sql));
	if (!r) return [];
	return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
};
const mockConsulta = jest.fn(async (sql, opcoes = {}) => {
	const texto = sql.replace(/\s+/g, ' ').trim();
	const repl = opcoes.replacements || {};
	if (opcoes.type === 'SELECT' || /^SELECT|^SHOW/i.test(texto) && opcoes.type !== 'INSERT') {
		const linhas = responder(texto, repl);
		return opcoes.type === 'SELECT' ? linhas : [linhas, linhas];
	}
	mockBanco.gravacoes.push({ sql: texto, repl });
	if (opcoes.type === 'INSERT') return [mockBanco.proximoId++, 1];
	return [[], { affectedRows: 1 }];
});

jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockConsulta(...a), transaction: jest.fn(async (fn) => fn({ id: 't' })) }));
jest.mock('../../databases/sq_producao', () => ({ query: (...a) => mockConsulta(...a), transaction: jest.fn(async (fn) => fn({ id: 't' })) }));
jest.mock('../../databases/sq_publico', () => ({ query: (...a) => mockConsulta(...a) }));
jest.mock('../../models/compra/fornecedor', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../services/usuario', () => ({ celulaTrabalho: jest.fn() }));
jest.mock('../../services/ppcp/etapa_celula', () => ({ etapaDaCelula: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
	ehSupervisor: () => false,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/visibilidade_producao', () => ({ condicao: jest.fn(async () => ''), operacoesLiberadas: jest.fn(async () => true), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));
jest.mock('../../services/estoque/movimento', () => ({ movimentar: jest.fn(async () => ({ codigo: 9001, diferenca: -1 })), criarLinhasSetores: jest.fn() }));
jest.mock('../../services/financeiro/baixa/titulo', () => ({ inserirPagar: jest.fn(async () => 777), excluirPagarGerado: jest.fn(async () => 1) }));
jest.mock('../../controllers/ppcp/ordens_producao', () => ({ encerrarProducaoCore: jest.fn(async () => ({ sucesso: true, mensagem: 'Ordem de produção 50 encerrada.' })) }));
jest.mock('../../services/ppcp/retalho', () => ({ setorDaOp: jest.fn(async () => 2), grupoRetalho: jest.fn(async () => 0), criarProduto: jest.fn(async () => ({ codigo: 4321, descricao: 'Chapa - Retalho' })), dadosEtiqueta: jest.fn(async () => ({ nome_fantasia: 'Empresa da OP' })) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const estoque = require('../../services/estoque/movimento');
const titulo = require('../../services/financeiro/baixa/titulo');
const ordens = require('../../controllers/ppcp/ordens_producao');
const servico = require('../../services/ppcp/apontamento');
const apontamento = require('../../controllers/ppcp/apontamento');
const operacoesApontamento = require('../../controllers/ppcp/operacoes_apontamento');
const filtros = require('../../controllers/ppcp/operacao_filtros');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');

function pedir(fn, req) {
	return new Promise((resolve, reject) => {
		const res = {
			statusCode: 200,
			status(c) { this.statusCode = c; return this; },
			json(b) { resolve({ status: this.statusCode, body: b }); return this; },
		};
		Promise.resolve(fn({ userId: 7, params: {}, query: {}, body: {}, headers: {}, ...req }, res)).catch(reject);
	});
}

const quando = (padrao, resposta) => mockBanco.regras.unshift([padrao, resposta]);
const gravados = (padrao) => mockBanco.gravacoes.filter((g) => padrao.test(g.sql));

// Operação padrão: OP 50 aberta, 2ª operação (prioridade 2) da célula interna 3, recurso 4
function operacao(extra = {}) {
	return {
		ID_REGISTRO: 11, COD_BARRAS: '5000000000012', OPERACAO_PRODUCAO_ID: 21, SITUACAO: 'NAO INICIADA', TEMPO_PREV: '00:30:00', TEMPO_GASTO: '00:00:00',
		PRODUCAO: 50, PRIORIDADE: 2, OP_ID: 21, OPERACAO: 8, COD_CELULA_TER: 3, COD_RECURSO: 4, PRODUTO: 900, PRODUCAO_QTDE: 10, FILIAL: 2,
		OP_SITUACAO: 'A', COD_PRODUCAO: '0000050', LOTE: '', CELULA_COD: 3, CELULA_NOME: 'Montagem', CELULA_TIPO: 'I', RECURSO_COD: 4, RECURSO_NOME: 'Bancada',
		...extra,
	};
}
const PARAMETROS = { APONTA_MAIS_QUE_OP: 'S', ENTRADA_AUTOMATICA_PRODUCAO: 'False', GERAR_CONTA_PAGAR_APONTAMENTO: 'N', PROXIMA_OPERACAO_AUTOMATICA: 'N', ENCERRA_OPERACAO_ANTERIOR: 'N', FATURAR_ENCERRAR_FINALIZAR_OP: 'N', ORDENACAO_APONTAMENTO_OPER: 'N' };

beforeEach(() => {
	jest.clearAllMocks();
	mockBanco.regras = [];
	mockBanco.gravacoes = [];
	mockBanco.proximoId = 500;
	helper.verificarPermissao.mockImplementation(async () => true);
	quando(/FROM principal\.parametros/, [PARAMETROS]);
	quando(/FROM producao\.apontamento a LEFT JOIN producao\.operacao_producao op/, [operacao()]);
	quando(/FROM producao\.apontamento_entrada WHERE LIG_ID_OPERACAO = :cb$/, [{ cbe: '0000121000001' }]);
	quando(/SELECT COALESCE\(SUM\(QUANTIDADE\), 0\) total, COUNT\(\*\) qtd FROM producao\.apontamento_entrada/, [{ total: 10, qtd: 1 }]);
	quando(/SUM\(PRODUZIDO\), 0\) total FROM producao\.apontamento_detalhe/, [{ total: 0 }]);
});

describe('serviço único: iniciar, finalizar e situações do desktop', () => {
	test('iniciar grava o apontamento com o usuário e a mesma situação no apontamento e na etapa da OP', async () => {
		const p = await servico.parametros();
		const ctx = operacao();
		const r = await servico.iniciar(ctx, { usuarioId: 7 }, p);
		expect(r.situacao).toEqual({ de: 'NAO INICIADA', para: 'EM ANDAMENTO' });
		const ins = gravados(/INSERT INTO producao\.apontamento_detalhe/);
		expect(ins).toHaveLength(1);
		expect(ins[0].sql).toMatch(/USUARIO_ID/);
		expect(ins[0].repl).toMatchObject({ cb: '5000000000012', cbe: '0000121000001', usuario: 7 });
		expect(gravados(/UPDATE producao\.apontamento SET SITUACAO = :nova/)[0].repl.nova).toBe('EM ANDAMENTO');
		expect(gravados(/UPDATE producao\.operacao_producao SET SITUACAO = :s/)[0].repl.s).toBe('EM ANDAMENTO');
		expect(gravados(/UPDATE producao\.producoes SET INICIO/)).toHaveLength(1);
	});

	test('"Operação ordenada no apontamento": operação anterior não finalizada → 422 e nada gravado', async () => {
		quando(/FROM principal\.parametros/, [{ ...PARAMETROS, ORDENACAO_APONTAMENTO_OPER: 'S' }]);
		quando(/a\.PRIORIDADE < :prioridade/, [{ prioridade: 1, cod_barras: '5000000000011', situacao: 'EM ANDAMENTO', descricao: 'Corte' }]);
		const p = await servico.parametros();
		await expect(servico.iniciar(operacao(), { usuarioId: 7 }, p)).rejects.toMatchObject({ status: 422, extra: { operacoes_pendentes: [expect.objectContaining({ prioridade: 1 })] } });
		expect(mockBanco.gravacoes).toHaveLength(0);
	});

	test('ordem ligada não barra a primeira operação', async () => {
		quando(/FROM principal\.parametros/, [{ ...PARAMETROS, ORDENACAO_APONTAMENTO_OPER: 'S' }]);
		const p = await servico.parametros();
		await servico.iniciar(operacao({ PRIORIDADE: 1 }), {}, p);
		expect(gravados(/INSERT INTO producao\.apontamento_detalhe/)).toHaveLength(1);
	});

	test('OP encerrada não aceita apontamento (409)', async () => {
		const p = await servico.parametros();
		await expect(servico.iniciar(operacao({ OP_SITUACAO: 'E' }), {}, p)).rejects.toMatchObject({ status: 409 });
	});

	test('finalizar a operação: FINALIZADO no apontamento, FINALIZADA na etapa, tempo gasto e a cascata da próxima operação', async () => {
		quando(/FROM principal\.parametros/, [{ ...PARAMETROS, PROXIMA_OPERACAO_AUTOMATICA: 'S', ENCERRA_OPERACAO_ANTERIOR: 'S' }]);
		quando(/a\.PRIORIDADE = :prioridade AND UPPER/, [{ id: 12 }]);
		quando(/WHERE a\.ID_REGISTRO = :id$/, [operacao({ ID_REGISTRO: 12, COD_BARRAS: '5000000000013', OPERACAO_PRODUCAO_ID: 22, PRIORIDADE: 3 })]);
		quando(/a\.PRIORIDADE <= :prioridade/, [{ id: 10, cod_barras: '5000000000011', op: 20, situacao: 'PAUSADA' }]);
		const p = await servico.parametros();
		const ctx = operacao({ SITUACAO: 'EM ANDAMENTO' });
		const r = await servico.finalizarApontamento(ctx, { id: 600, cod_barras: ctx.COD_BARRAS }, { produzido: 10, finalizarOperacao: true }, p);
		expect(r.codBarrasApontamento).toBe('0000122000600');
		expect(r.situacao).toEqual({ de: 'EM ANDAMENTO', para: 'FINALIZADO' });
		expect(gravados(/UPDATE producao\.operacao_producao SET SITUACAO = :s/).map((g) => g.repl.s)).toEqual(['FINALIZADA']);
		expect(gravados(/SET TEMPO_GASTO/)).toHaveLength(1);
		expect(r.cascata.iniciada).toMatchObject({ id: 12, cod_barras: '5000000000013' });
		expect(r.cascata.finalizadas).toEqual([{ id: 10, cod_barras: '5000000000011', de: 'PAUSADA' }]);
		expect(gravados(/UPDATE producao\.operacao_producao SET SITUACAO = 'FINALIZADA' WHERE ID = :id/)[0].repl.id).toBe(20);
		// nunca encerra a OP direto
		expect(gravados(/producoes SET .*SITUACAO = 'E'/)).toHaveLength(0);
	});

	test('APONTA_MAIS_QUE_OP = N: produzido acima do que entrou → 400', async () => {
		quando(/FROM principal\.parametros/, [{ ...PARAMETROS, APONTA_MAIS_QUE_OP: 'N' }]);
		quando(/SUM\(PRODUZIDO\), 0\) total FROM producao\.apontamento_detalhe/, [{ total: 8 }]);
		const p = await servico.parametros();
		await expect(servico.finalizarApontamento(operacao(), { id: 600, cod_barras: '5000000000012' }, { produzido: 3 }, p)).rejects.toMatchObject({ status: 400 });
		expect(mockBanco.gravacoes).toHaveLength(0);
	});
});

describe('conta a pagar do fornecedor da célula externa', () => {
	test('modo A: título pelo serviço de títulos, na empresa da OP, tipo de pagamento padrão dela, histórico sem maiúsculas forçadas', async () => {
		quando(/FROM principal\.parametros/, [{ ...PARAMETROS, GERAR_CONTA_PAGAR_APONTAMENTO: 'A' }]);
		quando(/FROM principal\.operacoes_fornecedor/, [{ valor: 2.5 }]);
		quando(/FROM publico\.cad_forn/, [{ CENTRO_CUSTO: 31, DEPART: 4 }]);
		quando(/REC_PADRAO FROM principal\.empresas/, [{ REC_PADRAO: 9 }]);
		const p = await servico.parametros();
		const ctx = operacao({ CELULA_TIPO: 'E' });
		const r = await servico.finalizarApontamento(ctx, { id: 600, cod_barras: ctx.COD_BARRAS }, { produzido: 4, fornecedorId: 88 }, p);
		expect(r.contaPagar).toEqual({ gerada: true, valor: 10, codigo: 777 });
		const [, dados] = titulo.inserirPagar.mock.calls[0];
		expect(dados).toMatchObject({ filial: 2, fornecedor: 88, valor: 10, tipoPagamento: 9, plano: 31, centro: 4, idApontamento: 600, documento: '5000000000012' });
		expect(dados.historico).toMatch(/^Gerado através de apontamento\. Código de produção: 50;/);
	});

	test('célula externa sem fornecedor → 400 (contrato do aplicativo)', async () => {
		const p = await servico.parametros();
		await expect(servico.finalizarApontamento(operacao({ CELULA_TIPO: 'E' }), { id: 600, cod_barras: 'x' }, { produzido: 1 }, p)).rejects.toMatchObject({ status: 400 });
	});

	test('excluir apontamento com conta paga → 409; em aberto sem confirmar → 409 requerConfirmacao; confirmado → exclui a conta junto', async () => {
		quando(/FROM producao\.apontamento_detalhe WHERE ID_APONTAMENTO = :id/, [{ id: 600, cod_barras: '5000000000012', produzido: 4, perdido: 0 }]);
		quando(/FROM financeiro\.ct_pagar WHERE ID_APONTAMENTO/, [{ codigo: 777, data_pgto: '2026-11-10', valor_pago: 10 }]);
		await expect(servico.excluirApontamento(600, {})).rejects.toMatchObject({ status: 409 });
		quando(/FROM financeiro\.ct_pagar WHERE ID_APONTAMENTO/, [{ codigo: 777, data_pgto: '0000-00-00', valor_pago: 0 }]);
		await expect(servico.excluirApontamento(600, {})).rejects.toMatchObject({ status: 409, extra: { requerConfirmacao: true } });
		expect(gravados(/DELETE FROM producao\.apontamento_detalhe/)).toHaveLength(0);
		const r = await servico.excluirApontamento(600, { confirmarContaPagar: true });
		expect(titulo.excluirPagarGerado).toHaveBeenCalledWith(undefined, 777);
		expect(r.contas_excluidas).toEqual([777]);
		expect(gravados(/DELETE FROM producao\.apontamento_detalhe/)).toHaveLength(1);
	});
});

describe('entrada: ordem das operações e operação pausada (correção aprovada em 19/11/2026)', () => {
	test('"Operação ordenada no apontamento": entrada com operação anterior aberta → 422 com operacoes_pendentes e nada gravado', async () => {
		quando(/FROM principal\.parametros/, [{ ...PARAMETROS, ORDENACAO_APONTAMENTO_OPER: 'S' }]);
		quando(/a\.PRIORIDADE < :prioridade/, [{ prioridade: 1, cod_barras: '5000000000011', situacao: 'EM ANDAMENTO', descricao: 'Corte' }]);
		const p = await servico.parametros();
		await expect(servico.criarEntrada(operacao(), { quantidade: 2 }, p)).rejects.toMatchObject({ status: 422, extra: { operacoes_pendentes: [expect.objectContaining({ prioridade: 1 })] } });
		expect(gravados(/INSERT INTO producao\.apontamento_entrada/)).toHaveLength(0);
	});

	test('rota: a trava de ordem responde 422 com operacoes_pendentes', async () => {
		quando(/FROM principal\.parametros/, [{ ...PARAMETROS, ORDENACAO_APONTAMENTO_OPER: 'S' }]);
		quando(/a\.PRIORIDADE < :prioridade/, [{ prioridade: 1, cod_barras: '5000000000011', situacao: 'NAO INICIADA', descricao: 'Corte' }]);
		const r = await pedir(apontamento.criarEntrada, { params: { codBarras: '5000000000012' }, body: { quantidade: 2 } });
		expect(r.status).toBe(422);
		expect(r.body.operacoes_pendentes).toHaveLength(1);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('operação PAUSADA continua pausada depois da entrada (só a não iniciada passa a em andamento)', async () => {
		const p = await servico.parametros();
		const r = await servico.criarEntrada(operacao({ SITUACAO: 'PAUSADA' }), { quantidade: 2 }, p);
		expect(r.situacao).toBeNull();
		expect(gravados(/INSERT INTO producao\.apontamento_entrada/)).toHaveLength(1);
		expect(gravados(/UPDATE producao\.apontamento SET SITUACAO/)).toHaveLength(0);
		expect(gravados(/UPDATE producao\.operacao_producao SET SITUACAO/)).toHaveLength(0);
	});

	test('operação não iniciada passa a em andamento com a entrada', async () => {
		const p = await servico.parametros();
		const r = await servico.criarEntrada(operacao(), { quantidade: 2 }, p);
		expect(r.situacao).toEqual({ de: 'NAO INICIADA', para: 'EM ANDAMENTO' });
	});
});

describe('perda: baixa do componente pela rotina única de estoque', () => {
	test('baixa PU no setor do empenho, soma ao PERDIDO do empenho e grava apon_perda com o movimento', async () => {
		quando(/FROM producao\.motivo_perda/, [{ CODIGO: 3, DESCRICAO: 'Quebra' }]);
		quando(/FROM producao\.ajuste_empenho ae/, [{ item: 2, setor: 5, custo_medio: 1.5, ult_custo: 1.4, descricao: 'Parafuso', sigla: 'UN', item_unid: 1, fator_val: 1, fator_qtde: 1 }]);
		quando(/COALESCE\(MAX\(ITEM\), 0\) \+ 1 item FROM producao\.apon_perda/, [{ item: 4 }]);
		const r = await servico.registrarPerda(operacao(), { produto: 77, quantidade: 2, motivoId: 3, usuarioId: 7 });
		expect(estoque.movimentar).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'PU', entSai: 'S', produto: 77, setor: 5, quantidade: 2, chave: 50, item: 2,
			complemento: expect.stringMatching(/^Perda no apontamento - Ordem Produção: 50/) }), expect.objectContaining({ filial: 2 }));
		expect(gravados(/UPDATE producao\.ajuste_empenho SET PERDIDO/)[0].repl).toMatchObject({ qtd: 2, item: 2 });
		const ins = gravados(/INSERT INTO producao\.apon_perda/)[0];
		// Significado do desktop (decisão 13 de 19/11/2026): PRODUTO_ORIGINAL = componente; sem destino, PRODUTO_PERDA = o próprio componente
		expect(ins.repl).toMatchObject({ ITEM: 4, PRODUCAO: 50, PRODUTO_ORIGINAL: 77, PRODUTO_PERDA: 77, QTDE: 2, MOTIVO: 3, MVTO_ID: 9001, SETOR: 5, USUARIO_ID: 7 });
		expect(ins.repl.PRODUTO_ORIGINAL).not.toBe(900);
		expect(r.mvto).toBe(9001);
	});

	test('componente que não é da OP → 422 sem baixar estoque', async () => {
		quando(/FROM producao\.motivo_perda/, [{ CODIGO: 3, DESCRICAO: 'Quebra' }]);
		await expect(servico.registrarPerda(operacao(), { produto: 77, quantidade: 2, motivoId: 3 })).rejects.toMatchObject({ status: 422 });
		expect(estoque.movimentar).not.toHaveBeenCalled();
	});
});

describe('rotas /apontamento (aplicativo): permissão, contrato e auditoria', () => {
	test('criar entrada sem a 400.10 → 403 com o caminho, nada gravado e sem auditoria', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '400.10');
		const r = await pedir(apontamento.criarEntrada, { params: { codBarras: '5000000000012' }, body: { quantidade: 2 } });
		expect(r.status).toBe(403);
		expect(r.body.message).toMatch(/400\.10/);
		expect(mockBanco.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('finalizar: resposta com op_encerrada (lotes_necessarios) e conta_pagar, e auditoria do apontamento e da situação', async () => {
		quando(/FROM principal\.parametros/, [{ ...PARAMETROS, FATURAR_ENCERRAR_FINALIZAR_OP: 'S' }]);
		quando(/FROM producao\.apontamento_detalhe WHERE ID_APONTAMENTO = :id/, [{ id: 600, cod_barras: '5000000000012', produzido: 0, perdido: 0 }]);
		quando(/SUM\(UPPER\(TRIM\(a\.SITUACAO\)\) = 'FINALIZADO'\) finalizadas/, [{ total: 2, finalizadas: 2 }]);
		ordens.encerrarProducaoCore.mockResolvedValueOnce({ sucesso: false, status: 422, mensagem: 'Para encerrar, informe os lotes.', lotes_necessarios: [{ tipo: 'acabado' }], producao: 50 });
		const r = await pedir(apontamento.finalizarApontamento, { params: { id: 600 }, body: { produzido: 10, finalizar_operacao: true } });
		expect(r.status).toBe(200);
		expect(r.body).toMatchObject({ success: true, data: { id: 600, cod_barras_apontamento: '0000122000600' }, conta_pagar: { gerada: false } });
		expect(r.body.op_encerrada).toMatchObject({ sucesso: false, producao: 50, lotes_necessarios: [{ tipo: 'acabado' }] });
		expect(ordens.encerrarProducaoCore).toHaveBeenCalledWith(50, expect.objectContaining({ req: expect.any(Object) }));
		const tabelas = auditoria.registrar.mock.calls.map(([, d]) => `${d.tabela}:${d.acao}`);
		expect(tabelas).toEqual(expect.arrayContaining(['apontamento_detalhe:A', 'apontamento:A']));
	});

	test('excluir apontamento com conta em aberto → 409 com requerConfirmacao (o aplicativo pergunta)', async () => {
		quando(/SELECT LIG_ID_OPERACAO FROM apontamento_detalhe/, [{ LIG_ID_OPERACAO: '5000000000012' }]);
		quando(/FROM producao\.apontamento_detalhe WHERE ID_APONTAMENTO = :id/, [{ id: 600, cod_barras: '5000000000012' }]);
		quando(/FROM financeiro\.ct_pagar WHERE ID_APONTAMENTO/, [{ codigo: 777, data_pgto: '0000-00-00', valor_pago: 0 }]);
		const r = await pedir(apontamento.excluirApontamento, { params: { id: 600 }, body: {} });
		expect(r.status).toBe(409);
		expect(r.body.requerConfirmacao).toBe(true);
		expect(r.body.message).toMatch(/Confirme/);
	});

	test('operação de empresa não liberada → 404', async () => {
		quando(/FROM producao\.apontamento a LEFT JOIN producao\.operacao_producao op/, []);
		const r = await pedir(apontamento.iniciarApontamento, { params: { codBarras: '999' } });
		expect(r.status).toBe(404);
	});
});

describe('apontamento em lote do painel', () => {
	test('início em operação já em andamento → 400 e nada gravado', async () => {
		quando(/FROM producao\.apontamento a LEFT JOIN producao\.operacao_producao op/, [operacao({ SITUACAO: 'EM ANDAMENTO' })]);
		const r = await pedir(operacoesApontamento.apontamentoLote, { body: { ids: [21], tipo: 'INICIO' } });
		expect(r.status).toBe(400);
		expect(r.body.message).toMatch(/Nada foi gravado/);
	});

	test('fim: fecha o apontamento com o restante, FINALIZADO, e encerra a OP só pela rotina oficial', async () => {
		quando(/FROM principal\.parametros/, [{ ...PARAMETROS, FATURAR_ENCERRAR_FINALIZAR_OP: 'S' }]);
		quando(/FROM producao\.apontamento a LEFT JOIN producao\.operacao_producao op/, [operacao({ SITUACAO: 'EM ANDAMENTO' })]);
		quando(/ORDER BY ID_ENTRADA DESC LIMIT 1/, [{ cbe: '0000121000001', fornecedor: 0 }]);
		quando(/HORA_FIM IS NULL ORDER BY ID_APONTAMENTO DESC/, [{ id: 600 }]);
		quando(/SUM\(PRODUZIDO\), 0\) total FROM producao\.apontamento_detalhe/, [{ total: 3 }]);
		quando(/SUM\(UPPER\(TRIM\(a\.SITUACAO\)\) = 'FINALIZADO'\) finalizadas/, [{ total: 1, finalizadas: 1 }]);
		const r = await pedir(operacoesApontamento.apontamentoLote, { body: { ids: [21], tipo: 'FIM', observacao: 'ok' } });
		expect(r.status).toBe(200);
		const fecha = gravados(/UPDATE producao\.apontamento_detalhe SET DATA_FIM = CURDATE\(\)/)[0];
		expect(fecha.repl).toMatchObject({ produzido: 7, id: 600 });
		expect(gravados(/UPDATE producao\.apontamento SET SITUACAO = :nova/)[0].repl.nova).toBe('FINALIZADO');
		expect(gravados(/INSERT INTO producao\.apontamento \(/)).toHaveLength(0); // não cria linha por evento
		expect(gravados(/producoes SET .*SITUACAO/)).toHaveLength(0);
		expect(ordens.encerrarProducaoCore).toHaveBeenCalledWith(50, expect.any(Object));
		expect(r.body.op_encerradas).toEqual([expect.objectContaining({ producao: 50, sucesso: true })]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ tabela: 'apontamento', registroId: 11, acao: 'A' }));
	});

	test('troca de máquina sem a 400.06 → 403; com a permissão troca só o recurso da operação (nunca o cadastro do recurso)', async () => {
		quando(/FROM producao\.recursos WHERE TIPO = 'M'/, [{ CODIGO: 9 }]);
		quando(/FROM producao\.recursos WHERE CODIGO = :c/, [{ CODIGO: 9, NOME: 'Serra', ATIVO: 'S' }]);
		helper.verificarPermissao.mockImplementation(async (c) => c !== '400.06');
		let r = await pedir(operacoesApontamento.apontamentoLote, { body: { ids: [21], tipo: 'INICIO', maquinasPorOp: { 21: '3' } } });
		expect(r.status).toBe(403);
		expect(r.body.message).toMatch(/400\.06/);
		helper.verificarPermissao.mockImplementation(async () => true);
		mockBanco.gravacoes = [];
		r = await pedir(operacoesApontamento.apontamentoLote, { body: { ids: [21], tipo: 'INICIO', maquinasPorOp: { 21: '3' } } });
		expect(r.status).toBe(200);
		expect(gravados(/UPDATE producao\.operacao_producao SET COD_RECURSO = :r/)[0].repl).toEqual({ r: 9, id: 21 });
		expect(gravados(/UPDATE (producao\.)?recursos/)).toHaveLength(0);
	});

	test('perda no fim: baixa o componente e responde a perda; retalho grava apon_retalho e cria o produto depois', async () => {
		quando(/FROM producao\.apontamento a LEFT JOIN producao\.operacao_producao op/, [operacao({ SITUACAO: 'EM ANDAMENTO' })]);
		quando(/FROM producao\.motivo_perda/, [{ CODIGO: 3, DESCRICAO: 'Quebra' }]);
		quando(/FROM producao\.ajuste_empenho ae/, [{ item: 2, setor: 5, custo_medio: 1, descricao: 'Chapa', fator_qtde: 1 }]);
		quando(/SELECT PRODUCAO FROM operacao_producao WHERE ID = :id/, [{ PRODUCAO: 50 }]);
		const r = await pedir(operacoesApontamento.apontamentoLote, { body: {
			ids: [21], tipo: 'FIM',
			perdasEngenharia: [{ opId: 21, produtoPerda: 77, quantidade: 1, motivoId: 3 }],
			retalhosEngenharia: [{ opId: 21, produtoEngenharia: 77, quantidade: 1, unidade: 'M2', concatenacao: '- Retalho' }],
		} });
		expect(r.status).toBe(200);
		expect(estoque.movimentar).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'PU', produto: 77 }), expect.any(Object));
		expect(gravados(/INSERT INTO producao\.apon_retalho/)).toHaveLength(1);
		expect(r.body.retalhos[0]).toMatchObject({ codigo: 4321, novo_produto: true, nome_fantasia: 'Empresa da OP' });
		expect(r.body.perdas).toEqual([{ producao: 50, produto: 77, quantidade: 1, setor: 5 }]);
	});

	test('perda sem motivo → 422 antes de gravar', async () => {
		const r = await pedir(operacoesApontamento.apontamentoLote, { body: { ids: [21], tipo: 'FIM', perdasEngenharia: [{ opId: 21, produtoPerda: 77, quantidade: 1 }] } });
		expect(r.status).toBe(422);
		expect(mockBanco.gravacoes).toHaveLength(0);
	});
});

describe('alterar recurso / célula da operação', () => {
	test('alterar recurso: só operacao_producao.COD_RECURSO, com auditoria', async () => {
		quando(/FROM producao\.recursos WHERE CODIGO = :c/, [{ CODIGO: 9, NOME: 'Serra', ATIVO: 'S' }]);
		const r = await pedir(operacoesApontamento.alterarRecurso, { params: { id: 21 }, body: { recurso_id: 9 } });
		expect(r.status).toBe(200);
		expect(mockBanco.gravacoes.map((g) => g.sql)).toEqual(['UPDATE producao.operacao_producao SET COD_RECURSO = :r WHERE ID = :id']);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ tabela: 'apontamento', antes: { recurso: 'Bancada' }, depois: { recurso: 'Serra' } }));
	});

	test('alterar célula sem a 400.07 → 403; célula inexistente → 422', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '400.07');
		let r = await pedir(operacoesApontamento.alterarCelula, { params: { id: 21 }, body: { celula_id: 5 } });
		expect(r.status).toBe(403);
		helper.verificarPermissao.mockImplementation(async () => true);
		r = await pedir(operacoesApontamento.alterarCelula, { params: { id: 21 }, body: { celula_id: 5 } });
		expect(r.status).toBe(422);
		expect(mockBanco.gravacoes).toHaveLength(0);
	});

	test('recurso inativo → 422', async () => {
		quando(/FROM producao\.recursos WHERE CODIGO = :c/, [{ CODIGO: 9, NOME: 'Serra', ATIVO: 'N' }]);
		const r = await pedir(operacoesApontamento.alterarRecurso, { params: { id: 21 }, body: { recurso_id: 9 } });
		expect(r.status).toBe(422);
	});
});

describe('listagem: catálogo de filtros e colunas', () => {
	test('todo campo do filtro avançado compila e toda coluna tem dado ou sql', () => {
		const campos = filtros.campos();
		for (const [chave, c] of Object.entries(campos)) {
			const operador = { texto: 'contem', numero: 'igual', data: 'igual', lista: 'em', sn: 'sim' }[c.tipo];
			const valor = { texto: 'x', numero: 1, data: '2026-11-19', lista: c.valorTexto ? ['A'] : [1], sn: undefined }[c.tipo];
			const r = compilar({ op: 'E', itens: [{ campo: chave, operador, valor }] }, campos);
			expect(r.sql).toBeTruthy();
		}
		const colunas = filtros.colunas();
		Object.values(colunas).forEach((c) => expect(Boolean(c.dado || c.sql)).toBe(true));
		expect(colunasGrid.colunasPadrao(colunas)).toEqual(expect.arrayContaining(['producao', 'produto', 'situacao', 'cod_barras', 'operacao', 'recurso', 'celula']));
	});

	test('filtro avançado inválido → 422', async () => {
		const r = await pedir(operacoesApontamento.lista, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } });
		expect(r.status).toBe(422);
		expect(() => compilar({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }, filtros.campos())).toThrow(ErroFiltro);
	});

	test('listagem sem a 400.01 → 403; com ela aplica a visibilidade (próprias OPs sem a 400.12) e conta', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '400.01');
		let r = await pedir(operacoesApontamento.lista, {});
		expect(r.status).toBe(403);
		helper.verificarPermissao.mockImplementation(async () => true);
		const visibilidade = require('../../utils/visibilidade_producao');
		visibilidade.condicao.mockResolvedValueOnce(' AND p.FILIAL IN (2) AND p.PRODUCAO_USUARIO_ID = 7');
		quando(/SELECT COUNT\(\*\) total FROM operacao_producao op/, [{ total: 3 }]);
		r = await pedir(operacoesApontamento.lista, { query: { somente_total: '1', situacao: 'pausada', etapa_atual: 'S', celula: '3' } });
		expect(r.body).toEqual({ total: 3 });
		expect(visibilidade.condicao).toHaveBeenCalledWith(expect.any(Object), 'p', { proprias: true });
		const sql = mockConsulta.mock.calls.map(([s]) => s.replace(/\s+/g, ' ')).find((s) => /COUNT\(\*\) total FROM operacao_producao/.test(s));
		expect(sql).toMatch(/p\.PRODUCAO_USUARIO_ID = 7/);
		expect(sql).toMatch(/op\.COD_CELULA_TER IN \(:celulas\)/);
	});

	test('filtros rápidos: situação, OP, produto, período e etapa atual', () => {
		const { where, repl } = operacoesApontamento.filtrosRapidos({ situacao: 'em_andamento,pausada', situacao_op: 'A', produto: '900', data_inicial: '2026-11-01', campo_data: 'inicio_real', pedido: '123' });
		expect(repl).toMatchObject({ situacoes: ['EM ANDAMENTO', 'PAUSADA'], situacaoOp: 'A', produto: 900, di: '2026-11-01', pedido: 123 });
		expect(where.join(' ')).toMatch(/a\.DATA_INICIO/);
	});
});
