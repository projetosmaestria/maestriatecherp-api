/*
 * BI > Planejamento estratégico > Metas e indicadores: consulta e gravações de /bi/planejamento/configuracao.
 * Sem banco: principal.query é simulado e as gravações ficam registradas em `banco.gravado`.
 * Rodar: npx jest test/bi/planejamento_configuracao
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined, multiEmpresa: () => false, porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), registrarLote: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../services/parametro/empresa', () => ({ liberada: jest.fn() }));
jest.mock('../../services/parametro/perfil_negocio', () => ({ daEmpresa: jest.fn(), existe: jest.fn(), PERFIS: { INDUSTRIA: 'Indústria', VAREJO: 'Varejo e loja virtual' } }));
jest.mock('../../services/bi/planejamento/calcular', () => ({ calcular: jest.fn() }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const helper = require('../../utils/helper.util');
const empresa = require('../../services/parametro/empresa');
const perfis = require('../../services/parametro/perfil_negocio');
const catalogo = require('../../services/bi/planejamento/catalogo');
const servico = require('../../services/bi/planejamento/configuracao');
const controller = require('../../controllers/bi/planejamento');

// O ano padrão vem do relógio: fixo em 15/12/2026
beforeAll(() => jest.useFakeTimers({ now: new Date('2026-12-15T12:00:00'), doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'] }));
afterAll(() => jest.useRealTimers());

const req = { userId: 7 };
let banco;

function simularBanco() {
	banco = {
		indicadores: [], metas: [], pesos: [], gravado: [],
		colaboradores: [{ id: 2, nome: 'Carla Menezes Duarte', apelido: 'Carla', ativo: 'S' }, { id: 9, nome: 'Heloísa Antiga', apelido: 'heloisa', ativo: 'N' }],
	};
	principal.transaction.mockImplementation(async (rotina) => rotina('TRANSACAO'));
	principal.query.mockImplementation(async (sql, { replacements: r = {}, transaction } = {}) => {
		if (/^\s*(INSERT|DELETE|UPDATE)/.test(sql)) {
			banco.gravado.push({ sql: sql.replace(/\s+/g, ' ').trim(), r, transaction });
			return [];
		}
		if (/FROM demo_principal\.pe_indicador/.test(sql)) return banco.indicadores;
		if (/FROM demo_principal\.pe_meta/.test(sql)) return banco.metas.filter((m) => `${m.competencia}-01` >= r.de && `${m.competencia}-01` <= r.ate);
		if (/FROM demo_principal\.pe_influencia/.test(sql)) return banco.pesos;
		if (/FROM demo_publico\.cad_vend/.test(sql)) return banco.colaboradores.filter((c) => r.ids.includes(c.id));
		if (/FROM demo_principal\.empresas/.test(sql)) return r.filial === 1 ? [{ FILIAL: 1 }] : [];
		throw new Error(`consulta não prevista no teste: ${sql}`);
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	simularBanco();
	empresa.liberada.mockResolvedValue(true);
	perfis.daEmpresa.mockResolvedValue('INDUSTRIA');
	helper.verificarPermissao.mockResolvedValue(true);
});

const resposta = () => { const res = { status: jest.fn(() => res), json: jest.fn(() => res) }; return res; };
const erroDe = async (promessa) => { try { await promessa; } catch (e) { return e; } throw new Error('era para falhar'); };

describe('consulta', () => {
	test('todos os indicadores do perfil, com ativo, responsável, metas do ano e pesos (atual e padrão)', async () => {
		banco.indicadores = [{ id: 5, chave: 'receita_liquida', ativo: 'N', responsavel_id: 2, nome: 'Carla Menezes Duarte', apelido: 'Carla' }];
		banco.metas = [{ chave: 'receita_liquida', competencia: '2026-03', valor: '1500.5000' }, { chave: 'receita_liquida', competencia: '2025-03', valor: '9.0000' }];
		banco.pesos = [{ origem: 'entrada_pedidos', destino: 'receita_liquida', peso: '55.00' }];
		const r = await servico.ler(req, { filial: '1' });
		expect(r).toMatchObject({ filial: 1, ano: 2026, perfil: { chave: 'INDUSTRIA', nome: 'Indústria' }, perfil_disponivel: true });
		expect(r.indicadores.map((i) => i.chave)).toEqual(catalogo.doPerfil('INDUSTRIA').map((i) => i.chave));
		expect(r.indicadores[0]).toEqual({
			chave: 'receita_liquida', nome: 'Receita líquida', nivel: 'DIRETORIA', perspectiva: 'FINANCEIRA', unidade: 'moeda', sentido: 'MAIOR', pendente: null,
			ativo: 'N', responsavel: { id: 2, nome: 'Carla Menezes Duarte' }, metas: { '2026-03': 1500.5 }, influencia: [],
		});
		const pedidos = r.indicadores.find((i) => i.chave === 'entrada_pedidos');
		expect(pedidos).toMatchObject({ ativo: 'S', responsavel: null, metas: {}, influencia: [{ destino: 'receita_liquida', peso: 55, peso_padrao: 70 }] });
		expect(typeof r.indicadores.find((i) => i.chave === 'margem_ebitda').pendente).toBe('string');
		expect((await servico.ler(req, { filial: 1, ano: '2025' })).indicadores[0].metas).toEqual({ '2025-03': 9 });
	});

	test('sem tipo de sistema ou sem modelo: 200 sem indicadores; ano inválido: 422; empresa não liberada: 404', async () => {
		perfis.daEmpresa.mockResolvedValue('');
		expect(await servico.ler(req, { filial: 1 })).toEqual({ filial: 1, ano: 2026, perfil: null, perfil_disponivel: false, indicadores: [] });
		perfis.daEmpresa.mockResolvedValue('VAREJO');
		expect(await servico.ler(req, { filial: 1 })).toMatchObject({ perfil: { chave: 'VAREJO' }, perfil_disponivel: false, indicadores: [] });
		await expect(servico.ler(req, { filial: 1, ano: '26' })).rejects.toMatchObject({ status: 422 });
		await expect(servico.ler(req, {})).rejects.toMatchObject({ status: 422 });
		empresa.liberada.mockResolvedValue(false);
		await expect(servico.ler(req, { filial: 1 })).rejects.toMatchObject({ status: 404 });
	});
});

describe('indicadores e responsáveis', () => {
	test('422 com a lista completa dos problemas, e nada é gravado', async () => {
		const e = await erroDe(servico.gravarIndicadores(req, { filial: 1, indicadores: [
			{ chave: 'receita_recorrente_mensal', ativo: 'S' }, // de outro perfil
			{ chave: 'receita_liquida', ativo: 'X' },
			{ chave: 'entrada_pedidos', responsavel_id: 777 },
			{ chave: 'margem_contribuicao', responsavel_id: 9 },
			{ chave: 'cobertura_estoque', responsavel_id: 'abc' },
			{ chave: 'ciclo_financeiro', ativo: 'N' }, { chave: 'ciclo_financeiro', ativo: 'S' },
			{ chave: 'desconto_medio', ativo: 'N', responsavel_id: 2 }, // este está certo
		] }));
		expect(e.status).toBe(422);
		expect(e.erros).toEqual([
			'receita_recorrente_mensal: não faz parte dos indicadores do tipo de sistema da empresa (Indústria)',
			'Receita líquida: "ativo" precisa ser S ou N',
			'Cobertura de estoque: responsável inválido',
			'Ciclo financeiro: indicador repetido na lista',
			'Entrada de pedidos: o responsável 777 não existe no cadastro de colaboradores',
			'Margem de contribuição: o responsável Heloísa Antiga está inativo',
		]);
		expect(e.message).toBe(e.erros.join('; '));
		expect(principal.transaction).not.toHaveBeenCalled();
		expect(banco.gravado).toEqual([]);
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
	});

	test('grava só o que mudou, numa transação, com o usuário e a auditoria por indicador', async () => {
		banco.indicadores = [{ id: 5, chave: 'receita_liquida', ativo: 'S', responsavel_id: 9, nome: 'Heloísa Antiga', apelido: 'heloisa' }];
		const r = await servico.gravarIndicadores(req, { filial: 1, indicadores: [
			{ chave: 'receita_liquida', ativo: 'N', responsavel_id: 9 }, // o responsável antigo, hoje inativo, continua: só o ativo muda
			{ chave: 'entrada_pedidos', ativo: 'S', responsavel_id: 2 },
			{ chave: 'desconto_medio', ativo: 'S', responsavel_id: null }, // igual ao padrão: nada a gravar
		] });
		expect(principal.transaction).toHaveBeenCalledTimes(1);
		expect(banco.gravado).toHaveLength(2);
		for (const g of banco.gravado) {
			expect(g.sql).toMatch(/^INSERT INTO demo_principal\.pe_indicador .* ON DUPLICATE KEY UPDATE/);
			expect(g.transaction).toBe('TRANSACAO');
			expect(g.sql).not.toMatch(/receita_liquida|entrada_pedidos/); // valores só por parâmetro
		}
		expect(banco.gravado.map((g) => g.r)).toEqual([
			{ filial: 1, chave: 'receita_liquida', ativo: 'N', responsavel: 9, usuario: 7 },
			{ filial: 1, chave: 'entrada_pedidos', ativo: 'S', responsavel: 2, usuario: 7 },
		]);
		expect(auditoria.registrarLote).toHaveBeenCalledTimes(1);
		const [reqLog, logs] = auditoria.registrarLote.mock.calls[0];
		expect(reqLog).toBe(req);
		expect(logs).toEqual([
			{ tabela: 'pe_indicador', entidade: 'Indicador do planejamento estratégico', registroId: '1:receita_liquida', acao: 'A', descricao: 'Receita líquida',
				antes: { ativo: 'S', responsavel: 'Heloísa Antiga' }, depois: { ativo: 'N', responsavel: 'Heloísa Antiga' }, rotulos: { ativo: 'Acompanhar o indicador', responsavel: 'Responsável' } },
			{ tabela: 'pe_indicador', entidade: 'Indicador do planejamento estratégico', registroId: '1:entrada_pedidos', acao: 'A', descricao: 'Entrada de pedidos',
				antes: { ativo: 'S', responsavel: '' }, depois: { ativo: 'S', responsavel: 'Carla Menezes Duarte' }, rotulos: { ativo: 'Acompanhar o indicador', responsavel: 'Responsável' } },
		]);
		// Devolve a configuração (do ano atual)
		expect(r).toMatchObject({ filial: 1, ano: 2026, perfil_disponivel: true });
		expect(r.indicadores).toHaveLength(catalogo.doPerfil('INDUSTRIA').length);
	});

	test('empresa sem modelo de indicadores, lista vazia e empresa não liberada', async () => {
		await expect(servico.gravarIndicadores(req, { filial: 1, indicadores: [] })).rejects.toMatchObject({ status: 422 });
		await expect(servico.gravarIndicadores(req, { filial: 1 })).rejects.toMatchObject({ status: 422 });
		await expect(servico.gravarIndicadores(req, undefined)).rejects.toMatchObject({ status: 422 });
		perfis.daEmpresa.mockResolvedValue('');
		await expect(servico.gravarIndicadores(req, { filial: 1, indicadores: [{ chave: 'receita_liquida', ativo: 'N' }] })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/tipo de sistema/) });
		perfis.daEmpresa.mockResolvedValue('VAREJO');
		await expect(servico.gravarIndicadores(req, { filial: 1, indicadores: [{ chave: 'receita_liquida', ativo: 'N' }] })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/ainda não tem modelo/) });
		perfis.daEmpresa.mockResolvedValue('INDUSTRIA');
		empresa.liberada.mockResolvedValue(false);
		await expect(servico.gravarIndicadores(req, { filial: 1, indicadores: [{ chave: 'receita_liquida', ativo: 'N' }] })).rejects.toMatchObject({ status: 404 });
		expect(banco.gravado).toEqual([]);
	});
});

describe('metas', () => {
	test('422 com a lista completa: indicador fora do perfil, competência inválida, valor que não é número e repetição', async () => {
		const e = await erroDe(servico.gravarMetas(req, { filial: 1, metas: [
			{ chave: 'churn_receita', competencia: '2026-01', valor: 2 },
			{ chave: 'receita_liquida', competencia: '2026-13', valor: 10 },
			{ chave: 'receita_liquida', competencia: '01/2026', valor: 10 },
			{ chave: 'receita_liquida', valor: 10 },
			{ chave: 'receita_liquida', competencia: '2026-02', valor: 'dez mil' },
			{ chave: 'receita_liquida', competencia: '2026-03', valor: '1.000,50' },
			{ chave: 'receita_liquida', competencia: '2026-04' },
			{ chave: 'receita_liquida', competencia: '2026-05', valor: true },
			{ chave: 'receita_liquida', competencia: '2026-06', valor: 1e15 },
			{ chave: 'receita_liquida', competencia: '2026-07', valor: 1 }, { chave: 'receita_liquida', competencia: '2026-07', valor: 2 },
			{ chave: 'receita_liquida', competencia: '2026-08', valor: 100 }, // este está certo
		] }));
		expect(e.status).toBe(422);
		expect(e.erros).toEqual([
			'churn_receita: não faz parte dos indicadores do tipo de sistema da empresa (Indústria)',
			'Receita líquida: competência inválida (2026-13); use AAAA-MM',
			'Receita líquida: competência inválida (01/2026); use AAAA-MM',
			'Receita líquida: competência inválida (não informada); use AAAA-MM',
			'Receita líquida: a meta de 02/2026 não é um número',
			'Receita líquida: a meta de 03/2026 não é um número',
			'Receita líquida: a meta de 04/2026 não é um número',
			'Receita líquida: a meta de 05/2026 não é um número',
			'Receita líquida: a meta de 06/2026 é grande demais',
			'Receita líquida: meta de 07/2026 repetida na lista',
		]);
		expect(principal.transaction).not.toHaveBeenCalled();
		expect(banco.gravado).toEqual([]);
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
	});

	test('inclui, altera e apaga (valor nulo) numa transação; o que não mudou não é gravado; auditoria por indicador', async () => {
		banco.metas = [
			{ chave: 'receita_liquida', competencia: '2027-01', valor: '100.0000' },
			{ chave: 'receita_liquida', competencia: '2027-02', valor: '200.0000' },
			{ chave: 'receita_liquida', competencia: '2027-03', valor: '300.0000' },
		];
		const r = await servico.gravarMetas(req, { filial: 1, metas: [
			{ chave: 'receita_liquida', competencia: '2027-01', valor: 150 }, // altera
			{ chave: 'receita_liquida', competencia: '2027-02', valor: null }, // apaga
			{ chave: 'receita_liquida', competencia: '2027-03', valor: '300' }, // igual: nada
			{ chave: 'receita_liquida', competencia: '2027-04', valor: null }, // já não tinha: nada
			{ chave: 'pecas_perdidas', competencia: '2027-01', valor: 0 }, // meta zero é meta
			{ chave: 'margem_ebitda', competencia: '2027-01', valor: '12.345678' }, // indicador pendente também aceita meta
		] });
		expect(principal.transaction).toHaveBeenCalledTimes(1);
		expect(banco.gravado.map((g) => [g.sql.split(' ')[0], g.r])).toEqual([
			['INSERT', { filial: 1, chave: 'receita_liquida', competencia: '2027-01-01', valor: 150, usuario: 7 }],
			['DELETE', { filial: 1, chave: 'receita_liquida', competencia: '2027-02-01' }],
			['INSERT', { filial: 1, chave: 'pecas_perdidas', competencia: '2027-01-01', valor: 0, usuario: 7 }],
			['INSERT', { filial: 1, chave: 'margem_ebitda', competencia: '2027-01-01', valor: 12.3457, usuario: 7 }],
		]);
		expect(banco.gravado.every((g) => g.transaction === 'TRANSACAO' && /demo_principal\.pe_meta/.test(g.sql))).toBe(true);
		expect(banco.gravado[1].sql).toBe('DELETE FROM demo_principal.pe_meta WHERE FILIAL = :filial AND INDICADOR = :chave AND COMPETENCIA = :competencia');

		const logs = auditoria.registrarLote.mock.calls[0][1];
		expect(logs).toHaveLength(3);
		expect(logs[0]).toEqual({
			tabela: 'pe_meta', entidade: 'Meta do indicador', registroId: '1:receita_liquida', acao: 'A', descricao: 'Receita líquida',
			antes: { meta_2027_01: '100', meta_2027_02: '200' }, depois: { meta_2027_01: '150', meta_2027_02: '' },
			rotulos: { meta_2027_01: 'Meta de 01/2027', meta_2027_02: 'Meta de 02/2027' },
		});
		expect(logs[1]).toMatchObject({ registroId: '1:pecas_perdidas', antes: { meta_2027_01: '' }, depois: { meta_2027_01: 'zero' } });
		// Devolve a configuração do ano das metas enviadas
		expect(r.ano).toBe(2027);
		expect((await servico.gravarMetas(req, { filial: 1, ano: 2026, metas: [{ chave: 'receita_liquida', competencia: '2027-03', valor: 300 }] })).ano).toBe(2026);
		expect(principal.transaction).toHaveBeenCalledTimes(1); // a segunda chamada não tinha diferença
	});
});

describe('pesos de influência', () => {
	test('422: ligação fora do catálogo do perfil, indicador de outro perfil, peso fora de 0 a 100 e repetição', async () => {
		const e = await erroDe(servico.gravarPesos(req, { filial: 1, pesos: [
			{ origem: 'receita_liquida', destino: 'entrada_pedidos', peso: 10 }, // a ligação existe só no outro sentido
			{ origem: 'entrada_pedidos', destino: 'margem_ebitda', peso: 10 }, // os dois são do perfil, mas não se ligam
			{ origem: 'mrr_novo', destino: 'receita_liquida', peso: 10 },
			{ origem: 'entrada_pedidos', destino: 'receita_recorrente_mensal', peso: 10 },
			{ origem: 'entrada_pedidos', destino: 'receita_liquida', peso: 101 },
			{ origem: 'margem_contribuicao', destino: 'margem_ebitda', peso: -1 },
			{ origem: 'desconto_medio', destino: 'margem_contribuicao', peso: 'muito' },
			{ origem: 'desconto_medio', destino: 'margem_contribuicao' },
			{ origem: 'pecas_perdidas', destino: 'refugo_retrabalho', peso: 10 }, { origem: 'pecas_perdidas', destino: 'refugo_retrabalho', peso: 20 },
		] }));
		expect(e.status).toBe(422);
		expect(e.erros).toEqual([
			'Receita líquida > Entrada de pedidos: esta ligação de influência não existe no modelo do tipo de sistema da empresa',
			'Entrada de pedidos > Margem EBITDA: esta ligação de influência não existe no modelo do tipo de sistema da empresa',
			'mrr_novo: não faz parte dos indicadores do tipo de sistema da empresa (Indústria)',
			'receita_recorrente_mensal: não faz parte dos indicadores do tipo de sistema da empresa (Indústria)',
			'Entrada de pedidos > Receita líquida: o peso precisa ser um número de 0 a 100',
			'Margem de contribuição > Margem EBITDA: o peso precisa ser um número de 0 a 100',
			'Desconto médio concedido > Margem de contribuição: o peso precisa ser um número de 0 a 100',
			'Desconto médio concedido > Margem de contribuição: ligação repetida na lista',
			'Peças perdidas > Refugo e retrabalho: ligação repetida na lista',
		]);
		expect(principal.transaction).not.toHaveBeenCalled();
		expect(banco.gravado).toEqual([]);
	});

	test('grava a diferença do padrão; peso nulo ou igual ao padrão volta ao padrão (apaga a linha)', async () => {
		banco.pesos = [{ origem: 'margem_contribuicao', destino: 'margem_ebitda', peso: '45.00' }, { origem: 'desconto_medio', destino: 'margem_contribuicao', peso: '80.00' }];
		const r = await servico.gravarPesos(req, { filial: 1, pesos: [
			{ origem: 'entrada_pedidos', destino: 'receita_liquida', peso: 55 }, // padrão 70: grava
			{ origem: 'margem_contribuicao', destino: 'margem_ebitda', peso: null }, // volta ao padrão 60
			{ origem: 'desconto_medio', destino: 'margem_contribuicao', peso: 50 }, // igual ao padrão: apaga a linha
			{ origem: 'pecas_perdidas', destino: 'refugo_retrabalho', peso: 70 }, // já é o padrão e não havia linha: nada
			{ origem: 'cobertura_estoque', destino: 'ciclo_financeiro', peso: 0 }, // zero desliga a influência
		] });
		expect(principal.transaction).toHaveBeenCalledTimes(1);
		expect(banco.gravado.map((g) => [g.sql.split(' ')[0], g.r])).toEqual([
			['INSERT', { filial: 1, origem: 'entrada_pedidos', destino: 'receita_liquida', peso: 55, usuario: 7 }],
			['DELETE', { filial: 1, origem: 'margem_contribuicao', destino: 'margem_ebitda' }],
			['DELETE', { filial: 1, origem: 'desconto_medio', destino: 'margem_contribuicao' }],
			['INSERT', { filial: 1, origem: 'cobertura_estoque', destino: 'ciclo_financeiro', peso: 0, usuario: 7 }],
		]);
		expect(banco.gravado.every((g) => g.transaction === 'TRANSACAO' && /demo_principal\.pe_influencia/.test(g.sql))).toBe(true);
		const logs = auditoria.registrarLote.mock.calls[0][1];
		expect(logs.map((l) => l.registroId)).toEqual(['1:entrada_pedidos', '1:margem_contribuicao', '1:desconto_medio', '1:cobertura_estoque']);
		expect(logs[0]).toEqual({
			tabela: 'pe_influencia', entidade: 'Peso de influência do indicador', registroId: '1:entrada_pedidos', acao: 'A', descricao: 'Entrada de pedidos',
			antes: { peso_receita_liquida: '70 (padrão)' }, depois: { peso_receita_liquida: '55' }, rotulos: { peso_receita_liquida: 'Peso sobre Receita líquida' },
		});
		expect(logs[1]).toMatchObject({ antes: { peso_margem_ebitda: '45' }, depois: { peso_margem_ebitda: '60 (padrão)' } });
		expect(logs[3]).toMatchObject({ antes: { peso_ciclo_financeiro: '50 (padrão)' }, depois: { peso_ciclo_financeiro: 'zero' } });
		expect(r).toMatchObject({ filial: 1, ano: 2026 });
	});
});

describe('rotas: permissão de cada gravação', () => {
	const CASOS = [
		['lerConfiguracao', '1080.01', 'Consultar', { query: { filial: '1' } }],
		['gravarIndicadores', '1080.02', 'Alterar indicadores e responsáveis', { body: { filial: 1, indicadores: [{ chave: 'receita_liquida', ativo: 'N' }] } }],
		['gravarMetas', '1080.03', 'Alterar metas', { body: { filial: 1, metas: [{ chave: 'receita_liquida', competencia: '2026-12', valor: 10 }] } }],
		['gravarPesos', '1080.04', 'Alterar pesos de influência', { body: { filial: 1, pesos: [{ origem: 'entrada_pedidos', destino: 'receita_liquida', peso: 10 }] } }],
	];

	test.each(CASOS)('%s sem a permissão %s: 403 com o caminho, e nada é lido nem gravado', async (rota, codigo, funcao, pedido) => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller[rota]({ userId: 7, query: {}, body: {}, ...pedido }, res);
		expect(helper.verificarPermissao).toHaveBeenCalledWith(codigo, 7);
		expect(res.status).toHaveBeenCalledWith(403);
		const { message } = res.json.mock.calls[0][0];
		expect(message).toContain(`Aba CRM e BI &gt; Cadastro &gt; 1080 - Metas e indicadores &gt; Marcar ${funcao} (${codigo})`);
		expect(principal.query).not.toHaveBeenCalled();
		expect(principal.transaction).not.toHaveBeenCalled();
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
	});

	test.each(CASOS)('%s com a permissão %s: 200 com a configuração', async (rota, codigo, funcao, pedido) => {
		const res = resposta();
		await controller[rota]({ userId: 7, query: {}, body: {}, ...pedido }, res);
		expect(res.status).not.toHaveBeenCalled();
		expect(res.json.mock.calls[0][0]).toMatchObject({ filial: 1, perfil: { chave: 'INDUSTRIA' }, perfil_disponivel: true });
	});

	test('422 leva a lista em "erros"; empresa não liberada é 404; erro inesperado é 500 sem detalhe do banco', async () => {
		let res = resposta();
		await controller.gravarMetas({ userId: 7, body: { filial: 1, metas: [{ chave: 'x', competencia: '2026-01', valor: 1 }] } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0].erros).toHaveLength(1);

		empresa.liberada.mockResolvedValue(false);
		res = resposta();
		await controller.gravarPesos({ userId: 7, body: { filial: 1, pesos: [{ origem: 'entrada_pedidos', destino: 'receita_liquida', peso: 10 }] } }, res);
		expect(res.status).toHaveBeenCalledWith(404);
		expect(banco.gravado).toEqual([]);

		empresa.liberada.mockResolvedValue(true);
		principal.query.mockRejectedValue(new Error('ER_ACCESS_DENIED: demo_principal'));
		const silencio = jest.spyOn(console, 'error').mockImplementation(() => {});
		res = resposta();
		await controller.lerConfiguracao({ userId: 7, query: { filial: '1' } }, res);
		silencio.mockRestore();
		expect(res.status).toHaveBeenCalledWith(500);
		expect(res.json.mock.calls[0][0].message).not.toMatch(/demo_principal/);
	});
});
