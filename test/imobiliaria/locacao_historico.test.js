/*
 * Testes do histórico de locações (services/imobiliaria/locacao_historico.js e o controller), sem banco: listagem
 * (busca, filtros, empresas liberadas), texto RTF do desktop convertido, inclusão e alteração só do manual (422 com os
 * problemas), exclusão tudo ou nada (409 com os automáticos), 403 sem a permissão 459.01 e a auditoria.
 * Rodar: npx jest test/imobiliaria/locacao_historico
 */
const mockEstado = { regras: [], executados: [] };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', config: () => '0' }));
const mockPermissoes = new Set(['459.01']);
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/imobiliaria/locacao_filtros', () => ({
	...jest.requireActual('../../controllers/imobiliaria/locacao_filtros'),
	empresasLiberadas: jest.fn(async () => [{ filial: 1, nome: 'Matriz' }]),
}));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const historico = require('../../services/imobiliaria/locacao_historico');
const controller = require('../../controllers/imobiliaria/locacao_historico');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const quando = (padrao, resposta) => mockEstado.regras.unshift([padrao, resposta]);
const consultas = [];
beforeEach(() => {
	mockEstado.regras = [];
	mockEstado.executados = [];
	consultas.length = 0;
	mockPermissoes.clear();
	mockPermissoes.add('459.01');
	jest.clearAllMocks();
	filiais.condicao.mockImplementation(async () => '');
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = espaco(sql);
		if (/^(INSERT|UPDATE|DELETE)/i.test(s)) {
			mockEstado.executados.push({ sql: s, repl: opcoes.replacements || {} });
			return /^INSERT/i.test(s) ? [77, 1] : [1, 1];
		}
		consultas.push({ sql: s, repl: opcoes.replacements || {} });
		const regra = mockEstado.regras.find(([p]) => p.test(s));
		if (!regra) return [];
		return typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}, s) : regra[1];
	});
});
function resposta() {
	const r = { statusCode: 200, corpo: null };
	r.status = jest.fn((x) => { r.statusCode = x; return r; });
	r.json = jest.fn((c) => { r.corpo = c; return r; });
	return r;
}
const req = (extra = {}) => ({ userId: 5, query: {}, params: { id: '50' }, body: {}, ...extra });
const sqls = () => mockEstado.executados.map((e) => e.sql);

const RTF = '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\fnil\\fcharset0 Segoe UI;}}\r\n\\viewkind4\\uc1\\pard\\lang1046\\f0\\fs18 Opera\\\'e7\\\'e3o abriu\r\n\\par Base de c\\\'e1lculo\r\n\\par }\r\n\u0000';
const linha = (extra = {}) => ({
	codigo: 50, locacao: 120, filial: 1, empresa_nome: 'Matriz', locatario: 9, locatario_nome: 'Loja Fictícia Ltda', locatario_fantasia: 'Loja',
	locacao_situacao: 'A', tipo: 'M', mensagem: 'Pediu segunda via', usuario: 5, usuario_nome: 'ANA', data: '2026-11-30', hora: '10:15',
	data_alteracao: '2026-11-30', imoveis: '012, 013', ...extra,
});

