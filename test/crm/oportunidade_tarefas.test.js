/*
 * Tarefas das oportunidades do CRM sobre a tarefa de projeto (decisões 8 a 14 de 12/12/2026), sem banco: permissões
 * herdadas da oportunidade (190.01 ver, 190.03 criar/alterar/excluir; 403), um só dono (422 com projeto e oportunidade
 * ou nenhum), campos só de projeto recusados (422), empresa da estratégia não liberada (404), participante sempre vê,
 * auditoria da inclusão e da exclusão junto com a oportunidade, resumo para a prévia e o funil (resumoDeVarias).
 * Rodar: npx jest test/crm/oportunidade_tarefas
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), transaction: jest.fn(async (fn) => fn('tx')), escape: (v) => `'${v}'` }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), transaction: jest.fn(async (fn) => fn('tx')) }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));
jest.mock('../../services/geral/projeto_anexos', () => ({ apagar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({
	condicao: jest.fn(async (req, coluna) => (req.supervisor === 'S' ? '' : ` AND ${coluna} IN (1)`)),
}));
const mockPermissoes = new Set();
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
}));

const publico = require('../../databases/sq_publico');
const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const anexos = require('../../services/geral/projeto_anexos');
const tarefa = require('../../controllers/geral/projeto_tarefa');
const CRM = require('../../controllers/crm/oportunidade_tarefas');
const F = require('../../controllers/geral/projeto_tarefa_filtros');
const { compilar } = require('../../utils/filtro_avancado');

// Oportunidades: 15 (empresa 1, liberada), 16 (empresa 2, não liberada). Tarefas: 40 (da 15, responsável 7),
// 41 (da 16, responsável 5), 50 (projeto 6). Usuário da requisição: 5.
const OPORTUNIDADES = { 15: { id: 15, descricao: 'Telhado do galpão', empresa: 1 }, 16: { id: 16, descricao: 'Piso das salas', empresa: 2 } };
const TAREFAS = {
	40: { id: 40, projeto_id: null, crm_tipo: 'O', crm_id: 15, nome_crm: 'Telhado do galpão', titulo: 'Ligar para o cliente', tipo: 'T', situacao: 'A', prioridade: 2, responsavel_id: 7, usuario_id: 7, versao: 1 },
	41: { id: 41, projeto_id: null, crm_tipo: 'O', crm_id: 16, nome_crm: 'Piso das salas', titulo: 'Enviar proposta', tipo: 'T', situacao: 'A', prioridade: 2, responsavel_id: 5, usuario_id: 7, versao: 1 },
	50: { id: 50, projeto_id: 6, crm_tipo: null, crm_id: null, titulo: 'Tarefa do projeto', tipo: 'T', situacao: 'A', prioridade: 2, responsavel_id: 7, usuario_id: 7, versao: 1 },
};
let novoId = 0;

function banco(sql, { replacements: r = {} } = {}) {
	if (/information_schema\.COLUMNS[\s\S]*CRM_TIPO/.test(sql)) return [{ qtd: 2 }];
	if (/information_schema/.test(sql)) return [{ tabelas: 0, colunas: 0 }];
	if (/FROM dp_principal\.crm_oportunidade o LEFT JOIN dp_principal\.crm_estrategia est[\s\S]*WHERE o\.ID_OPORTUNIDADE = :id/.test(sql)) {
		const o = OPORTUNIDADES[r.id];
		if (!o || (/IN \(1\)/.test(sql) && o.empresa !== 1)) return [];
		return [o];
	}
	if (/INSERT INTO dp_publico\.projeto_tarefa \(/.test(sql)) {
		novoId = 99;
		TAREFAS[99] = { id: 99, projeto_id: null, crm_tipo: r.CRM_TIPO, crm_id: r.CRM_ID, nome_crm: 'Telhado do galpão', titulo: r.TITULO, tipo: 'T', situacao: r.SITUACAO, prioridade: r.PRIORIDADE, responsavel_id: r.RESPONSAVEL_ID, usuario_id: 5, versao: 1 };
		return [99, 1];
	}
	if (/proxima FROM/.test(sql)) return [{ proxima: 1 }];
	if (/nome_alterado_por/.test(sql)) return TAREFAS[r.codigo] ? [{ ...TAREFAS[r.codigo] }] : [];
	if (/SELECT t\.CRM_ID op/.test(sql)) {
		return [
			{ op: 15, codigo: 40, titulo: 'Ligar para o cliente', prazo: '2026-12-01', atrasada: 1 },
			{ op: 15, codigo: 42, titulo: 'Visitar a obra', prazo: '2026-12-20', atrasada: 0 },
			{ op: 17, codigo: 43, titulo: 'Sem prazo', prazo: null, atrasada: 0 },
		];
	}
	if (/SELECT COUNT\(\*\) qtd FROM dp_publico\.projeto_tarefa t WHERE t\.CRM_TIPO = 'O'/.test(sql)) return [{ qtd: 3 }];
	if (/SELECT t\.ID id FROM dp_publico\.projeto_tarefa t WHERE t\.CRM_TIPO = 'O'/.test(sql)) return [{ id: 40 }];
	if (/SELECT a\.ARQUIVO arquivo/.test(sql)) return [{ arquivo: 'a/1.png', miniatura: 'a/1_m.png' }];
	if (/FROM dp_publico\.cad_vend WHERE CODIGO IN/.test(sql)) return r.codigos.map((c) => ({ codigo: c, ativo: 'S' }));
	if (/SELECT COUNT\(\*\) total/.test(sql)) return [{ total: 0 }];
	return [];
}

function resposta() {
	const res = { statusCode: 200, corpo: undefined, headersSent: false };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((c) => { res.corpo = c; return res; });
	res.send = jest.fn((c) => { res.corpo = c; return res; });
	return res;
}
const req = (extra = {}) => ({ userId: 5, supervisor: 'N', query: {}, params: {}, body: {}, ...extra });
const permitir = (...codigos) => { mockPermissoes.clear(); codigos.forEach((c) => mockPermissoes.add(c)); };

beforeEach(() => {
	jest.clearAllMocks();
	publico.query.mockImplementation(async (sql, o) => banco(sql, o));
	principal.query.mockImplementation(async (sql, o) => banco(sql, o));
	delete TAREFAS[99];
	mockPermissoes.clear();
});

describe('permissões herdadas da oportunidade (decisão 13)', () => {
	test('lista das tarefas da oportunidade: 403 sem 190.01, 404 com a empresa não liberada', async () => {
		permitir('1045.01');
		let res = resposta();
		await tarefa.index(req({ query: { crm_tipo: 'O', crm_id: '15' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('190.01');

		permitir('190.01');
		res = resposta();
		await tarefa.index(req({ query: { oportunidade: '16' } }), res);
		expect(res.statusCode).toBe(404);

		res = resposta();
		await tarefa.index(req({ query: { crm_tipo: 'O', crm_id: '15' } }), res);
		expect(res.statusCode).toBe(200);
		const sql = publico.query.mock.calls.map(([s]) => s).find((s) => /SELECT COUNT\(\*\) total/.test(s));
		expect(sql).toContain('t.CRM_TIPO = :crm_tipo');
		expect(sql).toContain('t.CRM_ID = :crm_id');
		// Sem a 1045.01: nenhuma tarefa de projeto; do CRM, as de oportunidades liberadas ou em que participa
		expect(sql).toMatch(/\(1 = 0 OR \(t\.CRM_TIPO IS NOT NULL AND/);
	});

	test('sem 1045.01 nem 190.01 a listagem responde 403', async () => {
		const res = resposta();
		await tarefa.index(req(), res);
		expect(res.statusCode).toBe(403);
	});

	test('ler tarefa do CRM: participante sempre vê; os demais precisam da 190.01 e da empresa liberada', async () => {
		// 41: usuário 5 é o responsável (participa), oportunidade de empresa não liberada, sem permissão nenhuma
		let res = resposta();
		await tarefa.read(req({ params: { id: '41' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.crm_rotulo).toBe('Oportunidade nº 16 — Piso das salas');
		expect(res.corpo.crm_link).toBe('crm/oportunidades/view/16');
		expect(res.corpo.pode_alterar).toBe(false);

		// 40: não participa, sem 190.01 → 403
		res = resposta();
		await tarefa.read(req({ params: { id: '40' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('190.01');

		permitir('190.01');
		res = resposta();
		await tarefa.read(req({ params: { id: '40' } }), res);
		expect(res.statusCode).toBe(200);
	});

	test('tarefa de projeto continua exigindo a 1045.01 (a 190.01 não vale)', async () => {
		permitir('190.01', '190.03');
		const res = resposta();
		await tarefa.read(req({ params: { id: '50' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('1045.01');
	});

	test('alterar tarefa do CRM: 403 sem 190.03, 404 com a empresa não liberada', async () => {
		permitir('190.01', '1045.03');
		let res = resposta();
		await tarefa.update(req({ params: { id: '40' }, body: { titulo: 'Novo título' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('190.03');

		permitir('190.01', '190.03');
		res = resposta();
		await tarefa.situacao(req({ params: { id: '41' }, body: { situacao: 'E' } }), res);
		expect(res.statusCode).toBe(404);
	});

	test('excluir tarefa do CRM exige 190.03 (a 1045.04 não vale); tudo ou nada', async () => {
		permitir('190.01', '1045.04');
		const res = resposta();
		await tarefa.delete(req({ params: { id: '40' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('190.03');
	});
});

describe('um só dono e só o básico (decisões 8 e 10)', () => {
	test('criar sem 190.03: 403; oportunidade de empresa não liberada: 404', async () => {
		permitir('190.01', '1045.02');
		let res = resposta();
		await tarefa.create(req({ body: { titulo: 'Ligar', oportunidade: 15 } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('190.03');

		permitir('190.03');
		res = resposta();
		await tarefa.create(req({ body: { titulo: 'Ligar', crm_tipo: 'O', crm_id: 16 } }), res);
		expect(res.statusCode).toBe(404);
	});

	test('422 com projeto e oportunidade juntos', async () => {
		permitir('190.03', '1045.02');
		const res = resposta();
		await tarefa.create(req({ body: { titulo: 'Ligar', oportunidade: 15, projeto_id: 6 } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('A tarefa tem um só dono: escolha o projeto ou a oportunidade, não os dois');
	});

	test('422 sem projeto nem oportunidade', async () => {
		permitir('1045.02');
		const res = resposta();
		await tarefa.create(req({ body: { titulo: 'Ligar' } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('Escolha o projeto da tarefa');
	});

	test('422 com campos só de projeto na tarefa da oportunidade', async () => {
		permitir('190.03');
		const res = resposta();
		await tarefa.create(req({
			body: {
				titulo: 'Ligar', oportunidade: 15, atividade_id: 3, tipo: 'M', horas_previstas: '4', visivel_cliente: 'S',
				dependencias: [{ predecessora_id: 50 }], auxiliares: [{ colaborador_id: 2, horas_alocadas: 2 }],
			},
		}), res);
		expect(res.statusCode).toBe(422);
		const msg = res.corpo.erros.find((e) => e.startsWith('Tarefa de oportunidade não tem'));
		['atividade', 'marco', 'predecessoras', 'horas previstas', 'horas alocadas', 'portal do cliente'].forEach((c) => expect(msg).toContain(c));
	});

	test('vazios e "N" dos campos de projeto passam; cria a tarefa da oportunidade com auditoria', async () => {
		permitir('190.03');
		const res = resposta();
		await tarefa.create(req({
			body: { titulo: 'Ligar para o cliente', oportunidade: 15, atividade_id: 0, horas_previstas: '', visivel_cliente: 'N', dependencias: [], fim_previsto: '2026-12-20' },
		}), res);
		expect(res.statusCode).toBe(200);
		const insert = publico.query.mock.calls.find(([s]) => /INSERT INTO dp_publico\.projeto_tarefa \(/.test(s));
		expect(insert[1].replacements).toMatchObject({ PROJETO_ID: null, CRM_TIPO: 'O', CRM_ID: 15, ATIVIDADE_ID: null, HORAS_PREVISTAS: null, VISIVEL_CLIENTE: 'N', TIPO: 'T' });
		// Ordem entre as irmãs pela oportunidade, não pelo projeto
		const ordem = publico.query.mock.calls.find(([s]) => /proxima FROM/.test(s));
		expect(ordem[0]).toContain('CRM_TIPO = :dono_crm_tipo AND CRM_ID = :dono_crm_id');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'projeto_tarefa', registroId: 99, acao: 'I', depois: expect.objectContaining({ oportunidade: 'Oportunidade nº 15 — Telhado do galpão', projeto: '' }),
		}));
		expect(res.corpo.pode_alterar).toBe(true);
	});

	test('o dono não muda na alteração', async () => {
		permitir('190.01', '190.03');
		const res = resposta();
		await tarefa.update(req({ params: { id: '40' }, body: { titulo: 'Ligar', oportunidade: 16 } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toContain('A tarefa não muda de dono (projeto, oportunidade, lead ou título)');
	});
});

describe('listagem: origem e catálogos (decisão 12)', () => {
	test('filtro de origem e oportunidade=N', async () => {
		await CRM.disponivel();
		const { _interno: T } = tarefa;
		const p = T.condicoes({ origem: 'P' }, 5);
		expect(p.where).toContain('(t.CRM_TIPO IS NULL)');
		const o = T.condicoes({ origem: 'O,L' }, 5);
		expect(o.where).toContain('(t.CRM_TIPO IN (:origens_crm))');
		expect(o.repl.origens_crm).toEqual(['O', 'L']);
		const op = T.condicoes({ oportunidade: '15' }, 5);
		expect(op.repl).toMatchObject({ crm_tipo: 'O', crm_id: 15 });
	});

	test('coluna Origem e campos do filtro avançado', async () => {
		await CRM.disponivel();
		expect(F.colunas().origem).toMatchObject({ dado: 'origem_texto', tipo: 'origem' });
		const campos = F.campos();
		expect(campos.origem.sql).toBe("IFNULL(t.CRM_TIPO, 'P')");
		const { sql } = compilar({ op: 'E', itens: [{ campo: 'origem', operador: 'em', valor: ['O'] }] }, campos);
		expect(sql).toContain('t.CRM_TIPO');
		expect(F.ESTRUTURA).toContain('COALESCE(t.PROJETO_ID, 9999999999)');
	});
});

describe('funções para a tela da oportunidade (oportunidade_tarefas.js)', () => {
	test('resumoDeVarias: abertas, atrasadas e a próxima (a primeira da ordem) por oportunidade', async () => {
		const r = await CRM.resumoDeVarias([15, 17, 15, 'x']);
		expect(r).toEqual({
			15: { tarefas_abertas: 2, tarefas_atrasadas: 1, proxima_tarefa: { codigo: 40, titulo: 'Ligar para o cliente', prazo: '2026-12-01' } },
			17: { tarefas_abertas: 1, tarefas_atrasadas: 0, proxima_tarefa: { codigo: 43, titulo: 'Sem prazo', prazo: null } },
		});
		const sql = publico.query.mock.calls.map(([s]) => s).find((s) => /SELECT t\.CRM_ID op/.test(s));
		expect(sql).toContain("t.CRM_TIPO = 'O'");
		expect(sql).toContain("t.SITUACAO IN ('A', 'E', 'I', 'R')");
		expect(sql).toContain("COALESCE(t.FIM_PREVISTO, '9999-12-31'), t.PRIORIDADE DESC, t.ID");
		const chamada = publico.query.mock.calls.find(([s]) => /SELECT t\.CRM_ID op/.test(s));
		expect(chamada[1].replacements.lista).toEqual([15, 17]);
	});

	test('resumoDeVarias sem ids não consulta; sem as colunas do CRM devolve {}', async () => {
		expect(await CRM.resumoDeVarias([])).toEqual({});
		expect(publico.query.mock.calls.some(([s]) => /SELECT t\.CRM_ID op/.test(s))).toBe(false);
		CRM._interno.esquecer();
		publico.query.mockImplementation(async (sql) => (/information_schema/.test(sql) ? [{ qtd: 0 }] : []));
		expect(await CRM.resumoDeVarias([15])).toEqual({});
		expect(await CRM.contar(15)).toBe(0);
		CRM._interno.esquecer();
	});

	test('contar e excluir junto com a oportunidade (na transação dela), com auditoria depois', async () => {
		expect(await CRM.contar([15])).toBe(3);
		const r = await CRM.excluir(req(), [15], 'tx-principal');
		expect(r.quantidade).toBe(1);
		const apagou = principal.query.mock.calls.find(([s]) => /DELETE FROM dp_publico\.projeto_tarefa WHERE ID IN/.test(s));
		expect(apagou[1]).toMatchObject({ replacements: { ids: [40] }, transaction: 'tx-principal' });
		expect(auditoria.registrar).not.toHaveBeenCalled();
		await r.concluir();
		expect(anexos.apagar).toHaveBeenCalledWith(['a/1.png', 'a/1_m.png']);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'projeto_tarefa', registroId: 40, acao: 'E' }));
	});

	test('GET /projeto_tarefa/crm/O/:id/resumo: 403 sem 190.01, 404 não liberada, resumo com a próxima', async () => {
		let res = resposta();
		await tarefa.crmResumo(req({ params: { tipo: 'O', id: '15' } }), res);
		expect(res.statusCode).toBe(403);

		permitir('190.01');
		res = resposta();
		await tarefa.crmResumo(req({ params: { tipo: 'O', id: '16' } }), res);
		expect(res.statusCode).toBe(404);

		res = resposta();
		await tarefa.crmResumo(req({ params: { tipo: 'O', id: '15' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({
			registro: { tipo: 'O', id: 15, rotulo: 'Oportunidade nº 15 — Telhado do galpão', link: 'crm/oportunidades/view/15' },
			total: 3, tarefas_abertas: 2, tarefas_atrasadas: 1, proxima_tarefa: { codigo: 40 }, pode_criar: false,
			nova_tarefa: 'project/tasks/create?oportunidade=15&voltar=crm%2Foportunidades%2Fview%2F15',
		});
	});
});

describe('observação de encerramento (CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO, decisão 10a de docs/crm/02_tarefas_levantamento.md)', () => {
	const comentarios = () => principal.query.mock.calls.concat(publico.query.mock.calls)
		.filter(([s]) => /INSERT INTO dp_publico\.projeto_registro[\s\S]*'C', 'comentario'/.test(s));
	afterEach(() => jest.restoreAllMocks());

	test('parâmetro = Não: concluir a tarefa do CRM sem a observação responde 422 e não grava nada', async () => {
		jest.spyOn(CRM, 'observacaoObrigatoria').mockResolvedValue(true);
		permitir('190.01', '190.03');
		const res = resposta();
		await tarefa.situacao(req({ params: { id: '40' }, body: { situacao: 'C', versao: 1 } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.codigo).toBe('observacao_conclusao');
		expect(res.corpo.erros[0]).toContain('observação de encerramento');
		const gravou = principal.query.mock.calls.concat(publico.query.mock.calls).some(([s]) => /UPDATE dp_publico\.projeto_tarefa SET/.test(s));
		expect(gravou).toBe(false);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('com a observação: conclui e a observação entra na linha do tempo como comentário', async () => {
		jest.spyOn(CRM, 'observacaoObrigatoria').mockResolvedValue(true);
		permitir('190.01', '190.03');
		principal.query.mockImplementation(async (sql, o) => (/UPDATE dp_publico\.projeto_tarefa SET/.test(sql) ? [null, 1] : banco(sql, o)));
		const res = resposta();
		await tarefa.situacao(req({ params: { id: '40' }, body: { situacao: 'C', versao: 1, observacao_conclusao: '  Cliente aceitou a visita.  ' } }), res);
		expect(res.statusCode).toBe(200);
		const [[, opcoes]] = comentarios();
		expect(opcoes.replacements.texto).toBe('Encerramento: Cliente aceitou a visita.');
		expect(opcoes.replacements.tarefa).toBe(40);
		expect(opcoes.transaction).toBe('tx');
	});

	test('parâmetro = Sim: conclui sem pedir a observação (e sem comentário)', async () => {
		jest.spyOn(CRM, 'observacaoObrigatoria').mockResolvedValue(false);
		permitir('190.01', '190.03');
		principal.query.mockImplementation(async (sql, o) => (/UPDATE dp_publico\.projeto_tarefa SET/.test(sql) ? [null, 1] : banco(sql, o)));
		const res = resposta();
		await tarefa.situacao(req({ params: { id: '40' }, body: { situacao: 'C', versao: 1 } }), res);
		expect(res.statusCode).toBe(200);
		expect(comentarios()).toHaveLength(0);
	});

	test('outras situações não pedem a observação, nem consultam o parâmetro', async () => {
		const espiao = jest.spyOn(CRM, 'observacaoObrigatoria').mockResolvedValue(true);
		permitir('190.01', '190.03');
		principal.query.mockImplementation(async (sql, o) => (/UPDATE dp_publico\.projeto_tarefa SET/.test(sql) ? [null, 1] : banco(sql, o)));
		const res = resposta();
		await tarefa.situacao(req({ params: { id: '40' }, body: { situacao: 'E', versao: 1 } }), res);
		expect(res.statusCode).toBe(200);
		expect(espiao).not.toHaveBeenCalled();
	});

	test('observacaoObrigatoria lê o parâmetro: "N" pede, "S" não pede', async () => {
		jest.restoreAllMocks();
		const consultaColunas = (colunas, valor) => async (sql) => {
			if (/information_schema\.COLUMNS/.test(sql)) return colunas.map((c) => ({ c }));
			if (/CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO v FROM/.test(sql)) return [{ v: valor }];
			return [];
		};
		principal.query.mockImplementation(consultaColunas(['CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO'], 'N'));
		publico.query.mockImplementation(consultaColunas(['CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO'], 'N'));
		expect(await CRM.observacaoObrigatoria()).toBe(true);
		principal.query.mockImplementation(consultaColunas(['CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO'], 'S'));
		publico.query.mockImplementation(consultaColunas(['CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO'], 'S'));
		expect(await CRM.observacaoObrigatoria()).toBe(false);
	});
});
