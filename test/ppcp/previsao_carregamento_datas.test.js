// PPCP > Previsão de carregamento: edição do survey e da data programada na grid e o histórico simplificado
// (prazo original, quantas vezes mudou, por quem). Banco, log e permissões simulados.
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn() }));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ' AND o.FILIAL IN (1)') }));
jest.mock('../../controllers/geral/projeto_filtros', () => ({ temDatasImplantacao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));
const db = require('../../databases/sq_producao');
const xlog = require('../../databases/sq_xlog');
const auditoria = require('../../utils/auditoria');
const helper = require('../../utils/helper.util');
const datas = require('../../controllers/ppcp/previsao_carregamento_datas');

function resposta() {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
}
const PEDIDO = { pedido: 7, pedido_numero: 'P-7', filial: 1, projeto_id: 5, projeto: 'Obra' };
const op = (codigo, situacao, previsao) => ({ op: codigo, situacao, previsao });
const log = (registro, dataHora, apelido, campo, de, para, usuario = 1) => ({
	id: 1, data_hora: dataHora, usuario_id: usuario, apelido, registro: String(registro), alteracoes: JSON.stringify([{ campo, rotulo: 'x', de, para }]),
});

beforeEach(() => {
	db.query.mockReset();
	xlog.query.mockReset();
	xlog.query.mockResolvedValue([]);
	auditoria.registrar.mockClear();
	helper.verificarPermissao.mockReset();
	helper.verificarPermissao.mockResolvedValue(true);
});

describe('Data programada: gravação', () => {
	test('sem a 424.03: 403 com o caminho da permissão e nada é lido nem gravado', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await datas.dataProgramada({ body: { pedido: 7, produto: 10, data: '2026-11-20' } }, res);
		expect(helper.verificarPermissao).toHaveBeenCalledWith('424.03', undefined);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(res.json.mock.calls[0][0].message).toContain('424 - Ordem de Produção');
		expect(db.query).not.toHaveBeenCalled();
	});

	test('pedido de empresa não liberada (ou sem OP): 404', async () => {
		db.query.mockResolvedValueOnce([]);
		const res = resposta();
		await datas.dataProgramada({ body: { pedido: 7, produto: 10, data: '2026-11-20' } }, res);
		expect(res.status).toHaveBeenCalledWith(404);
		expect(db.query.mock.calls[0][0]).toContain('AND o.FILIAL IN (1)');
	});

	test('OP encerrada: 422 e nada é gravado', async () => {
		db.query.mockResolvedValueOnce([PEDIDO]).mockResolvedValueOnce([op(11, 'A', '2026-11-10'), op(12, 'E', '2026-11-12')]);
		const res = resposta();
		await datas.dataProgramada({ body: { pedido: 7, produto: 10, data: '2026-11-20' } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0]).toMatchObject({ encerradas: [12] });
		expect(res.json.mock.calls[0][0].message).toContain('A OP 12 está encerrada');
		expect(db.query).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('item sem OP e data inválida: 422', async () => {
		let res = resposta();
		await datas.dataProgramada({ body: { pedido: 7, produto: 10, data: '20/11/2026' } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		db.query.mockResolvedValueOnce([PEDIDO]).mockResolvedValueOnce([]);
		res = resposta();
		await datas.dataProgramada({ body: { pedido: 7, produto: 10, data: '2026-11-20' } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0].message).toContain('não tem ordem de produção');
	});

	test('grava a previsão das OPs que mudam (mantendo a hora) e um log por OP', async () => {
		db.query.mockResolvedValueOnce([PEDIDO]).mockResolvedValueOnce([op(11, 'A', '2026-11-10'), op(12, 'A', '2026-11-20')]).mockResolvedValueOnce([]);
		const res = resposta();
		await datas.dataProgramada({ body: { pedido: 7, produto: 10, data: '2026-11-20' } }, res);
		expect(res.json.mock.calls[0][0]).toMatchObject({ alteradas: [11], ops: [11, 12], data_programada: '2026-11-20' });
		const [sql, opcoes] = db.query.mock.calls[2];
		expect(sql).toContain('TIMESTAMP(:data, IF(PREVISAO > \'1900-01-01\', TIME(PREVISAO)');
		expect(sql).toContain("SITUACAO <> 'E'");
		expect(opcoes.replacements).toEqual({ data: '2026-11-20', ops: [11] });
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({
			tabela: 'producoes', registroId: 11, acao: 'A', antes: { previsao: '10/11/2026' }, depois: { previsao: '20/11/2026' },
			rotulos: { previsao: 'Data programada (previsão da OP)' },
		});
	});
});

describe('Survey: gravação', () => {
	test('sem a 1023.03: 403 com o caminho de Projetos (obras)', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await datas.survey({ body: { pedido: 7, data: '2026-11-20' } }, res);
		expect(helper.verificarPermissao).toHaveBeenCalledWith('1023.03', undefined);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(res.json.mock.calls[0][0].message).toContain('1023 - Projetos (obras)');
	});

	test('pedido sem projeto: 422 pedindo para vincular um projeto', async () => {
		db.query.mockResolvedValueOnce([{ ...PEDIDO, projeto_id: null, projeto: null }]);
		const res = resposta();
		await datas.survey({ body: { pedido: 7, data: '2026-11-20' } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0].message).toContain('vincule um projeto ao pedido');
	});

	test('pedido de empresa não liberada: 404', async () => {
		db.query.mockResolvedValueOnce([]);
		const res = resposta();
		await datas.survey({ body: { pedido: 7, data: '2026-11-20' } }, res);
		expect(res.status).toHaveBeenCalledWith(404);
	});

	test('grava DATA_SURVEY do projeto e o log com o rótulo do cadastro de projetos', async () => {
		db.query.mockResolvedValueOnce([PEDIDO]).mockResolvedValueOnce([{ data_survey: null }]).mockResolvedValueOnce([]);
		const res = resposta();
		await datas.survey({ body: { pedido: 7, data: '2026-11-20' } }, res);
		expect(res.json.mock.calls[0][0]).toMatchObject({ projeto_id: 5, data_survey: '2026-11-20', alterado: true });
		expect(db.query.mock.calls[2][0]).toContain('SET DATA_SURVEY = :data WHERE ID_PROJETO = :projeto');
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({
			tabela: 'projeto', registroId: 5, antes: { data_survey: '' }, depois: { data_survey: '20/11/2026' }, rotulos: { data_survey: 'Survey' },
		});
	});

	test('data vazia limpa o survey', async () => {
		db.query.mockResolvedValueOnce([PEDIDO]).mockResolvedValueOnce([{ data_survey: '2026-11-05' }]).mockResolvedValueOnce([]);
		const res = resposta();
		await datas.survey({ body: { pedido: 7, data: '' } }, res);
		expect(db.query.mock.calls[2][1].replacements).toEqual({ data: null, projeto: 5 });
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ antes: { data_survey: '05/11/2026' }, depois: { data_survey: '' } });
	});

	test('mesma data: não grava nem gera log', async () => {
		db.query.mockResolvedValueOnce([PEDIDO]).mockResolvedValueOnce([{ data_survey: '2026-11-20' }]);
		const res = resposta();
		await datas.survey({ body: { pedido: 7, data: '2026-11-20' } }, res);
		expect(res.json.mock.calls[0][0].alterado).toBe(false);
		expect(db.query).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

describe('Histórico simplificado', () => {
	test('data programada: prazo original, vezes (um salvamento com várias OPs conta uma vez) e lista mais recente primeiro', async () => {
		db.query.mockResolvedValueOnce([PEDIDO]).mockResolvedValueOnce([op(11, 'A', '2026-11-25'), op(12, 'A', '2026-11-25')]);
		xlog.query.mockResolvedValueOnce([
			log(11, '2026-11-01 09:00:00', 'ANA', 'previsao', '10/11/2026', '15/11/2026'),
			log(12, '2026-11-01 09:00:00', 'ANA', 'previsao', '12/11/2026', '15/11/2026'),
			log(11, '2026-11-03 14:30:00', 'BRUNO', 'previsao', '15/11/2026', '25/11/2026', 2),
			log(12, '2026-11-03 14:30:00', 'BRUNO', 'previsao', '15/11/2026', '25/11/2026', 2),
		]);
		const res = resposta();
		await datas.historico({ query: { campo: 'programada', pedido: '7', produto: '10' } }, res);
		const corpo = res.json.mock.calls[0][0];
		// Original do item = a maior previsão original das OPs (a data programada é o MAX das OPs)
		expect(corpo).toMatchObject({ original: '2026-11-12', atual: '2026-11-25', vezes: 2 });
		expect(corpo.alteracoes[0]).toMatchObject({ usuario: 'BRUNO', de: '2026-11-15', para: '2026-11-25', registros: ['11', '12'] });
		expect(corpo.alteracoes[1]).toMatchObject({ usuario: 'ANA', para: '2026-11-15' });
		expect(xlog.query.mock.calls[0][1].replacements).toMatchObject({ tabela: 'producoes', registros: ['11', '12'], campo: '%"campo":"previsao"%' });
	});

	test('sem alteração registrada: o prazo original é o valor atual e 0 vezes', async () => {
		db.query.mockResolvedValueOnce([PEDIDO]).mockResolvedValueOnce([op(11, 'A', '2026-11-25')]);
		const res = resposta();
		await datas.historico({ query: { campo: 'programada', pedido: '7', produto: '10' } }, res);
		expect(res.json.mock.calls[0][0]).toMatchObject({ original: '2026-11-25', vezes: 0, alteracoes: [] });
	});

	test('survey: lê o log do projeto (inclui o que mudou no cadastro de projetos); limpo vira sem data', async () => {
		db.query.mockResolvedValueOnce([PEDIDO]).mockResolvedValueOnce([{ data_survey: null }]);
		xlog.query.mockResolvedValueOnce([
			log(5, '2026-10-20 10:00:00', 'ANA', 'data_survey', '', '18/10/2026'),
			log(5, '2026-10-22 11:00:00', 'CARLA', 'data_survey', '18/10/2026', ''),
		]);
		const res = resposta();
		await datas.historico({ query: { campo: 'survey', pedido: '7' } }, res);
		expect(res.json.mock.calls[0][0]).toMatchObject({ projeto_id: 5, original: null, atual: null, vezes: 2 });
		expect(res.json.mock.calls[0][0].alteracoes[0]).toMatchObject({ usuario: 'CARLA', de: '2026-10-18', para: null });
	});

	test('pedido não liberado: 404', async () => {
		db.query.mockResolvedValueOnce([]);
		const res = resposta();
		await datas.historico({ query: { campo: 'survey', pedido: '7' } }, res);
		expect(res.status).toHaveBeenCalledWith(404);
	});

	test('marcação da página: uma consulta ao log para todas as OPs e projetos', async () => {
		xlog.query.mockResolvedValueOnce([{ tabela: 'producoes', registro: '12' }, { tabela: 'projeto', registro: '5' }]);
		const pedidos = [
			{ projeto_id: 5, itens: [{ ops_lista: '11, 12' }, { ops_lista: '13' }] },
			{ projeto_id: null, itens: [{ ops_lista: null }] },
		];
		await datas.marcarAlteradas(pedidos);
		expect(xlog.query).toHaveBeenCalledTimes(1);
		expect(xlog.query.mock.calls[0][1].replacements).toEqual({ ops: ['11', '12', '13'], projetos: ['5'] });
		expect(pedidos[0]).toMatchObject({ survey_alterado: true });
		expect(pedidos[0].itens.map((i) => i.programada_alterada)).toEqual([true, false]);
		expect(pedidos[1].survey_alterado).toBe(false);
	});
});