describe('leitura e listagem', () => {
	test('texto RTF do desktop vira texto simples', () => {
		expect(historico.textoDoHistorico(RTF)).toBe('Operação abriu\nBase de cálculo');
		expect(historico.textoDoHistorico('Desativação. Motivo: ENCERRADO')).toBe('Desativação. Motivo: ENCERRADO');
	});

	test('listagem: busca por número procura locação e registro, filtros e empresas liberadas', async () => {
		filiais.condicao.mockImplementation(async () => ' AND L.LIG_ID_FILIAL IN (1)');
		quando(/^SELECT COUNT\(\*\) total/, [{ total: 1, manuais: 1 }]);
		quando(/^SELECT A\.ID_AUDITORIA codigo/, [linha({ mensagem: RTF })]);
		const res = resposta();
		await controller.index(req({ query: { texto: '120', tipo: 'M', inicio: '2026-01-01', fim: '2026-12-31' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(1);
		expect(res.corpo.data[0].mensagem).toBe('Operação abriu\nBase de cálculo');
		expect(res.corpo.data[0].formatado).toBe(true);
		const contagem = consultas.find((c) => /^SELECT COUNT/.test(c.sql));
		expect(contagem.sql).toContain('L.LIG_ID_FILIAL IN (1)');
		expect(contagem.sql).toContain('A.LIG_ID_LOCACAO = :numeroBusca');
		expect(contagem.sql).toContain("IF(A.TIPO_REGISTRO = 'M', 'M', 'A') = :tipo");
		expect(contagem.repl).toMatchObject({ tipo: 'M', inicio: '2026-01-01', fim: '2026-12-31', numeroBusca: 120 });
	});

	test('busca escapa % e _ do texto', async () => {
		quando(/^SELECT COUNT\(\*\) total/, [{ total: 0, manuais: 0 }]);
		await controller.index(req({ query: { texto: '50%_x', somente_total: '1' } }), resposta());
		expect(consultas[0].repl.texto).toBe('%50\\%\\_x%');
	});

	test('sem a permissão 459.01: 403 com o caminho', async () => {
		mockPermissoes.clear();
		const res = resposta();
		await controller.index(req(), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('459 - Auditoria locação');
	});

	test('registro de contrato excluído aparece como tal', async () => {
		quando(/^SELECT A\.ID_AUDITORIA codigo/, [linha({ locacao_situacao: 'X', filial: null, locatario: null, locatario_nome: null, tipo: 'A' })]);
		const r = await historico.lerOuFalhar(50);
		expect(r.locacao_situacao).toBe('X');
		expect(r.tipo_nome).toBe('Automático');
	});
});

describe('gravação', () => {
	test('inclusão: manual, com usuário, data e hora da gravação; auditoria', async () => {
		quando(/^SELECT L\.ID_LOCACAO FROM locacoes L/, [{ ID_LOCACAO: 120 }]);
		quando(/^SELECT A\.ID_AUDITORIA codigo/, [linha({ codigo: 77 })]);
		const res = resposta();
		await controller.create(req({ body: { locacao: 120, mensagem: '  Pediu segunda via\r\n do contrato ' } }), res);
		expect(res.statusCode).toBe(201);
		const ins = mockEstado.executados.find((e) => /^INSERT INTO locacao_auditoria/.test(e.sql));
		expect(ins.sql).toContain("'M'");
		expect(ins.repl).toMatchObject({ locacao: 120, usuario: 5, mensagem: 'Pediu segunda via\n do contrato' });
		expect(ins.repl.hora).toMatch(/^\d{2}:\d{2}:\d{2}$/);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'locacao_auditoria', acao: 'I', registroId: 77 }));
	});

	test('inclusão: 422 com todos os problemas (locação de empresa não liberada, texto vazio)', async () => {
		const res = resposta();
		await controller.create(req({ body: { locacao: 999, mensagem: '   ' } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Escreva o histórico.', 'Locação 999 não encontrada nas empresas liberadas para você.']);
		expect(sqls()).toHaveLength(0);
	});

	test('inclusão: texto acima de 5.000 caracteres', async () => {
		quando(/^SELECT L\.ID_LOCACAO FROM locacoes L/, [{ ID_LOCACAO: 120 }]);
		const res = resposta();
		await controller.create(req({ body: { locacao: 120, mensagem: 'x'.repeat(5001) } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros[0]).toContain('5.000');
	});

	test('alteração do manual: grava texto simples e só a data da alteração', async () => {
		quando(/^SELECT L\.ID_LOCACAO FROM locacoes L/, [{ ID_LOCACAO: 121 }]);
		quando(/^SELECT A\.ID_AUDITORIA codigo/, [linha({ mensagem: RTF })]);
		const res = resposta();
		await controller.update(req({ body: { locacao: 121, mensagem: 'Operação abriu no dia 10' } }), res);
		expect(res.statusCode).toBe(200);
		const upd = mockEstado.executados.find((e) => /^UPDATE locacao_auditoria/.test(e.sql));
		expect(upd.sql).toContain("TIPO_REGISTRO = 'M'");
		expect(upd.sql).not.toContain('LIG_ID_USUARIO');
		expect(upd.sql).not.toContain('DATA_REGISTRO');
		expect(upd.repl).toMatchObject({ locacao: 121, mensagem: 'Operação abriu no dia 10', codigo: 50 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A' }));
	});

	test('alteração do automático: 422 e nada gravado', async () => {
		quando(/^SELECT A\.ID_AUDITORIA codigo/, [linha({ tipo: 'A', mensagem: 'Aprovação do contrato de locação nr.120.' })]);
		const res = resposta();
		await controller.update(req({ body: { locacao: 120, mensagem: 'outro texto' } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('automático');
		expect(sqls()).toHaveLength(0);
	});

	test('registro de empresa não liberada: 404', async () => {
		filiais.condicao.mockImplementation(async () => ' AND L.LIG_ID_FILIAL IN (2)');
		const res = resposta();
		await controller.read(req(), res);
		expect(res.statusCode).toBe(404);
		expect(consultas[0].sql).toContain('L.LIG_ID_FILIAL IN (2)');
	});
});

describe('exclusão', () => {
	test('tudo ou nada: com um automático selecionado, 409 e nada excluído', async () => {
		quando(/^SELECT A\.ID_AUDITORIA codigo/, (r) => [linha({ codigo: r.codigo, tipo: r.codigo === 51 ? 'A' : 'M' })]);
		const res = resposta();
		await controller.delete(req({ params: { id: '50,51' } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados).toHaveLength(1);
		expect(res.corpo.bloqueados[0].codigo).toBe(51);
		expect(sqls()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('manuais: exclui todos e registra a auditoria de cada um', async () => {
		quando(/^SELECT A\.ID_AUDITORIA codigo/, (r) => [linha({ codigo: r.codigo })]);
		const res = resposta();
		await controller.delete(req({ params: { id: '50,52' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toBe('2 registros excluídos.');
		const del = mockEstado.executados.find((e) => /^DELETE FROM locacao_auditoria/.test(e.sql));
		expect(del.sql).toContain("TIPO_REGISTRO = 'M'");
		expect(del.repl.codigos).toEqual([50, 52]);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	});

	test('registro que não existe: 404 e nada excluído', async () => {
		const res = resposta();
		await controller.delete(req({ params: { id: '60' } }), res);
		expect(res.statusCode).toBe(404);
		expect(sqls()).toHaveLength(0);
	});
});

describe('relatório da locação', () => {
	test('contrato excluído: só os registros', async () => {
		quando(/^SELECT A\.ID_AUDITORIA codigo/, [linha({ locacao_situacao: 'X', tipo: 'A' })]);
		const r = await historico.historicoDaLocacao(120);
		expect(r.locacao).toBeNull();
		expect(r.registros).toHaveLength(1);
	});

	test('locação sem registro e fora das empresas: 404', async () => {
		await expect(historico.historicoDaLocacao(500)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});
