/*
 * CRM > Painel do CRM (controllers/crm/painel.js, GET /crm_painel), sem banco: o sq_principal responde por um roteador
 * de SQL e os controllers de leads, oportunidades e tarefas são simulados (as condições das listagens têm teste
 * próprio). Cobre o período e o período anterior, os meses da evolução, a variação, os blocos sem permissão
 * (bloqueado com a mensagem, sem 403), os números de cada bloco, a ordem das fases com a estratégia escolhida, a
 * visão "só os meus", a estratégia de empresa não liberada (ignorada) e as tarefas do usuário.
 * Rodar: npx jest test/crm/painel.test.js
 */

const mockConsultas = [];
let mockRotas = [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		mockConsultas.push({ sql, repl: opcoes.replacements || {} });
		const r = mockRotas.find(([padrao]) => padrao.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](opcoes.replacements || {}, sql) : r[1];
	}),
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste_painel' }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`) }));
let mockNegadas = [];
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (codigo) => !mockNegadas.includes(codigo)) }));
jest.mock('../../utils/rtf_texto', () => ({ ehRtf: (t) => /^\{\\rtf/.test(String(t || '')), rtfParaTexto: () => 'texto do rtf' }));
jest.mock('../../controllers/crm/lead_regras', () => ({
	pode: jest.fn(async (req, funcao) => !mockNegadas.includes(`191.${funcao}`)),
	mensagemPermissao: (funcao) => `Sem a permissão 191.${funcao}`,
	CONVERTIDO: () => 'CONVERTIDO_L',
	VENCIDO: () => 'VENCIDO_L',
}));
jest.mock('../../controllers/crm/lead', () => ({
	condicoes: jest.fn(async (q) => ({ sql: `WHERE 1 = 1${q.estrategia ? ' AND l.LIG_ID_ESTRATEGIA IN (:f_estrategia)' : ''}`, repl: q.estrategia ? { f_estrategia: [Number(q.estrategia)] } : {} })),
	ORIGEM: () => 'crm_lead l',
	fasesDa: jest.fn(async () => [{ codigo: 31 }, { codigo: 32 }, { codigo: 33 }]),
}));
jest.mock('../../controllers/crm/oportunidade', () => ({
	condicoes: jest.fn(async (q) => ({ sql: `WHERE 1 = 1${q.estrategia ? ' AND o.LIG_ID_ESTRATEGIA = :estrategia' : ''}`, repl: q.estrategia ? { estrategia: Number(q.estrategia) } : {} })),
	ORIGEM: () => 'crm_oportunidade o',
	fasesDa: jest.fn(async () => [{ fase: 31 }, { fase: 32 }, { fase: 33 }]),
}));
jest.mock('../../controllers/crm/oportunidade_filtros', () => ({
	ENCERRADA: 'ENCERRADA_O', ATRASADA: 'ATRASADA_O', TERMINO_EFETIVO: 'TERMINO_O', TOTAL: () => 'TOTAL_O', nomeVend: (a) => `NOME_${a}`,
	PROBABILIDADES: [{ valor: 'QUENTE', texto: 'Quente' }, { valor: 'MEDIA', texto: 'Média' }, { valor: 'FRIA', texto: 'Fria' }],
}));
let mockTarefasDisponiveis = true;
jest.mock('../../controllers/crm/oportunidade_tarefas', () => ({
	disponivel: jest.fn(async () => mockTarefasDisponiveis),
	pode: jest.fn(async (req, acao, tipo) => !mockNegadas.includes(tipo === 'L' ? '191.01' : '190.01')),
	condicaoRegistrosVisiveis: jest.fn(async (req, alias, tipos) => `VISIVEIS_${Object.keys(tipos).filter((t) => tipos[t].consultar).join('')}`),
	nomeSql: () => 'NOME_DO_REGISTRO',
	SITUACOES_ABERTAS: ['A', 'E', 'I', 'R'],
	TIPOS: { O: { nome: 'Oportunidade', link: (id) => `crm/oportunidades/view/${id}` }, L: { nome: 'Lead', link: (id) => `crm/leads/view/${id}` } },
}));

const painel = require('../../controllers/crm/painel');
const lead = require('../../controllers/crm/lead');
const oportunidade = require('../../controllers/crm/oportunidade');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const chamar = async (query = {}) => {
	const res = resposta();
	await painel.painel({ query, userId: 7 }, res);
	return res;
};

const ROTAS = () => [
	[/crm_estrategia est/, [{ codigo: 10, nome: 'Venda consultiva' }, { codigo: 11, nome: 'Balcão' }]],
	// leads
	[/novos_anterior[\s\S]*FROM crm_lead l/, [{ novos: 20, novos_anterior: 10, novos_convertidos: 5, convertidos: 4, abertos: 12, vencidos: 3, retornos_atrasados: 2, retornos_hoje: 1, sem_vendedor: 6, quentes: 4 }]],
	[/'Sem mídia'\) rotulo/, [{ rotulo: 'Feira', quantidade: 11, convertidos: 2 }, { rotulo: 'Sem mídia', quantidade: 9, convertidos: 3 }]],
	[/'Sem fase'\) rotulo, COALESCE\(fa\.COR, 0\) cor, COUNT/, [
		{ fase: 33, rotulo: 'Fechamento', cor: 0, quantidade: 7 }, { fase: 31, rotulo: 'Primeiro contato', cor: 255, quantidade: 4 }, { fase: 0, rotulo: 'Sem fase', cor: 0, quantidade: 1 },
	]],
	[/DATE_FORMAT\(l\.DATA_CADASTRO, '%Y-%m'\) mes/, [{ mes: painel.mesesDe()[5], quantidade: 20 }]],
	[/DATE_FORMAT\(l\.DATA_CONVERSAO, '%Y-%m'\) mes/, [{ mes: painel.mesesDe()[4], quantidade: 3 }]],
	[/l\.ID_LEAD codigo[\s\S]*retorno/, [{ codigo: 24, nome: 'Arquitetura Traço Livre', retorno: '2026-12-10 10:00', atrasado: 'S', probabilidade: 'FRIA' }]],
	// oportunidades
	[/valor_aberto/, [{ abertas: 4, valor_aberto: 1000.555, atrasadas: 1, valor_atrasado: 200, novas: 3, valor_novas: 600, novas_anterior: 0, encerradas: 2, valor_encerradas: 450 }]],
	[/x\.fase, x\.fase_nome rotulo/, [{ fase: 32, rotulo: 'Proposta', cor: 10, quantidade: 3, total: 800 }, { fase: 31, rotulo: 'Primeiro contato', cor: 20, quantidade: 1, total: 200.555 }]],
	[/x\.status_nome rotulo/, [{ rotulo: 'Ganha', cor: 5, quantidade: 2, total: 450 }]],
	[/x\.colaborador_nome rotulo/, [{ rotulo: 'Juliana Prado', quantidade: 3, total: 900 }]],
	[/SELECT x\.probabilidade, COUNT/, [{ probabilidade: 'QUENTE', quantidade: 3, total: 700 }]],
	[/x\.codigo, x\.descricao, x\.cliente_nome/, [{ codigo: 15, descricao: '{\\rtf1 x}', cliente_nome: 'Bom Lar', previsao: '2026-12-07', total: 571.28, atrasada: 'S', fase_nome: 'Proposta', probabilidade: 'QUENTE' }]],
	[/DATE_FORMAT\(x\.cadastro, '%Y-%m'\) mes/, [{ mes: painel.mesesDe()[5], quantidade: 3 }]],
	[/DATE_FORMAT\(x\.termino, '%Y-%m'\) mes/, [{ mes: painel.mesesDe()[5], quantidade: 2 }]],
	// tarefas
	[/COUNT\(\*\) abertas[\s\S]*FROM publico\.projeto_tarefa t/, [{ abertas: 3, atrasadas: 2, hoje: 1 }]],
	[/t\.ID codigo[\s\S]*FROM publico\.projeto_tarefa t/, [
		{ codigo: 76, titulo: 'Enviar a proposta', prazo: '2026-12-05', tipo: 'O', registro: 15, atrasada: 'S', registro_nome: 'Louças e metais' },
		{ codigo: 86, titulo: 'Confirmar a visita', prazo: null, tipo: 'L', registro: 21, atrasada: 'N', registro_nome: '' },
	]],
];

