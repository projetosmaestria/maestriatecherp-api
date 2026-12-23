/*
 * PPCP > Ajuste de empenho — serviço único services/ppcp/ajuste_empenho.js, rotas /ordens_producao/:id/empenho
 * (controllers/ppcp/ajuste_empenho.js), permissão 1038, trava da alteração da OP (services/ppcp/ordem_producao.js) e o
 * "Substituir componente" do painel (controllers/ppcp/operacoes.js). Sem banco: as consultas são respondidas por regras
 * (padrão do SQL → linhas) e as gravações ficam registradas para conferir. Dados fictícios.
 * Rodar: npx jest test/ppcp/ajuste_empenho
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
	if (opcoes.type === 'SELECT' || (/^SELECT|^SHOW/i.test(texto) && opcoes.type !== 'INSERT')) {
		const linhas = responder(texto, repl);
		return opcoes.type === 'SELECT' ? linhas : [linhas, linhas];
	}
	mockBanco.gravacoes.push({ sql: texto, repl });
	if (opcoes.type === 'INSERT') return [mockBanco.proximoId++, 1];
	return [[], { affectedRows: 1 }];
});

// Models carregados pelo controller de operações: qualquer método do model é um jest.fn (nenhum é usado nestes testes)
const mockModel = () => new Proxy({}, { get: (alvo, nome) => (alvo[nome] = alvo[nome] || jest.fn()) });
const mockConexao = () => ({ query: (...a) => mockConsulta(...a), transaction: jest.fn(async (fn) => fn({ id: 't' })), define: jest.fn(() => mockModel()) });
jest.mock('../../databases/sq_principal', () => mockConexao());
jest.mock('../../databases/sq_producao', () => mockConexao());
jest.mock('../../databases/sq_publico', () => mockConexao());
jest.mock('../../databases/sq_xlog', () => mockConexao());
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
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));
jest.mock('../../services/ppcp/roteiro', () => ({ ...jest.requireActual('../../services/ppcp/roteiro'), temColuna: jest.fn(async () => true) }));
jest.mock('../../services/estoque/lotes_consultas', () => ({ ...jest.requireActual('../../services/estoque/lotes_consultas'), saldosNoSetor: jest.fn(async () => []) }));
jest.mock('../../services/estoque/movimento', () => ({ movimentar: jest.fn(), gravarLotesEmpenho: jest.fn(async () => 0), ErroEstoque: class extends Error {} }));
jest.mock('../../controllers/geral/log_alteracao', () => ({ historicoAgrupado: jest.fn(async (req, res, partes) => res.json({ total: 0, data: [], partes })) }));

const fs = require('fs');
const path = require('path');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const visibilidade = require('../../utils/visibilidade_producao');
const lotesConsultas = require('../../services/estoque/lotes_consultas');
const estoque = require('../../services/estoque/movimento');
const logAlteracao = require('../../controllers/geral/log_alteracao');
const servico = require('../../services/ppcp/ajuste_empenho');
const controller = require('../../controllers/ppcp/ajuste_empenho');
const { exigir } = require('../../middlewares/permissao_ppcp');
const ordemProducao = require('../../services/ppcp/ordem_producao');
const operacoes = require('../../controllers/ppcp/operacoes');

function pedir(fn, req) {
	return new Promise((resolve, reject) => {
		const res = {
			statusCode: 200,
			status(c) { this.statusCode = c; return this; },
			json(b) { resolve({ status: this.statusCode, body: b }); return this; },
		};
		Promise.resolve(fn({ userId: 7, params: { id: 50 }, query: {}, body: {}, headers: {}, ...req }, res)).catch(reject);
	});
}

const quando = (padrao, resposta) => mockBanco.regras.unshift([padrao, resposta]);
const gravados = (padrao) => mockBanco.gravacoes.filter((g) => padrao.test(g.sql));

// OP 50 aberta (empresa 2, produto 900) com dois componentes: item 1 parafuso (setor 5), item 2 chapa com lote (setor 5)
const OP = { CODIGO: 50, PRODUTO: 900, QUANTIDADE: 10, SITUACAO: 'A', FILIAL: 2, LOTE_PRODUCAO: 0, LOTE: 'L-OP', COD_PRODUCAO: '0000050', INICIO: '2026-11-19 08:00', TERMINO: '', SETOR_ACABADO: 6 };
const componente = (extra = {}) => ({
	item: 1, produto: 77, descricao: 'Parafuso fictício', previsto: 20, utilizado: 0, perdido: 0, setor: 5, custo: 1.5, ultimo_valor: null, custo_medio: 1.5, ult_custo: 1.4,
	lote: '0', lote_serie: 'N', marca: 1, grupo: 3, unidade: 'UN', sigla_base: 'UN', item_unid: 1, fator_val: 1, fator_qtde: 1, ...extra,
});
const CHAPA = componente({ item: 2, produto: 88, descricao: 'Chapa fictícia', previsto: 4, lote_serie: 'S', custo: 30, grupo: 4 });
const PARAMETROS = { INFORMA_UTILIZADO_AJUSTE_EMPENH: 'N', LOTE_OBRIGATORIO: 'N', COD_PROD_PRODUCAO: 0, INDICE: 0 };

function padrao({ op = OP, componentes = [componente(), CHAPA], parametros = PARAMETROS } = {}) {
	quando(/FROM principal\.parametros/, [parametros]);
	quando(/DECIMAL_PROD_QTDE d FROM principal\.empresas/, [{ d: 3 }]);
	quando(/FROM producao\.producoes o WHERE o\.CODIGO = :id/, () => (op ? [op] : []));
	quando(/FROM producao\.ajuste_empenho a LEFT JOIN publico\.cad_prod p/, () => componentes);
	quando(/FROM principal\.setores s WHERE s\.CODIGO > 0 AND s\.ATIVO = 'S'/, [{ codigo: 5, nome: 'Almoxarifado', filial: 2 }, { codigo: 6, nome: 'Expedição', filial: 2 }]);
	quando(/SELECT CODIGO FROM principal\.setores WHERE CODIGO > 0/, [{ CODIGO: 5 }, { CODIGO: 6 }, { CODIGO: 9 }]);
	quando(/SELECT CODIGO codigo, TRIM\(NOME\) nome FROM principal\.setores WHERE CODIGO > 0 ORDER BY NOME/, [{ codigo: 5, nome: 'Almoxarifado' }, { codigo: 6, nome: 'Expedição' }, { codigo: 9, nome: 'Outro' }]);
	quando(/FROM principal\.prod_setor WHERE PRODUTO IN/, [{ produto: 77, setor: 5, estoque: 100 }, { produto: 88, setor: 5, estoque: 2 }]);
}

beforeEach(() => {
	jest.clearAllMocks();
	mockBanco.regras = [];
	mockBanco.gravacoes = [];
	mockBanco.proximoId = 500;
	helper.verificarPermissao.mockImplementation(async () => true);
	visibilidade.liberada.mockImplementation(async () => true);
	lotesConsultas.saldosNoSetor.mockImplementation(async () => []);
	padrao();
});

describe('leitura do empenho (GET /ordens_producao/:id/empenho)', () => {
	test('componentes por item com já baixado no apontamento, estoque no setor, aviso acima do estoque e lotes', async () => {
		padrao({ componentes: [componente({ utilizado: 18, perdido: 2 }), CHAPA] });
		quando(/COMPLEMENTO LIKE 'Perda no apontamento%' GROUP BY ITEM, PRODUTO/, [{ item: 1, produto: 77, quantidade: 2 }]);
		quando(/FROM principal\.lotes_series_empenho e LEFT JOIN publico\.lotes_series/, [{ item: '002', lote_serie_id: 31, lote: 'A1', serie: '', quantidade: 3, separada: 0, tipo: 1 }]);
		const r = await pedir(controller.ler, {});
		expect(r.status).toBe(200);
		const [parafuso, chapa] = r.body.componentes;
		expect(parafuso).toMatchObject({ item: 1, produto: 77, previsto: 20, utilizado: 18, perdido: 2, baixado_perda: 2, setor: 5, setor_nome: 'Almoxarifado', estoque_setor: 100, acima_estoque: false });
		expect(chapa).toMatchObject({ item: 2, lote_serie: true, lotes: [{ lote_serie_id: 31, lote: 'A1', quantidade: 3, tipo: 'U' }] });
		expect(r.body.somente_leitura).toBe(false);
		expect(r.body.parametros).toMatchObject({ decimais: 3, lote_obrigatorio: false });
	});

	test('OP encerrada abre só para leitura (decisão 5)', async () => {
		padrao({ op: { ...OP, SITUACAO: 'E' } });
		const r = await pedir(controller.ler, {});
		expect(r.status).toBe(200);
		expect(r.body.somente_leitura).toBe(true);
		expect(r.body.aviso_somente_leitura).toMatch(/estorne o encerramento/);
	});

	test('OP de empresa não liberada → 404, sem consultar o empenho', async () => {
		visibilidade.liberada.mockImplementation(async () => false);
		const r = await pedir(controller.ler, {});
		expect(r.status).toBe(404);
		expect(visibilidade.liberada).toHaveBeenCalledWith(expect.any(Object), 50, { proprias: true });
		expect(mockConsulta).not.toHaveBeenCalled();
	});
});

describe('gravar o ajuste (PUT /ordens_producao/:id/empenho)', () => {
	test('grava por OP + ITEM + PRODUTO, sem movimentar estoque, com auditoria por componente', async () => {
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 1, produto: 77, utilizado: 19, perdido: 1, setor: 5 }] } });
		expect(r.status).toBe(200);
		const upd = gravados(/UPDATE producao\.ajuste_empenho ae SET ae\.SETOR/);
		expect(upd).toHaveLength(1);
		expect(upd[0].sql).toMatch(/WHERE ae\.PRODUCAO = :id AND ae\.PRODUTO = :produto AND ae\.ITEM = :item/);
		expect(upd[0].repl).toMatchObject({ id: 50, item: 1, produto: 77, utilizado: 19, perdido: 1, setor: 5 });
		expect(estoque.movimentar).not.toHaveBeenCalled();
		expect(gravados(/prod_setor|mvto_produtos/).filter((g) => /^(INSERT|UPDATE|DELETE)/.test(g.sql) && !/ajuste_empenho/.test(g.sql))).toHaveLength(0);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({
			tabela: 'ajuste_empenho', entidade: 'Ajuste de empenho', registroId: 50, acao: 'A',
			antes: expect.objectContaining({ utilizado: 0, perdido: 0 }), depois: expect.objectContaining({ utilizado: 19, perdido: 1 }), rotulos: expect.objectContaining({ utilizado: 'Utilizado' }),
		}));
	});

	test('perdido menor que o já baixado no apontamento → 422, nada gravado (decisão 4)', async () => {
		quando(/COMPLEMENTO LIKE 'Perda no apontamento%' GROUP BY ITEM, PRODUTO/, [{ item: 1, produto: 77, quantidade: 3 }]);
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 1, produto: 77, utilizado: 10, perdido: 1 }] } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch(/já baixado como perda no apontamento \(3\)/);
		expect(mockBanco.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('422 lista todos os problemas: componente de outra OP, quantidade negativa, casas decimais', async () => {
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 9, produto: 1 }, { item: 1, produto: 77, utilizado: -1 }, { item: 2, produto: 88, utilizado: 1.12345 }] } });
		expect(r.status).toBe(422);
		expect(r.body.erros).toHaveLength(3);
		expect(mockBanco.gravacoes).toHaveLength(0);
	});

	test('OP encerrada → 409 e nada gravado', async () => {
		padrao({ op: { ...OP, SITUACAO: 'E' } });
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 1, produto: 77, utilizado: 1 }] } });
		expect(r.status).toBe(409);
		expect(mockBanco.gravacoes).toHaveLength(0);
	});

	test('OP de empresa não liberada → 404 e nada gravado', async () => {
		visibilidade.liberada.mockImplementation(async () => false);
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 1, produto: 77, utilizado: 1 }] } });
		expect(r.status).toBe(404);
		expect(mockBanco.gravacoes).toHaveLength(0);
	});

	test('setor trocado precisa ser do usuário (setores_vendedor) → 422', async () => {
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 1, produto: 77, utilizado: 1, setor: 9 }] } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch(/não tem acesso ao setor/);
		expect(mockBanco.gravacoes).toHaveLength(0);
	});

	test('utilizado + perdido acima do estoque do setor: grava e só avisa (decisão 3)', async () => {
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 1, produto: 77, utilizado: 150, perdido: 0 }] } });
		expect(r.status).toBe(200);
		expect(r.body.avisos.join(' ')).toMatch(/maior que o estoque do setor 5 \(100\)/);
		expect(gravados(/UPDATE producao\.ajuste_empenho ae/)).toHaveLength(1);
	});

	test('"Quantidade utilizada obrigatória" é aviso no ajuste e bloqueio no encerramento (decisão 10)', async () => {
		padrao({ parametros: { ...PARAMETROS, INFORMA_UTILIZADO_AJUSTE_EMPENH: 'S' } });
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 1, produto: 77, utilizado: 5 }] } });
		expect(r.status).toBe(200);
		expect(r.body.avisos.join(' ')).toMatch(/todos os componentes/);
		const p = { informaTodos: true };
		expect(() => servico.ajusteValidado([componente({ utilizado: 5 }), CHAPA], null, p, new Set([5]), { modo: 'encerrar' })).toThrow(/Para encerrar, informe a quantidade utilizada de todos/);
	});
});

describe('lotes do componente (decisões 8, 9 e B)', () => {
	const SALDOS = [{ id: 31, lote: 'A1', serie: '', saldo: 3 }, { id: 32, lote: 'A2', serie: '', saldo: 10 }];

	test('"Lote obrigatório": componente com lote, utilizado e sem lotes → 422 lotes_pendentes, nada gravado', async () => {
		padrao({ parametros: { ...PARAMETROS, LOTE_OBRIGATORIO: 'S' } });
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 2, produto: 88, utilizado: 4 }] } });
		expect(r.status).toBe(422);
		expect(r.body.lotes_pendentes).toBe(true);
		expect(r.body.message).toMatch(/Lote\/série obrigatório/);
		expect(mockBanco.gravacoes).toHaveLength(0);
	});

	test('lotes com saldo no setor somando utilizado + perdido: grava lotes_series_empenho (TIPO 1/2, ITEM em 3 dígitos)', async () => {
		padrao({ parametros: { ...PARAMETROS, LOTE_OBRIGATORIO: 'S' } });
		lotesConsultas.saldosNoSetor.mockImplementation(async () => SALDOS);
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 2, produto: 88, utilizado: 4, perdido: 1, lotes: [{ lote_serie_id: 31, quantidade: 3 }, { lote_serie_id: 32, quantidade: 2, tipo: 'P' }] }] } });
		expect(r.status).toBe(200);
		expect(lotesConsultas.saldosNoSetor).toHaveBeenCalledWith(88, 5, expect.anything(), { producao: 50, item: 2 });
		// Pela rotina única de estoque (lotes_series_empenho só é gravada em services/estoque/lotes.js)
		expect(estoque.gravarLotesEmpenho).toHaveBeenCalledWith({ producao: 50, item: 2, lotes: [{ lote_serie: 31, quantidade: 3, tipo: 'U' }, { lote_serie: 32, quantidade: 2, tipo: 'P' }] },
			{ transaction: expect.anything() });
		expect(estoque.movimentar).not.toHaveBeenCalled();
	});

	test('rotina de lotes: apaga os do item e regrava com ITEM em 3 dígitos, TIPO 1 utilizado e 2 perdido', async () => {
		const lotes = jest.requireActual('../../services/estoque/lotes');
		const sqls = [];
		const amb = { PRI: 'teste_principal', exec: jest.fn(async (sql, r) => { sqls.push({ sql: sql.replace(/\s+/g, ' ').trim(), r }); return []; }) };
		await lotes.gravarEmpenho(amb, { producao: 50, item: 2, lotes: [{ lote_serie: 31, quantidade: 3, tipo: 'U' }, { lote_serie: 32, quantidade: 2, tipo: 'P' }] });
		expect(sqls[0].sql).toMatch(/^DELETE FROM teste_principal\.lotes_series_empenho WHERE LIG_ID_PRODUCAO = :producao AND TRIM\(ITEM\) \+ 0 = :item/);
		expect(sqls.slice(1).map((x) => x.r)).toEqual([
			{ producao: 50, item: '002', sequencia: 1, lote: 31, quantidade: 3, tipo: 1 },
			{ producao: 50, item: '002', sequencia: 2, lote: 32, quantidade: 2, tipo: 2 },
		]);
	});

	test('lote sem saldo no setor e soma diferente → 422', async () => {
		lotesConsultas.saldosNoSetor.mockImplementation(async () => SALDOS);
		let r = await pedir(controller.gravar, { body: { componentes: [{ item: 2, produto: 88, utilizado: 4, lotes: [{ lote_serie_id: 99, quantidade: 4 }] }] } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch(/não tem saldo no setor 5/);
		r = await pedir(controller.gravar, { body: { componentes: [{ item: 2, produto: 88, utilizado: 4, lotes: [{ lote_serie_id: 32, quantidade: 1 }] }] } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch(/precisa ser igual ao utilizado \+ perdido \(4\)/);
		expect(mockBanco.gravacoes).toHaveLength(0);
	});

	test('lote acima do saldo do setor grava com aviso; componente sem lote com lotes → 422', async () => {
		lotesConsultas.saldosNoSetor.mockImplementation(async () => SALDOS);
		const ok = await pedir(controller.gravar, { body: { componentes: [{ item: 2, produto: 88, utilizado: 4, lotes: [{ lote_serie_id: 31, quantidade: 4 }] }] } });
		expect(ok.status).toBe(200);
		expect(ok.body.avisos.join(' ')).toMatch(/tem só 3 no setor/);
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 1, produto: 77, utilizado: 1, lotes: [{ lote_serie_id: 31, quantidade: 1 }] }] } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch(/não controla lote/);
	});

	test('sem "Lote obrigatório", lote em branco grava com aviso (o encerramento escolhe os mais antigos)', async () => {
		const r = await pedir(controller.gravar, { body: { componentes: [{ item: 2, produto: 88, utilizado: 4 }] } });
		expect(r.status).toBe(200);
		expect(r.body.avisos.join(' ')).toMatch(/serão escolhidos no encerramento/);
	});
});

describe('incluir, trocar e excluir componente (decisão 6)', () => {
	const NOVO = { codigo: 99, descricao: 'Arruela fictícia', ativo: 'S', grupo: 3, lote_serie: 'N', custo: 0.25, sigla: 'UN', fracionavel: 'S' };

	test('incluir: ITEM = máximo + 1, custo médio atual (× índice se indexado), setor do usuário; auditoria I', async () => {
		padrao({ parametros: { ...PARAMETROS, INDICE: 2 } });
		quando(/FROM publico\.cad_prod p LEFT JOIN publico\.unid_prod u .* WHERE p\.CODIGO = :codigo LIMIT 1/, (repl) => (repl.codigo === 99 ? [{ ...NOVO, custo: 0.5 }] : []));
		quando(/SELECT CODIGO, COALESCE\(ATIVO, 'S'\) ATIVO FROM principal\.setores WHERE CODIGO = :s/, [{ CODIGO: 5, ATIVO: 'S' }]);
		const r = await pedir(controller.incluirComponente, { body: { produto: 99, quantidade: 8, setor: 5 } });
		expect(r.status).toBe(201);
		expect(r.body.item).toBe(3);
		const ins = gravados(/INSERT INTO producao\.ajuste_empenho/)[0];
		expect(ins.repl).toMatchObject({ id: 50, produto: 99, item: 3, custo: 0.5, quantidade: 8, setor: 5 });
		expect(mockConsulta.mock.calls.find(([sql]) => /IF\(p\.INDEXADO = 'S' AND :indice > 0, p\.CUSTO_MEDIO \* :indice/.test(sql))[1].replacements.indice).toBe(2);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ tabela: 'ajuste_empenho', acao: 'I', registroId: 50 }));
	});

	test('incluir: 422 lista todos os problemas (produto repetido, sem setor, quantidade zero)', async () => {
		quando(/FROM publico\.cad_prod p LEFT JOIN publico\.unid_prod u .* WHERE p\.CODIGO = :codigo LIMIT 1/, [{ ...NOVO, codigo: 77, descricao: 'Parafuso fictício' }]);
		const r = await pedir(controller.incluirComponente, { body: { produto: 77, quantidade: 0 } });
		expect(r.status).toBe(422);
		expect(r.body.erros).toEqual(expect.arrayContaining([expect.stringMatching(/já é o componente do item 1/), expect.stringMatching(/quantidade prevista/), expect.stringMatching(/Informe o setor/)]));
		expect(mockBanco.gravacoes).toHaveLength(0);
	});

	test('excluir componente com baixa, perda registrada ou lote separado → 409 dizendo o que usa, nada apagado', async () => {
		quando(/\) baixas, \(SELECT COUNT\(\*\) FROM producao\.apon_perda/, [{ baixas: 1, perdas: 2, separados: 0 }]);
		const r = await pedir(controller.excluirComponente, { params: { id: 50, item: 1 } });
		expect(r.status).toBe(409);
		expect(r.body.message).toMatch(/1 baixa\(s\) de estoque.*2 perda\(s\) registrada/);
		expect(r.body.vinculos).toHaveLength(2);
		expect(mockBanco.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('excluir componente livre: apaga a linha e os lotes do item, auditoria E depois de dar certo', async () => {
		quando(/\) baixas, \(SELECT COUNT\(\*\) FROM producao\.apon_perda/, [{ baixas: 0, perdas: 0, separados: 0 }]);
		const r = await pedir(controller.excluirComponente, { params: { id: 50, item: 2 } });
		expect(r.status).toBe(200);
		expect(gravados(/DELETE FROM producao\.ajuste_empenho WHERE PRODUCAO = :id AND ITEM = :item AND PRODUTO = :produto/)[0].repl).toMatchObject({ id: 50, item: 2, produto: 88 });
		expect(estoque.gravarLotesEmpenho).toHaveBeenCalledWith({ producao: 50, item: 2, lotes: [] }, expect.anything());
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ acao: 'E', antes: expect.objectContaining({ produto: '88 - Chapa fictícia' }) }));
	});

	test('não exclui o último componente (422)', async () => {
		padrao({ componentes: [componente()] });
		quando(/\) baixas, \(SELECT COUNT\(\*\) FROM producao\.apon_perda/, [{ baixas: 0, perdas: 0, separados: 0 }]);
		const r = await pedir(controller.excluirComponente, { params: { id: 50, item: 1 } });
		expect(r.status).toBe(422);
	});

	test('trocar o produto com perda registrada → 409; sem vínculo, troca no mesmo ITEM com custo atual e zera utilizado/perdido/lotes', async () => {
		quando(/FROM publico\.cad_prod p LEFT JOIN publico\.unid_prod u .* WHERE p\.CODIGO = :codigo LIMIT 1/, [NOVO]);
		quando(/\) baixas, \(SELECT COUNT\(\*\) FROM producao\.apon_perda/, [{ baixas: 0, perdas: 1, separados: 0 }]);
		let r = await pedir(controller.trocarComponente, { params: { id: 50, item: 1 }, body: { produto: 99 } });
		expect(r.status).toBe(409);
		expect(mockBanco.gravacoes).toHaveLength(0);
		quando(/\) baixas, \(SELECT COUNT\(\*\) FROM producao\.apon_perda/, [{ baixas: 0, perdas: 0, separados: 0 }]);
		r = await pedir(controller.trocarComponente, { params: { id: 50, item: 1 }, body: { produto: 99 } });
		expect(r.status).toBe(200);
		const upd = gravados(/UPDATE producao\.ajuste_empenho SET PRODUTO = :novo/)[0];
		expect(upd.sql).toMatch(/UTILIZADO = 0, PERDIDO = 0, ULTIMO_VALOR = NULL WHERE PRODUCAO = :id AND ITEM = :item AND PRODUTO = :produto/);
		expect(upd.repl).toMatchObject({ novo: 99, custo: 0.25, quantidade: 20, setor: 5, item: 1, produto: 77 });
		expect(estoque.gravarLotesEmpenho).toHaveBeenCalledWith({ producao: 50, item: 1, lotes: [] }, expect.anything());
	});
});

describe('perdas (apon_perda com o significado do desktop, decisões 12 e 13)', () => {
	test('registrar: PRODUTO_ORIGINAL = componente, PRODUTO_PERDA = destino, lote sem espaços, sem estoque; perdido do componente opcional', async () => {
		quando(/FROM publico\.cad_prod WHERE CODIGO = :c/, [{ codigo: 4321, descricao: 'Sucata fictícia', ativo: 'S' }]);
		quando(/FROM producao\.motivo_perda WHERE CODIGO = :m/, [{ codigo: 3, descricao: 'Quebra', ativo: 'S' }]);
		quando(/COALESCE\(MAX\(ITEM\), 0\) \+ 1 item FROM producao\.apon_perda/, [{ item: 4 }]);
		const r = await pedir(controller.registrarPerda, { body: { item: 1, produto_destino: 4321, motivo: 3, quantidade: 2, lote: '  L9  ', perdido_componente: 2 } });
		expect(r.status).toBe(201);
		const ins = gravados(/INSERT INTO producao\.apon_perda/)[0];
		expect(ins.repl).toMatchObject({ ITEM: 4, PRODUCAO: 50, PRODUTO_ORIGINAL: 77, PRODUTO_PERDA: 4321, QTDE: 2, LOTE: 'L9', MOTIVO: 3, SETOR: 5, USUARIO_ID: 7 });
		expect(ins.sql).not.toMatch(/MVTO_ID|OPERACAO_PRODUCAO_ID/);
		expect(estoque.movimentar).not.toHaveBeenCalled();
		expect(gravados(/UPDATE producao\.ajuste_empenho ae SET/)[0].repl).toMatchObject({ item: 1, perdido: 2 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ tabela: 'apon_perda', acao: 'I', registroId: 50 }));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ tabela: 'ajuste_empenho', acao: 'A' }));
	});

	test('registrar: 422 com a lista (sem componente, sem motivo, quantidade zero)', async () => {
		const r = await pedir(controller.registrarPerda, { body: { item: 9, quantidade: 0 } });
		expect(r.status).toBe(422);
		expect(r.body.erros.length).toBeGreaterThanOrEqual(3);
		expect(mockBanco.gravacoes).toHaveLength(0);
	});

	test('remover perda apontada (baixada no apontamento) → 409; perda do ajuste sai e é auditada', async () => {
		quando(/FROM producao\.apon_perda ap LEFT JOIN publico\.cad_prod po/, [
			{ item: 1, produto: 77, descricao: 'Parafuso fictício', destino: 77, quantidade: 1, motivo: 3, mvto: 9001, operacao: 21 },
			{ item: 2, produto: 77, descricao: 'Parafuso fictício', destino: 4321, destino_descricao: 'Sucata fictícia', quantidade: 2, motivo: 3, mvto: null, operacao: null },
		]);
		let r = await pedir(controller.removerPerda, { params: { id: 50, item: 1 } });
		expect(r.status).toBe(409);
		expect(r.body.message).toMatch(/exclua o apontamento/);
		expect(mockBanco.gravacoes).toHaveLength(0);
		r = await pedir(controller.removerPerda, { params: { id: 50, item: 2 } });
		expect(r.status).toBe(200);
		expect(gravados(/DELETE FROM producao\.apon_perda WHERE PRODUCAO = :id AND ITEM = :item/)[0].repl).toEqual({ id: 50, item: 2 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ tabela: 'apon_perda', acao: 'E' }));
	});
});

describe('histórico agrupado (GET /ordens_producao/:id/empenho/historico)', () => {
	test('componentes, perdas e a própria OP, pelo código da OP', async () => {
		const r = await pedir(controller.historico, {});
		expect(r.status).toBe(200);
		expect(logAlteracao.historicoAgrupado).toHaveBeenCalledWith(expect.any(Object), expect.any(Object), [
			{ tabela: 'ajuste_empenho', parte: 'Componente', ids: ['50'] },
			{ tabela: 'apon_perda', parte: 'Perda', ids: ['50'] },
			{ tabela: 'producoes', parte: 'Ordem de produção', ids: ['50'] },
		]);
	});

	test('OP não visível → 404 sem consultar o log', async () => {
		visibilidade.liberada.mockImplementation(async () => false);
		const r = await pedir(controller.historico, {});
		expect(r.status).toBe(404);
		expect(logAlteracao.historicoAgrupado).not.toHaveBeenCalled();
	});
});

describe('permissões (1038)', () => {
	test('cada rota usa a função certa da 1038', () => {
		const fonte = fs.readFileSync(path.join(__dirname, '..', '..', 'routes', 'ppcp', 'ordens_producao.js'), 'utf8');
		const rotas = [...fonte.matchAll(/router\.(get|put|post|delete)\('(\/:id\/empenho[^']*)', verificarjwt, exigir\('([\d.]+)'\)/g)].map((m) => `${m[1].toUpperCase()} ${m[2]} ${m[3]}`);
		expect(rotas).toEqual([
			'GET /:id/empenho 1038.01', 'GET /:id/empenho/historico 1038.01', 'GET /:id/empenho/componentes/:item/lotes 1038.01',
			'PUT /:id/empenho 1038.02', 'POST /:id/empenho/componentes 1038.03', 'PUT /:id/empenho/componentes/:item 1038.03',
			'DELETE /:id/empenho/componentes/:item 1038.03', 'POST /:id/empenho/perdas 1038.04', 'DELETE /:id/empenho/perdas/:item 1038.04',
		]);
	});

	test.each([['1038.01', /consultar o ajuste de empenho/], ['1038.02', /gravar o ajuste de empenho/], ['1038.03', /incluir, trocar ou excluir componentes/], ['1038.04', /registrar ou remover perdas/]])(
		'sem a %s → 403 com o caminho da liberação e sem chegar ao controller', async (codigo, texto) => {
			helper.verificarPermissao.mockImplementation(async () => false);
			const proximo = jest.fn();
			const r = await new Promise((resolve) => {
				const res = { status(c) { this.c = c; return this; }, json(b) { resolve({ status: this.c, body: b }); } };
				exigir(codigo)({ userId: 3 }, res, proximo);
			});
			expect(r.status).toBe(403);
			expect(r.body.message).toMatch(texto);
			expect(r.body.message).toContain(`Aba PPCP &gt; Cadastro &gt; 1038 - Ajuste de empenho &gt; Marcar`);
			expect(r.body.message).toContain(`(${codigo})`);
			expect(proximo).not.toHaveBeenCalled();
		});
});

describe('trava da alteração da OP (decisão 7)', () => {
	function regrasOp(ajustado) {
		quando(/FROM producoes WHERE CODIGO = :id$/, [{ codigo: 50, produto: 900, quantidade: 10, situacao: 'A', filial: 2, cod_producao: '0000050', inicio: '2026-11-19 08:00:00', previsao: null, setor_acabado: 6, responsavel: 7, lote: '', observacoes: '', urgente: 'N', lote_producao: 0 }]);
		quando(/FROM ajuste_empenho WHERE PRODUCAO = :id ORDER BY ITEM, PRODUTO/, [{ produto: 77, item: 1, quantidade: 20, setor: 5, custo: 1.5 }]);
		quando(/\) separado, /, [{ apontamentos: 0, antigos: 0, movimentos: 0, separado: 0, ajustado }]);
	}

	test('a consulta da trava conta utilizado/perdido, ULTIMO_VALOR, item 0, lotes, perdas e alterações pela tela', () => {
		const sql = servico.sqlAjusteGravado().replace(/\s+/g, ' ');
		expect(sql).toMatch(/a\.UTILIZADO <> 0 OR a\.PERDIDO <> 0 OR a\.ULTIMO_VALOR IS NOT NULL OR a\.ITEM = 0/);
		expect(sql).toMatch(/lotes_series_empenho l WHERE l\.LIG_ID_PRODUCAO = :id/);
		expect(sql).toMatch(/apon_perda ap WHERE ap\.PRODUCAO = :id/);
		expect(sql).toMatch(/log_alteracao g WHERE g\.TABELA = 'ajuste_empenho'/);
	});

	test('com ajuste gravado: trava entra e a alteração não apaga nem recria o empenho', async () => {
		regrasOp(1);
		const atual = await ordemProducao.lerAtual(50, { id: 't' });
		expect(atual.travas).toContain('tem ajuste de empenho gravado (PPCP > Ajuste de empenho)');
		// validar(): componentes e quantidade não podem mudar
		const dados = {
			atual, parametros: { repetir: 'S', setorAcabado: 6, codProdProducao: 0, contrLoteSerie: 'L', indice: 0 },
			produto: { codigo: 900, descricao: 'Produto fictício', ativo: 'S', unidade: 'UN', fracionavel: 'S', serie: 'N' },
			empresa: { filial: 2, decimais: 3 }, empresaLiberada: true, filialPadrao: 2, decimais: 3, roteiro: { codigo: 13, setor: 5 }, erroRoteiro: '', roteiros: [], etapas: new Map(), etapasRoteiro: [],
			estrutura: [], componentes: new Map([[77, { codigo: 77, descricao: 'Parafuso fictício', ativo: 'S', custo: 1.5, serie: 'N' }], [99, { codigo: 99, descricao: 'Arruela fictícia', ativo: 'S', custo: 1, serie: 'N' }]]),
			setores: new Set([5]), recursos: new Set(), celulas: new Set(), ferramentas: new Set(), conjuntos: new Set(), pedidos: new Map(), usuario: 7, pode400_12: false,
			responsavel: null, codigoEmUso: false, referencia: null,
		};
		const r = ordemProducao.validar(ordemProducao.normalizarEntrada({ quantidade: 12, componentes: [{ produto: 99, quantidade: 1, setor: 5 }] }), dados, { edicao: true });
		expect(r.conflitos).toEqual(expect.arrayContaining([expect.stringMatching(/quantidade não pode mudar: a ordem tem ajuste de empenho gravado/), expect.stringMatching(/componentes não podem mudar/)]));
		// alterar(): com a trava, nada em ajuste_empenho é apagado
		mockBanco.gravacoes = [];
		await ordemProducao.alterar(50, { ...r.plano, operacoes: [], pedidos: [], dados: { ...dados, atual } }, { transaction: { id: 't' } });
		expect(gravados(/DELETE FROM ajuste_empenho/)).toHaveLength(0);
		expect(gravados(/INSERT INTO ajuste_empenho/)).toHaveLength(0);
	});

	test('sem ajuste gravado: sem trava (a alteração continua recriando o plano de componentes)', async () => {
		regrasOp(0);
		const atual = await ordemProducao.lerAtual(50, { id: 't' });
		expect(atual.travas).toEqual([]);
	});
});

describe('substituir componente do painel de operações pelo serviço (decisão 14)', () => {
	test('troca no item e setor do empenho, mesmo grupo, transação e auditoria', async () => {
		quando(/SELECT op\.PRODUCAO, p\.PRODUTO FROM operacao_producao op/, [{ PRODUCAO: 50, PRODUTO: 900 }]);
		quando(/FROM publico\.cad_prod p LEFT JOIN publico\.unid_prod u .* WHERE p\.CODIGO = :codigo LIMIT 1/, [{ codigo: 99, descricao: 'Arruela fictícia', ativo: 'S', grupo: 3, lote_serie: 'N', custo: 0.25, sigla: 'UN', fracionavel: 'S' }]);
		quando(/\) baixas, \(SELECT COUNT\(\*\) FROM producao\.apon_perda/, [{ baixas: 0, perdas: 0, separados: 0 }]);
		const r = await pedir(operacoes.substituirProduto, { body: { opId: 21, produtoOriginalId: 77, produtoNovoId: 99 } });
		expect(r.status).toBe(200);
		expect(r.body.success).toBe(true);
		const upd = gravados(/UPDATE producao\.ajuste_empenho SET PRODUTO = :novo/)[0];
		expect(upd.repl).toMatchObject({ novo: 99, item: 1, produto: 77, setor: 5 });
		expect(gravados(/UPDATE principal\.prod_movint pm/)).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ tabela: 'ajuste_empenho', registroId: 50, acao: 'A' }));
	});

	test('produto de outro grupo → 422 e nada gravado; produto da própria OP → 422', async () => {
		quando(/SELECT op\.PRODUCAO, p\.PRODUTO FROM operacao_producao op/, [{ PRODUCAO: 50, PRODUTO: 900 }]);
		quando(/FROM publico\.cad_prod p LEFT JOIN publico\.unid_prod u .* WHERE p\.CODIGO = :codigo LIMIT 1/, [{ codigo: 99, descricao: 'Arruela fictícia', ativo: 'S', grupo: 8, lote_serie: 'N', custo: 0.25 }]);
		let r = await pedir(operacoes.substituirProduto, { body: { opId: 21, produtoOriginalId: 77, produtoNovoId: 99 } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch(/mesmo grupo/);
		r = await pedir(operacoes.substituirProduto, { body: { opId: 21, produtoOriginalId: 900, produtoNovoId: 99 } });
		expect(r.status).toBe(422);
		expect(mockBanco.gravacoes).toHaveLength(0);
	});
});

describe('encerramento usa o serviço', () => {
	test('custo do acabado por utilizado + perdido (decisão 11) e gravação do ajuste pelo serviço', () => {
		const fonte = fs.readFileSync(path.join(__dirname, '..', '..', 'controllers', 'ppcp', 'ordens_producao_encerramento.js'), 'utf8');
		expect(fonte).toMatch(/SUM\(pp\.CUSTO \* \(pp\.UTILIZADO \+ pp\.PERDIDO\)\)/);
		expect(fonte).not.toMatch(/pp\.QUANTIDADE \+ pp\.PERDIDO/);
		expect(fonte).toMatch(/ajusteEmpenho\.gravarLinha\(id, a, t\)/);
		expect(fonte).not.toMatch(/UPDATE \$\{PROD\(\)\}\.ajuste_empenho/);
	});

	test('validação do encerramento: perdido abaixo do já baixado → 422', () => {
		const baixadas = new Map([['1:77', 3]]);
		expect(() => servico.ajusteValidado([componente({ utilizado: 5, perdido: 1 })], null, { informaTodos: false }, new Set([5]), { modo: 'encerrar', baixadas })).toThrow(/já baixado como perda/);
	});
});
