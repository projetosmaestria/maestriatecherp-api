/*
 * Portal do cliente do projeto — página do cliente sem login (controllers/geral/projeto_portal_publico.js), sem banco:
 * 404 genérico (token inválido, revogado, vencido, projeto encerrado), o JSON da página sem campos proibidos (valores,
 * custos, horas, saúde, descrição, equipe, códigos internos), autor dos comentários como o cliente vê, aprovação
 * (só da tarefa em revisão aguardando) e pedido de ajuste (motivo obrigatório; volta para "Em andamento" com a versão).
 * Rodar: npx jest test/geral/projeto_portal_publico
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn(async (fn) => fn('trx')) }));
jest.mock('../../utils/banco_empresa', () => {
	class ErroSemEmpresa extends Error {}
	return { prefixo: () => 'dp', banco: (s) => `dp_${s}`, porEmpresa: (criar) => { const c = criar(); return () => c; }, ErroSemEmpresa };
});
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));
jest.mock('../../utils/projeto_saude', () => ({ disponivel: jest.fn(async () => true), fisicoDoProjeto: jest.fn(async () => ({ fisico: 51.4, base: 'tarefas' })) }));
jest.mock('../../utils/projeto_portal', () => ({ ...jest.requireActual('../../utils/projeto_portal'), disponivel: jest.fn(async () => true), agora: () => '2026-12-08 10:00:00' }));
jest.mock('../../controllers/geral/projeto_portal', () => ({
	_interno: {
		carregarProjeto: jest.fn(),
		acompanharInativo: jest.fn(async () => {}),
		LOG: { tabela: 'projeto', entidade: 'Projeto', rotulos: { portal: 'Portal do cliente' } },
	},
}));
jest.mock('../../controllers/geral/projeto_tarefa', () => ({
	_interno: {
		LOG: { tabela: 'projeto_tarefa', entidade: 'Tarefa', rotulos: {} }, ROTULOS: {},
		SITUACAO_NOME: { R: 'Em revisão', E: 'Em andamento' }, recalcularMae: jest.fn(async () => {}),
	},
}));

const db = require('../../databases/sq_publico');
const notificacao = require('../../utils/notificacao');
const auditoria = require('../../utils/auditoria');
const regras = require('../../utils/projeto_portal');
const linkCalc = require('../../services/compras/cotacao_link');
const { _interno: interno } = require('../../controllers/geral/projeto_portal');
const ctrl = require('../../controllers/geral/projeto_portal_publico');

const TOKEN = 'A'.repeat(43);
const HASH = linkCalc.hashToken(TOKEN);
const PROJETO = {
	id: 12, descricao: 'Implantação das lojas', ativo: 'S', cliente_id: 5, responsavel_id: 2, nome_responsavel: 'Carla Duarte',
	nome_cliente: 'Construtora Ipê', inicio_previsto: '2026-10-09', fim_previsto: '2026-12-30', inicio_real: '2026-10-14', fim_real: null,
};
const TAREFA = (o = {}) => ({
	id: 8, pai_id: null, tipo: 'T', titulo: 'Fachada', situacao: 'R', percentual: 90, inicio_previsto: '2026-12-02', fim_previsto: '2026-12-11',
	inicio_real: '2026-12-03', fim_real: null, pede_aprovacao: 'S', aprovacao_situacao: null, aprovacao_em: null, aprovacao_pessoa: null,
	responsavel_id: 3, atividade_id: 22, versao: 4, ...o,
});
let banco;

beforeEach(() => {
	jest.clearAllMocks();
	process.env.LINK_PUBLICO_CHAVE_FRONT = 'c'.repeat(40);
	interno.carregarProjeto.mockImplementation(async () => banco.projeto);
	banco = {
		projeto: { ...PROJETO },
		link: { id: 1, projeto_id: 12, filial: 1, nome: 'Fernanda', hash: HASH, expira_em: '2027-03-01 00:00:00', revogado_em: null, projeto_inativo_em: null },
		tarefas: [TAREFA(), TAREFA({ id: 9, tipo: 'M', titulo: 'Inauguração', situacao: 'A', pede_aprovacao: 'N', percentual: 0, inicio_real: '2026-12-01' }),
			TAREFA({ id: 4, titulo: 'Rede', situacao: 'I', pede_aprovacao: 'N', percentual: 45 })],
		registros: [
			{ id: 100, tarefa_id: 8, tipo: 'C', evento: 'comentario', texto: 'Segue a planta.', usuario_id: 0, link_id: 1, autor_externo: 'Fernanda', data_hora: '2026-12-08 09:00:00' },
			{ id: 101, tarefa_id: 8, tipo: 'C', evento: 'comentario', texto: 'Ajustado.', usuario_id: 3, link_id: null, autor_externo: null, data_hora: '2026-12-08 09:30:00' },
			{ id: 102, tarefa_id: null, tipo: 'C', evento: 'comentario', texto: 'Visita na quinta.', usuario_id: 2, link_id: null, autor_externo: null, data_hora: '2026-12-08 09:40:00' },
		],
		anexos: [{ id: 50, registro_id: 100, nome: 'planta.pdf', mime: 'application/pdf', tamanho: 2500, miniatura: 'N' }],
		updates: [], inserts: [],
	};
	db.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = sql.trim();
		if (/FROM dp_publico\.projeto_portal_link l WHERE l\.TOKEN_HASH/.test(s)) return banco.link && banco.link.hash === opcoes.replacements.hash ? [banco.link] : [];
		if (/FROM dp_publico\.projeto_portal_link WHERE ID = :id/.test(s)) return [banco.link];
		if (/FROM dp_publico\.projeto_tarefa t/.test(s) && /VISIVEL_CLIENTE = 'S'/.test(s)) return banco.tarefas;
		if (/FROM dp_publico\.projeto_registro r/.test(s)) return banco.registros;
		if (/FROM dp_publico\.projeto_anexo a WHERE a\.REGISTRO_ID IN/.test(s)) return banco.anexos;
		if (/FROM dp_principal\.empresas/.test(s)) return [{ filial: 1, nome: 'Exemplo Materiais', cidade: 'Maringá', uf: 'PR', telefone: '(44) 3000-1500' }];
		if (/^UPDATE dp_publico\.projeto_tarefa/.test(s)) { banco.updates.push({ s, r: opcoes.replacements }); return [{ affectedRows: banco.semMudanca ? 0 : 1 }]; }
		if (/^INSERT INTO dp_publico\.projeto_registro/.test(s)) { banco.inserts.push(opcoes.replacements); return [200, 1]; }
		return [];
	});
});

function pedir(acao, body = {}) {
	return new Promise((ok) => {
		const res = {
			statusCode: 200, headersSent: false, cabecalhos: {},
			status(s) { this.statusCode = s; return this; },
			set(k, v) { if (typeof k === 'object') Object.assign(this.cabecalhos, k); else this.cabecalhos[k] = v; return this; },
			json(d) { ok({ status: this.statusCode, corpo: d }); return this; },
			send(d) { ok({ status: this.statusCode, corpo: d }); return this; },
		};
		const req = { headers: {}, body: { token: TOKEN, ...body }, ipVisitante: `198.51.100.${Math.floor(Math.random() * 200)}`, navegadorVisitante: 'teste', path: `/${acao}` };
		Promise.resolve(ctrl[acao](req, res));
	});
}

describe('link', () => {
	test('válido: conferir 204', async () => {
		expect((await pedir('conferir')).status).toBe(204);
	});

	test('token fora do formato, desconhecido, revogado, vencido e projeto encerrado: o mesmo 404', async () => {
		const mensagens = new Set();
		const casos = [
			() => pedir('abrir', { token: 'curto' }),
			() => pedir('abrir', { token: 'B'.repeat(43) }),
			() => { banco.link.revogado_em = '2026-12-01 00:00:00'; return pedir('abrir'); },
			() => { banco.link.revogado_em = null; banco.link.expira_em = '2026-12-01 00:00:00'; return pedir('abrir'); },
			() => { banco.link.expira_em = '2027-03-01 00:00:00'; banco.projeto.fim_real = '2026-10-01'; return pedir('abrir'); },
		];
		for (const caso of casos) {
			const r = await caso();
			expect(r.status).toBe(404);
			mensagens.add(r.corpo.message);
		}
		expect(mensagens.size).toBe(1);
	});

	test('projeto cancelado: grava quando foi visto inativo e ainda abre (30 dias)', async () => {
		banco.projeto.ativo = 'N';
		const r = await pedir('conferir');
		expect(r.status).toBe(204);
		expect(interno.acompanharInativo).toHaveBeenCalled();
	});
});

describe('página', () => {
	test('só o que o cliente pode ver', async () => {
		const r = await pedir('abrir');
		expect(r.status).toBe(200);
		const d = r.corpo;
		expect(d.projeto).toMatchObject({ nome: 'Implantação das lojas', responsavel: 'Carla Duarte', percentual: 51, situacao: 'Em andamento' });
		expect(d.marcos.map((m) => m.titulo)).toEqual(['Inauguração']);
		expect(d.marcos[0].inicio_real).toBeNull(); // marco ainda planejado
		expect(d.tarefas.map((t) => t.titulo)).toEqual(['Fachada', 'Rede']);
		expect(d.tarefas[1].situacao).toBe('Em andamento'); // impedida
		expect(d.tarefas[0]).toMatchObject({ aprovacao: 'P', pode_responder: true });
		// Nenhum código interno, valor, hora, saúde, descrição nem gente da equipe além do responsável
		const texto = JSON.stringify(d);
		for (const proibido of ['"id"', 'responsavel_id', 'usuario_id', 'horas', 'custo', 'valor', 'saude', 'descricao', 'versao', 'atividade', 'link_id', 'hash', 'filial', '"email"']) {
			expect(texto).not.toContain(proibido);
		}
		expect(texto).not.toContain(HASH);
		expect(texto).not.toContain(TOKEN);
	});

	test('autores: cliente pelo nome, responsável do projeto pelo nome, demais como "Equipe <empresa>"', async () => {
		const { comentarios } = (await pedir('abrir')).corpo;
		expect(comentarios.map((c) => [c.autor, c.do_cliente])).toEqual([
			['Fernanda', true], ['Equipe Exemplo Materiais', false], ['Carla Duarte', false],
		]);
		expect(comentarios[0].arquivos[0]).toMatchObject({ nome: 'planta.pdf', imagem: false });
		expect(comentarios[0].arquivos[0].chave).toMatch(/^a[a-f0-9]{20}$/);
		expect(comentarios[2].tarefa).toBeNull();
	});

	test('abrir registra o acesso', async () => {
		await pedir('abrir');
		const sqls = db.query.mock.calls.map((c) => c[0]);
		expect(sqls.some((s) => /INSERT INTO dp_publico\.projeto_portal_acesso/.test(s))).toBe(true);
		expect(sqls.some((s) => /ACESSOS = ACESSOS \+ 1/.test(s))).toBe(true);
	});
});

describe('aprovação e ajuste', () => {
	const chave8 = () => regras.chave(HASH, 'T', 8);

	test('tarefa de outro link (chave errada): 404', async () => {
		expect((await pedir('aprovar', { tarefa: regras.chave('outro', 'T', 8) })).status).toBe(404);
	});

	test('aprovar: grava a resposta (sem concluir), registra e avisa os responsáveis da tarefa e do projeto', async () => {
		const r = await pedir('aprovar', { tarefa: chave8(), texto: 'Ficou ótimo.' });
		expect(r.status).toBe(200);
		const u = banco.updates[0];
		expect(u.s).toMatch(/APROVACAO_SITUACAO = 'A'/);
		expect(u.s).not.toMatch(/SITUACAO = 'C'/);
		expect(u.r).toMatchObject({ id: 8, versao: 4, pessoa: 'Fernanda', link: 1 });
		expect(banco.inserts[0]).toMatchObject({ tipo: 'E', evento: 'aprovacao', link: 1, autor: 'Fernanda' });
		expect(notificacao.criar.mock.calls.map((c) => c[0]).sort()).toEqual([2, 3]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ origemAuditoria: 'PORTAL_CLIENTE', userId: 0 }), expect.objectContaining({ tabela: 'projeto_tarefa', registroId: 8 }));
	});

	test('já respondida ou fora da revisão: 409', async () => {
		banco.tarefas[0] = TAREFA({ aprovacao_situacao: 'A' });
		expect((await pedir('aprovar', { tarefa: chave8() })).status).toBe(409);
		banco.tarefas[0] = TAREFA({ situacao: 'E' });
		expect((await pedir('ajuste', { tarefa: chave8(), motivo: 'x' })).status).toBe(409);
		expect(banco.updates).toHaveLength(0);
	});

	test('alterada ao mesmo tempo (versão): 409', async () => {
		banco.semMudanca = true;
		expect((await pedir('aprovar', { tarefa: chave8() })).status).toBe(409);
		expect(banco.inserts).toHaveLength(0);
	});

	test('ajuste: motivo obrigatório', async () => {
		const r = await pedir('ajuste', { tarefa: chave8(), motivo: '   ' });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toMatch(/ajustado/);
	});

	test('ajuste: volta para "Em andamento" com a versão nova e recalcula a tarefa-mãe', async () => {
		banco.tarefas[0] = TAREFA({ pai_id: 2 });
		const T = require('../../controllers/geral/projeto_tarefa')._interno;
		const r = await pedir('ajuste', { tarefa: chave8(), motivo: 'Trocar a cor da faixa.' });
		expect(r.status).toBe(200);
		expect(banco.updates[0].s).toMatch(/SITUACAO = 'E'/);
		expect(banco.updates[0].s).toMatch(/VERSAO = VERSAO \+ 1/);
		expect(banco.inserts[0]).toMatchObject({ evento: 'ajuste' });
		expect(banco.inserts[0].texto).toContain('Trocar a cor da faixa.');
		expect(T.recalcularMae).toHaveBeenCalledWith(2, 'trx');
	});
});

describe('comentário', () => {
	test('sem texto e sem arquivo: 422; arquivo de envio desconhecido: 422', async () => {
		expect((await pedir('comentar', { texto: '' })).status).toBe(422);
		const r = await pedir('comentar', { texto: 'oi', arquivos: ['f'.repeat(32)] });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toMatch(/Anexe de novo/);
	});

	test('no projeto: grava visível ao cliente com o nome da pessoa e avisa o responsável do projeto', async () => {
		const r = await pedir('comentar', { texto: 'Podemos marcar a visita?' });
		expect(r.status).toBe(201);
		expect(banco.inserts[0]).toMatchObject({ tipo: 'C', tarefa: null, autor: 'Fernanda', link: 1 });
		expect(notificacao.criar).toHaveBeenCalledWith(2, expect.objectContaining({ link: 'project/project_panel?projeto=12' }));
	});
});

describe('arquivo em partes', () => {
	test('tipo não aceito ou maior que 20 MB: 422 na primeira parte', async () => {
		const conteudo = Buffer.from('abc').toString('base64');
		expect((await pedir('arquivoParte', { nome: 'virus.exe', tamanho: 3, posicao: 0, conteudo })).status).toBe(422);
		expect((await pedir('arquivoParte', { nome: 'grande.pdf', tamanho: 21 * 1024 * 1024, posicao: 0, conteudo })).status).toBe(422);
	});
});
