/*
 * CRM e BI > Leads, etapa 4c (controllers/crm/lead_funil.js), sem banco: funil de leads (GET /crm_lead/funil, 191.01)
 * e relatório de leads (GET /crm_lead/relatorio, 191.17). O controller da listagem (lead.js) é simulado: as condições
 * dos filtros têm teste próprio em lead.test.js. Cobre permissão (403), estratégia obrigatória (422), estratégia de
 * empresa não liberada (404), colunas na ordem das fases com quantidade e cartões, "Fora das fases", filtro avançado
 * inválido (422), limite do relatório (422) e os blocos pedidos (notas × histórico, tarefas novas e antigas,
 * compromissos da Agenda, indicações).
 * Rodar: npx jest test/crm/lead_funil.test.js
 */

let mockRotas = [];
const mockConsultas = [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		mockConsultas.push(sql);
		const r = mockRotas.find(([padrao]) => padrao.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](opcoes.replacements || {}, sql) : r[1];
	}),
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`) }));
let mockNegadas = [];
jest.mock('../../controllers/crm/lead_regras', () => ({
	semPermissao: jest.fn(async (req, res, funcao) => {
		if (!mockNegadas.includes(funcao)) return false;
		res.status(403).json({ message: `Sem a permissão 191.${funcao}` });
		return true;
	}),
}));
jest.mock('../../controllers/crm/lead', () => {
	const { ErroFiltro } = jest.requireActual('../../utils/filtro_avancado');
	return {
		condicoes: jest.fn(async (q) => {
			if (q.avancado === 'ruim') throw new ErroFiltro('Filtro avançado inválido.');
			return { sql: 'WHERE 1 = 1', repl: {} };
		}),
		CAMPOS: () => 'CAMPOS_DO_LEAD',
		ORIGEM: () => 'crm_lead l',
		ordenacao: () => 'l.ID_LEAD DESC',
		fasesDa: jest.fn(async () => [
			{ codigo: 31, descricao: 'Primeiro contato', cor: 0, encerra: false, manual: true },
			{ codigo: 32, descricao: 'Negociação', cor: 255, encerra: false, manual: true },
			{ codigo: 33, descricao: 'Venda concluída', cor: 0, encerra: true, manual: true },
		]),
		paraLinha: (r) => ({
			codigo: Number(r.codigo), nome: r.nome, email: '', telefone: '', probabilidade: r.probabilidade || '', evento: '',
			situacao: '', situacao_cor: 0, vendedor: '', operador: '', vencimento: null, vencido: false, convertido: false,
			duplicado_de: null, proximo_retorno: r.retorno_data_hora || null, retorno_concluido: r.retorno_concluido || 'N',
			fase_id: r.fase_id,
		}),
	};
});
jest.mock('../../controllers/crm/oportunidade_tarefas', () => ({
	disponivel: jest.fn(async () => true),
	resumoDeVarias: jest.fn(async () => ({ 1: { tarefas_abertas: 2, tarefas_atrasadas: 1 } })),
}));
jest.mock('../../utils/rtf_texto', () => ({ ehRtf: (t) => /^\{\\rtf/.test(String(t || '')), rtfParaTexto: () => 'texto do rtf' }));

const filiais = require('../../utils/filiais_usuario');
const funil = require('../../controllers/crm/lead_funil');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, query = {}) => {
	const res = resposta();
	await fn({ userId: 3, query, params: {}, body: {}, headers: {} }, res);
	return res;
};

const LEADS = [
	{ codigo: 1, nome: 'Ana', fase_id: 31, probabilidade: 'QUENTE', retorno_data_hora: '2026-12-20 10:00', retorno_concluido: 'N' },
	{ codigo: 2, nome: 'Bruno', fase_id: 32, retorno_data_hora: '2026-12-01 09:00', retorno_concluido: 'S' },
	{ codigo: 3, nome: 'Carla', fase_id: 32 },
	{ codigo: 4, nome: 'Davi', fase_id: 77 },
	{ codigo: 5, nome: 'Eva', fase_id: null },
];

beforeEach(() => {
	jest.clearAllMocks();
	mockNegadas = [];
	mockConsultas.length = 0;
	mockRotas = [
		[/crm_estrategia est/, (r) => (Number(r.estrategia) === 5 ? [{ id: 5, nome: 'Venda consultiva' }] : [])],
		[/GROUP BY COALESCE\(l\.LIG_ID_FASE/, [{ fase: 31, quantidade: 1 }, { fase: 32, quantidade: 2 }, { fase: 77, quantidade: 1 }, { fase: 0, quantidade: 1 }]],
		[/SELECT COUNT\(\*\) total/, [{ total: 5 }]],
		[/FROM principal\.crm_lead_auditoria/, [
			{ lead: 1, automatico: 'N', mensagem: 'Ligou pedindo proposta', data: '2026-12-10', hora: '10:00', usuario: 'Demo' },
			{ lead: 1, automatico: 'S', mensagem: 'Fase alterada', data: '2026-12-11', hora: '11:00', usuario: 'Demo' },
			{ lead: 2, automatico: 'N', mensagem: '{\\rtf1 nota}', data: '2026-12-11', hora: '12:00', usuario: 'Demo' },
		]],
		[/FROM publico\.projeto_tarefa/, [{ lead: 1, titulo: 'Enviar proposta', situacao: 'A', prazo: '2026-12-15', responsavel: 'Demo' }]],
		[/FROM principal\.crm_tarefa/, [{ lead: 1, titulo: 'Tarefa antiga', prazo: null, situacao_nome: 'Encerrada', responsavel: 'Demo' }]],
		[/FROM principal\.agenda a/, [{ id: 61, lead: 1, assunto: 'Reunião de apresentação', local: 'Escritório', inicio: '2026-12-20T09:00', fim: '2026-12-20T10:00', responsavel: 4, responsavel_nome: 'Paula' }]],
		[/WHERE i\.lig_id_lead IN/, [{ lead: 1, codigo: 9, nome: 'Indicado', email: '', data_cadastro: '2026-12-12' }]],
		[/SELECT CAMPOS_DO_LEAD/, LEADS],
	];
});

describe('funil de leads (GET /crm_lead/funil)', () => {
	test('sem a permissão 191.01: 403 e nada é consultado', async () => {
		mockNegadas = ['01'];
		const res = await pedir(funil.funil, { estrategia: '5' });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/191\.01/);
		expect(mockConsultas).toHaveLength(0);
	});

	test('sem estratégia: 422 pedindo a estratégia', async () => {
		const res = await pedir(funil.funil, {});
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Escolha a estratégia do funil.']);
	});

	test('estratégia de empresa não liberada ao usuário: 404 (condição de filial aplicada)', async () => {
		const res = await pedir(funil.funil, { estrategia: '8' });
		expect(res.statusCode).toBe(404);
		expect(filiais.condicao).toHaveBeenCalledWith(expect.anything(), 'est.LIG_ID_EMPRESA');
	});

	test('colunas na ordem das fases, com a quantidade, os cartões e "Fora das fases"', async () => {
		const res = await pedir(funil.funil, { estrategia: '5', fase: '32', ids: '1,2' });
		expect(res.statusCode).toBe(200);
		const c = res.corpo;
		expect(c.estrategia).toEqual({ codigo: 5, nome: 'Venda consultiva' });
		expect(c.colunas.map((x) => [x.nome, x.quantidade, x.cartoes.length])).toEqual([
			['Primeiro contato', 1, 1], ['Negociação', 2, 2], ['Venda concluída', 0, 0], ['Fora das fases', 2, 2],
		]);
		expect(c.quantidade).toBe(5);
		expect(c.colunas[2].encerra).toBe('S');
		expect(c.colunas[3].fora).toBe(true);
		// O filtro de fase e de ids da listagem não vale no funil (a fase vira a coluna)
		const lead = require('../../controllers/crm/lead');
		expect(lead.condicoes.mock.calls[0][0]).not.toHaveProperty('fase');
		expect(lead.condicoes.mock.calls[0][0]).not.toHaveProperty('ids');
	});

	test('cartão traz as tarefas abertas/atrasadas e só o retorno ainda não concluído', async () => {
		const res = await pedir(funil.funil, { estrategia: '5' });
		const ana = res.corpo.colunas[0].cartoes[0];
		expect(ana).toMatchObject({ codigo: 1, tarefas_abertas: 2, tarefas_atrasadas: 1, proximo_retorno: '2026-12-20 10:00' });
		const bruno = res.corpo.colunas[1].cartoes.find((x) => x.codigo === 2);
		expect(bruno.proximo_retorno).toBeNull();
	});

	test('cartões dos mais quentes para os mais frios, depois pelo nome', async () => {
		await pedir(funil.funil, { estrategia: '5' });
		const sql = mockConsultas.find((s) => /SELECT CAMPOS_DO_LEAD/.test(s));
		expect(sql).toMatch(/ORDER BY FIELD\(UPPER\(TRIM\(l\.PROBABILIDADE\)\), 'QUENTE', 'MEDIA', 'FRIA'\), l\.DESCRICAO/);
	});

	test('filtro avançado inválido: 422', async () => {
		const res = await pedir(funil.funil, { estrategia: '5', avancado: 'ruim' });
		expect(res.statusCode).toBe(422);
	});
});

describe('relatório de leads (GET /crm_lead/relatorio)', () => {
	test('sem a permissão 191.17: 403 e nada é consultado', async () => {
		mockNegadas = ['17'];
		const res = await pedir(funil.relatorio, {});
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/191\.17/);
		expect(mockConsultas).toHaveLength(0);
	});

	test('acima de 3.000 leads: 422 pedindo para restringir os filtros', async () => {
		mockRotas.unshift([/SELECT COUNT\(\*\) total/, [{ total: 3001 }]]);
		const res = await pedir(funil.relatorio, {});
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/até 3\.000 leads/);
		expect(mockConsultas.some((s) => /SELECT CAMPOS_DO_LEAD/.test(s))).toBe(false);
	});

	test('sem blocos pedidos: só a lista, sem consultar notas, tarefas nem indicações', async () => {
		const res = await pedir(funil.relatorio, {});
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(5);
		expect(res.corpo.data[0].notas).toBeUndefined();
		expect(mockConsultas.some((s) => /crm_lead_auditoria|projeto_tarefa|lig_id_lead IN/.test(s))).toBe(false);
	});

	test('notas (do usuário, RTF convertido) separadas do histórico automático', async () => {
		const res = await pedir(funil.relatorio, { notas: '1', historico: '1' });
		const [ana, bruno] = res.corpo.data;
		expect(ana.notas.map((n) => n.mensagem)).toEqual(['Ligou pedindo proposta']);
		expect(ana.historico.map((n) => n.mensagem)).toEqual(['Fase alterada']);
		expect(bruno.notas[0].mensagem).toBe('texto do rtf');
		expect(res.corpo.data[2].notas).toEqual([]);
		expect(ana.tarefas).toBeUndefined();
	});

	test('tarefas do CRM com o nome da situação e as antigas do desktop marcadas; indicações do lead', async () => {
		const res = await pedir(funil.relatorio, { tarefas: '1', indicacoes: 'S' });
		const ana = res.corpo.data[0];
		expect(ana.tarefas).toEqual([
			expect.objectContaining({ titulo: 'Enviar proposta', situacao_nome: 'A fazer' }),
			expect.objectContaining({ titulo: 'Tarefa antiga', antiga: true, situacao_nome: 'Encerrada' }),
		]);
		expect(ana.indicacoes).toEqual([expect.objectContaining({ codigo: 9, nome: 'Indicado' })]);
		expect(ana.compromissos).toBeUndefined();
	});

	test('compromissos da Agenda ligados ao lead (etapa 5), só quando pedidos', async () => {
		const res = await pedir(funil.relatorio, { compromissos: '1' });
		const [ana, bruno] = res.corpo.data;
		expect(ana.compromissos).toEqual([expect.objectContaining({ id: 61, assunto: 'Reunião de apresentação', responsavel_nome: 'Paula' })]);
		expect(bruno.compromissos).toEqual([]);
		expect(ana.tarefas).toBeUndefined();
	});
});
