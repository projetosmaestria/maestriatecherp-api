/*
 * Portal do cliente do projeto — lado da equipe (controllers/geral/projeto_portal.js), sem banco: 403 com o caminho sem
 * 1023.01/1023.08, 409 sem o script, 422 da pessoa e da validade, geração do link (o banco recebe só o SHA-256 e o
 * código sai uma vez em link.codigo), revogar, renovar, envio pelo XKEYchat (409 sem ele, 422 link inválido),
 * resposta da equipe visível ao cliente e auditoria no log do projeto.
 * Rodar: npx jest test/geral/projeto_portal
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, porEmpresa: (criar) => { const c = criar(); return () => c; } }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ smtpDaEmpresa: jest.fn(async () => ({ erro: 'sem smtp' })) }));
jest.mock('../../services/integracao/xkeychat', () => ({
	ativo: jest.fn(async () => true),
	telefone: (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 10 ? `55${d}` : ''; },
}));
jest.mock('../../services/integracao/xkeychat_fila', () => ({ enfileirar: jest.fn(async () => [{ id: 9, ids: [9], situacao: 'PENDENTE' }]), processarAgora: jest.fn() }));
jest.mock('../../utils/projeto_portal', () => ({ ...jest.requireActual('../../utils/projeto_portal'), disponivel: jest.fn(async () => true), agora: () => '2026-12-08 10:00:00' }));

const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const regras = require('../../utils/projeto_portal');
const xkeychat = require('../../services/integracao/xkeychat');
const fila = require('../../services/integracao/xkeychat_fila');
const linkCalc = require('../../services/compras/cotacao_link');
const ctrl = require('../../controllers/geral/projeto_portal');

const PROJETO = { id: 12, descricao: 'Implantação das lojas', ativo: 'S', cliente_id: 5, responsavel_id: 2, fim_real: null, nome_responsavel: 'Carla' };
const LINK = (o = {}) => ({ id: 1, projeto_id: 12, filial: 1, nome: 'Fernanda', email: 'f@exemplo.com.br', telefone: '(44) 99999-1234', expira_em: '2027-03-08 10:00:00', revogado_em: null, ...o });
let banco;

// Relógio do teste no mesmo instante de regras.agora() simulado: situacaoLink usa a hora real como padrão e, sem isto,
// o link renovado por 10 dias (até 18/12/2026) passou a sair vencido depois dessa data.
beforeAll(() => jest.useFakeTimers({ now: new Date('2026-12-08T13:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'clearImmediate', 'queueMicrotask', 'hrtime', 'performance'] }));
afterAll(() => jest.useRealTimers());

beforeEach(() => {
	jest.clearAllMocks();
	banco = { projeto: PROJETO, link: LINK(), inseridos: [], atualizados: [] };
	helper.verificarPermissao.mockImplementation(async () => true);
	regras.disponivel.mockImplementation(async () => true);
	xkeychat.ativo.mockImplementation(async () => true);
	db.query.mockImplementation(async (sql, opcoes = {}) => {
		const r = opcoes.replacements || {};
		if (/FROM dp_publico\.projeto p WHERE p\.ID_PROJETO/.test(sql)) return banco.projeto ? [banco.projeto] : [];
		if (/^INSERT INTO dp_publico\.projeto_portal_link/.test(sql.trim())) { banco.inseridos.push(r); return [55, 1]; }
		if (/^INSERT INTO dp_publico\.projeto_registro/.test(sql.trim())) { banco.inseridos.push(r); return [77, 1]; }
		if (/^UPDATE/.test(sql.trim())) { banco.atualizados.push({ sql, r }); return [{ affectedRows: 1 }]; }
		if (/FROM dp_publico\.projeto_portal_link l WHERE l\.ID = :id/.test(sql)) return banco.link ? [banco.link] : [];
		if (/FROM dp_principal\.empresas/.test(sql)) return [{ filial: 1, nome: 'Exemplo' }];
		if (/FROM dp_publico\.projeto_tarefa WHERE ID = :id AND PROJETO_ID/.test(sql)) return banco.tarefa ? [banco.tarefa] : [];
		return [];
	});
});

function pedir(acao, req = {}) {
	return new Promise((ok) => {
		const res = {
			statusCode: 200, headersSent: false,
			status(s) { this.statusCode = s; return this; },
			json(d) { ok({ status: this.statusCode, corpo: d }); return this; },
		};
		Promise.resolve(ctrl[acao]({ userId: 7, params: { id: '12', link: '1' }, query: {}, body: {}, ...req }, res));
	});
}

describe('permissões', () => {
	test('sem 1023.01: 403 com o caminho', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '1023.01');
		const r = await pedir('painel');
		expect(r.status).toBe(403);
		expect(r.corpo.message).toMatch(/1023 - Projetos \(obras\) &gt; Marcar Consultar \(1023\.01\)/);
	});

	test('sem 1023.08: consulta sim, gerar/revogar/enviar/responder não (403 com o caminho)', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '1023.08');
		const painel = await pedir('painel');
		expect(painel.status).toBe(200);
		expect(painel.corpo.pode_gerenciar).toBe(false);
		for (const acao of ['gerar', 'novoCodigo', 'renovar', 'revogar', 'envio', 'whatsapp', 'email', 'comentar']) {
			const r = await pedir(acao, { body: { nome: 'X', texto: 'oi' } });
			expect(r.status).toBe(403);
			expect(r.corpo.message).toMatch(/Marcar Portal do cliente \(1023\.08\)/);
		}
		expect(banco.inseridos).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('sem o script do portal: 409 sem_portal', async () => {
		regras.disponivel.mockImplementation(async () => false);
		const r = await pedir('painel');
		expect(r.status).toBe(409);
		expect(r.corpo.sem_portal).toBe(true);
	});

	test('projeto inexistente: 404', async () => {
		banco.projeto = null;
		expect((await pedir('painel')).status).toBe(404);
	});
});

describe('gerar o link', () => {
	test('422 sem nome e com validade fora da faixa', async () => {
		const r = await pedir('gerar', { body: { nome: '', validade_dias: 400 } });
		expect(r.status).toBe(422);
		expect(r.corpo.erros).toEqual(expect.arrayContaining([expect.stringMatching(/nome/i), expect.stringMatching(/365/)]));
	});

	test('grava só o hash, devolve o código uma vez e registra no log do projeto', async () => {
		banco.link = LINK({ id: 55 });
		const r = await pedir('gerar', { body: { nome: 'Fernanda', email: 'f@exemplo.com.br', telefone: '(44) 99999-1234', validade_dias: 30 } });
		expect(r.status).toBe(201);
		const codigo = r.corpo.link.codigo;
		expect(linkCalc.tokenComFormato(codigo)).toBe(true);
		const ins = banco.inseridos[0];
		expect(ins.hash).toBe(linkCalc.hashToken(codigo));
		expect(JSON.stringify(banco.inseridos)).not.toContain(codigo);
		expect(ins.expira).toBe('2027-01-07 10:00:00');
		expect(ins.usuario).toBe(7);
		expect(r.corpo.mensagem).toContain('{link}');
		expect(r.corpo.xkeychat).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'projeto', registroId: 12 }));
	});

	test('projeto concluído há mais de 30 dias: 409', async () => {
		banco.projeto = { ...PROJETO, fim_real: '2026-10-01' };
		const r = await pedir('gerar', { body: { nome: 'Fernanda' } });
		expect(r.status).toBe(409);
	});
});

describe('renovar e revogar', () => {
	test('revogar grava quem e quando; revogado de novo: 409', async () => {
		const r = await pedir('revogar');
		expect(r.status).toBe(200);
		expect(banco.atualizados.some((u) => /REVOGADO_EM = :agora, REVOGADO_POR = :usuario/.test(u.sql) && u.r.usuario === 7)).toBe(true);
		banco.link = LINK({ revogado_em: '2026-12-01 10:00:00' });
		expect((await pedir('revogar')).status).toBe(409);
		expect((await pedir('renovar', { body: { validade_dias: 30 } })).status).toBe(409);
	});

	test('renovar: nova validade a partir de hoje', async () => {
		const r = await pedir('renovar', { body: { validade_dias: 10 } });
		expect(r.status).toBe(200);
		expect(r.corpo.vale_ate).toBe('2026-12-18 10:00:00');
	});

	test('link vencido não é enviado (409)', async () => {
		banco.link = LINK({ expira_em: '2026-12-01 00:00:00' });
		expect((await pedir('envio', { body: { canal: 'C' } })).status).toBe(409);
	});
});

describe('envio', () => {
	const URL = `https://sax.exemplo.com.br/portal/${'a'.repeat(90)}`;
	test('canal inválido: 422; copiado: registra', async () => {
		expect((await pedir('envio', { body: { canal: 'Z' } })).status).toBe(422);
		expect((await pedir('envio', { body: { canal: 'C' } })).status).toBe(200);
		expect(banco.atualizados.some((u) => u.r.canal === 'C')).toBe(true);
	});

	test('WhatsApp sem o MaestriaTech Chat: 409 sem_xkeychat; link de outra rota: 422', async () => {
		xkeychat.ativo.mockImplementation(async () => false);
		const sem = await pedir('whatsapp', { body: { link: URL } });
		expect(sem.status).toBe(409);
		expect(sem.corpo.sem_xkeychat).toBe(true);
		xkeychat.ativo.mockImplementation(async () => true);
		expect((await pedir('whatsapp', { body: { link: 'https://x.com/cotacao/abc' } })).status).toBe(422);
	});

	test('WhatsApp pelo MaestriaTech Chat: fila com o link no texto, origem projeto_portal', async () => {
		const r = await pedir('whatsapp', { body: { link: URL } });
		expect(r.status).toBe(200);
		const item = fila.enfileirar.mock.calls[0][0][0];
		expect(item).toMatchObject({ origem: 'projeto_portal', registroTabela: 'projeto', registroId: 12, telefone: '5544999991234' });
		expect(item.texto).toContain(URL);
		expect(fila.processarAgora).toHaveBeenCalledWith([9]);
	});

	test('e-mail sem SMTP: 422 sem_smtp com assunto e corpo (o front abre o programa de e-mail)', async () => {
		const r = await pedir('email', { body: { link: URL } });
		expect(r.status).toBe(422);
		expect(r.corpo).toMatchObject({ sem_smtp: true, para: 'f@exemplo.com.br' });
		expect(r.corpo.corpo).toContain(URL);
	});
});

describe('resposta da equipe', () => {
	test('no projeto: visível ao cliente', async () => {
		const r = await pedir('comentar', { body: { texto: 'Visita na quinta.' } });
		expect(r.status).toBe(201);
		expect(banco.inseridos[0]).toMatchObject({ p: 12, tarefa: null, texto: 'Visita na quinta.', usuario: 7 });
	});

	test('em tarefa que não aparece no portal: 422', async () => {
		banco.tarefa = { id: 8, titulo: 'Fachada', v: 'N', s: 'E' };
		const r = await pedir('comentar', { body: { texto: 'oi', tarefa: 8 } });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toMatch(/Visível ao cliente/);
	});
});