beforeEach(() => {
	mockConsultas.length = 0;
	mockNegadas = [];
	mockTarefasDisponiveis = true;
	mockRotas = ROTAS();
	jest.clearAllMocks();
});

describe('período, meses e variação', () => {
	test('período padrão de 30 dias, com o período anterior do mesmo tamanho', () => {
		const p = painel.periodoDe({}, new Date(2026, 11, 28));
		expect(p).toEqual({ dias: 30, de: '2026-11-29', ate: '2026-12-28', anterior_de: '2026-10-30', anterior_ate: '2026-11-28' });
	});

	test('aceita só os períodos previstos; outro valor volta ao padrão', () => {
		expect(painel.periodoDe({ periodo: '90' }, new Date(2026, 11, 28))).toMatchObject({ dias: 90, de: '2026-09-30', anterior_de: '2026-07-02', anterior_ate: '2026-09-29' });
		expect(painel.periodoDe({ periodo: '45' }).dias).toBe(painel.PERIODO_PADRAO);
		expect(painel.periodoDe({ periodo: 'x' }).dias).toBe(painel.PERIODO_PADRAO);
	});

	test('os 6 meses da evolução terminam no mês atual e atravessam a virada do ano', () => {
		expect(painel.mesesDe(new Date(2027, 1, 10))).toEqual(['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02']);
	});

	test('variação sobre o período anterior; sem nada antes não há percentual', () => {
		expect(painel.variacao(20, 10)).toBe(100);
		expect(painel.variacao(5, 20)).toBe(-75);
		expect(painel.variacao(3, 0)).toBeNull();
	});
});

describe('GET /crm_painel', () => {
	test('devolve os blocos com os números, as listas e a evolução dos 6 meses', async () => {
		const res = await chamar({ periodo: '90' });
		expect(res.statusCode).toBe(200);
		const { periodo, filtros, estrategias, leads, oportunidades, tarefas, evolucao } = res.corpo;
		expect(periodo.dias).toBe(90);
		expect(filtros).toEqual({ estrategia: null, pessoa: '' });
		expect(estrategias).toEqual([{ codigo: 10, nome: 'Venda consultiva' }, { codigo: 11, nome: 'Balcão' }]);

		expect(leads).toMatchObject({
			bloqueado: false, novos: 20, novos_anterior: 10, novos_variacao: 100, convertidos: 4, novos_convertidos: 5, taxa_conversao: 25,
			abertos: 12, vencidos: 3, quentes: 4, sem_vendedor: 6, retornos_atrasados: 2, retornos_hoje: 1,
		});
		expect(leads.por_origem).toEqual([{ rotulo: 'Feira', quantidade: 11, convertidos: 2 }, { rotulo: 'Sem mídia', quantidade: 9, convertidos: 3 }]);
		expect(leads.por_fase.map((f) => f.rotulo)).toEqual(['Fechamento', 'Primeiro contato', 'Sem fase']);
		expect(leads.por_fase[2].fase).toBeNull();
		expect(leads.retornos).toEqual([{ codigo: 24, nome: 'Arquitetura Traço Livre', retorno: '2026-12-10 10:00', atrasado: 'S', probabilidade: 'FRIA' }]);
		expect(leads.meses).toBeUndefined();

		expect(oportunidades).toMatchObject({
			bloqueado: false, abertas: 4, valor_aberto: 1000.56, atrasadas: 1, valor_atrasado: 200, ticket_medio: 250.14,
			novas: 3, valor_novas: 600, novas_anterior: 0, novas_variacao: null, encerradas: 2, valor_encerradas: 450,
		});
		expect(oportunidades.por_fase).toEqual([
			{ fase: 32, rotulo: 'Proposta', cor: 10, quantidade: 3, total: 800 }, { fase: 31, rotulo: 'Primeiro contato', cor: 20, quantidade: 1, total: 200.56 },
		]);
		expect(oportunidades.por_status).toEqual([{ rotulo: 'Ganha', cor: 5, quantidade: 2, total: 450 }]);
		expect(oportunidades.por_probabilidade).toEqual([
			{ valor: 'QUENTE', rotulo: 'Quente', quantidade: 3, total: 700 }, { valor: 'MEDIA', rotulo: 'Média', quantidade: 0, total: 0 }, { valor: 'FRIA', rotulo: 'Fria', quantidade: 0, total: 0 },
		]);
		// Descrição em RTF do desktop vira texto
		expect(oportunidades.proximas[0]).toMatchObject({ codigo: 15, descricao: 'texto do rtf', cliente: 'Bom Lar', previsao: '2026-12-07', atrasada: 'S' });

		expect(tarefas).toMatchObject({ disponivel: true, abertas: 3, atrasadas: 2, hoje: 1 });
		expect(tarefas.proximas[0]).toMatchObject({ codigo: 76, origem: 'Oportunidade nº 15 — Louças e metais', link: 'crm/oportunidades/view/15', atrasada: 'S' });
		expect(tarefas.proximas[1]).toMatchObject({ codigo: 86, prazo: null, origem: 'Lead nº 21', link: 'crm/leads/view/21' });

		expect(evolucao).toHaveLength(6);
		expect(evolucao[5]).toEqual({ mes: painel.mesesDe()[5], leads_novos: 20, leads_convertidos: 0, oportunidades_novas: 3, oportunidades_encerradas: 2 });
		expect(evolucao[4]).toMatchObject({ leads_novos: 0, leads_convertidos: 3 });
	});

	test('as datas do período entram nas consultas e as tarefas são só as do usuário, dos registros que ele vê', async () => {
		await chamar({});
		const p = painel.periodoDe({});
		const resumoLeads = mockConsultas.find((c) => /novos_anterior[\s\S]*FROM crm_lead l/.test(c.sql));
		expect(resumoLeads.repl).toMatchObject({ p_de: p.de, p_ate: p.ate, a_de: p.anterior_de, a_ate: p.anterior_ate });
		const tarefas = mockConsultas.find((c) => /COUNT\(\*\) abertas/.test(c.sql));
		expect(tarefas.sql).toContain("t.CRM_TIPO IN ('O', 'L') AND t.RESPONSAVEL_ID = :eu");
		expect(tarefas.sql).toContain('VISIVEIS_OL');
		expect(tarefas.repl).toEqual({ eu: 7, abertas: ['A', 'E', 'I', 'R'] });
	});

	test('sem a 191.01 o bloco de leads volta bloqueado com a mensagem, sem 403; as oportunidades continuam', async () => {
		mockNegadas = ['191.01'];
		const res = await chamar({});
		expect(res.statusCode).toBe(200);
		expect(res.corpo.leads).toEqual({ bloqueado: true, mensagem: 'Sem a permissão 191.01' });
		expect(res.corpo.oportunidades.bloqueado).toBe(false);
		expect(res.corpo.evolucao[5]).toMatchObject({ leads_novos: null, leads_convertidos: null, oportunidades_novas: 3 });
		expect(mockConsultas.some((c) => /FROM crm_lead l/.test(c.sql))).toBe(false);
		// As tarefas ficam só com as das oportunidades
		expect(mockConsultas.find((c) => /COUNT\(\*\) abertas/.test(c.sql)).sql).toMatch(/VISIVEIS_O$/);
	});

	test('sem a 190.01 o bloco de oportunidades volta bloqueado com o caminho da permissão', async () => {
		mockNegadas = ['190.01'];
		const res = await chamar({});
		expect(res.corpo.oportunidades.bloqueado).toBe(true);
		expect(res.corpo.oportunidades.mensagem).toContain('190 - CRM Lista de Oportunidades');
		expect(res.corpo.oportunidades.mensagem).toContain('(190.01)');
		expect(res.corpo.leads.bloqueado).toBe(false);
		expect(mockConsultas.some((c) => /FROM crm_oportunidade o/.test(c.sql))).toBe(false);
	});

	test('sem nenhuma das duas, as tarefas voltam zeradas sem consultar', async () => {
		mockNegadas = ['190.01', '191.01'];
		const res = await chamar({});
		expect(res.corpo.tarefas).toEqual({ disponivel: true, abertas: 0, atrasadas: 0, hoje: 0, proximas: [] });
		expect(mockConsultas.some((c) => /projeto_tarefa/.test(c.sql))).toBe(false);
	});

	test('base sem as tarefas do CRM: bloco indisponível', async () => {
		mockTarefasDisponiveis = false;
		const res = await chamar({});
		expect(res.corpo.tarefas.disponivel).toBe(false);
	});

	test('com a estratégia, o filtro vai para as condições das listagens e as fases seguem a ordem dela', async () => {
		const res = await chamar({ estrategia: '10' });
		expect(res.corpo.filtros.estrategia).toBe(10);
		expect(lead.condicoes).toHaveBeenCalledWith({ estrategia: 10 }, expect.anything());
		expect(oportunidade.condicoes).toHaveBeenCalledWith({ estrategia: 10 }, expect.anything());
		expect(res.corpo.leads.por_fase.map((f) => f.fase)).toEqual([31, 33, null]);
		expect(res.corpo.oportunidades.por_fase.map((f) => f.fase)).toEqual([31, 32]);
	});

	test('estratégia de empresa não liberada (fora da lista do usuário) é ignorada', async () => {
		const res = await chamar({ estrategia: '99' });
		expect(res.corpo.filtros.estrategia).toBeNull();
		expect(lead.condicoes).toHaveBeenCalledWith({ estrategia: '' }, expect.anything());
		expect(lead.fasesDa).not.toHaveBeenCalled();
	});

	test('visão "só os meus": leads em que sou vendedor, operador ou captador e oportunidades em que sou colaborador ou responsável', async () => {
		const res = await chamar({ pessoa: 'eu' });
		expect(res.corpo.filtros.pessoa).toBe('eu');
		const leads = mockConsultas.find((c) => /novos_anterior[\s\S]*FROM crm_lead l/.test(c.sql));
		expect(leads.sql).toContain('(l.lig_id_responsavel = 7 OR l.lig_id_operador = 7 OR l.LIG_ID_CAPTADOR = 7)');
		const ops = mockConsultas.find((c) => /valor_aberto/.test(c.sql));
		expect(ops.sql).toContain('(o.LIG_ID_COLABORADOR = 7 OR o.COLABORADOR_RESPONSAVEL_ID = 7)');
		// Sem a visão, a condição não entra
		mockConsultas.length = 0;
		await chamar({ pessoa: 'outro' });
		expect(mockConsultas.some((c) => /lig_id_responsavel = 7/.test(c.sql))).toBe(false);
	});

	test('erro na consulta responde 500 com a mensagem do painel', async () => {
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		mockRotas = [[/crm_estrategia est/, () => { throw new Error('banco fora'); }]];
		const res = await chamar({});
		expect(res.statusCode).toBe(500);
		expect(res.corpo).toEqual({ message: 'Erro ao carregar o painel do CRM.' });
		erro.mockRestore();
	});
});
