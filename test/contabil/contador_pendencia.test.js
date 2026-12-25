/*
 * Pendências com o contador (services/contabil/contador_pendencia e o controller), sem banco: permissões, campos, anexos, quem
 * pode o quê em cada situação, exclusão, avisos e o que o contador alcança.
 * Rodar: npx jest test/contabil/contador_pendencia
 */
const mockSqls = [];
const mockRespostas = [];
const mockResponder = async (sql, repl) => {
	mockSqls.push({ sql, repl });
	const r = mockRespostas.find(([regex]) => regex.test(sql));
	if (r && r[1] instanceof Error) throw r[1];
	return r ? (typeof r[1] === 'function' ? r[1](sql, repl) : r[1]) : [];
};
const mockPermissoes = new Set();
jest.mock('../../services/fiscal/dfe/banco', () => ({
	consultar: jest.fn((s, r) => mockResponder(s, r)), executar: jest.fn(async (s, r) => { await mockResponder(s, r); return 1; }), inserir: jest.fn(async (s, r) => { await mockResponder(s, r); return 90; }),
	emTransacao: jest.fn((t, f) => f('tx')), escape: (v) => `'${v}'`,
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, transaction: jest.fn((f) => f({ id: 'tx' })) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', banco: (s) => `teste_${s}` }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn(async () => ' AND p.FILIAL IN (1)'), permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1), garantirEstrutura: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async (c) => mockPermissoes.has(c)) }));
jest.mock('../../services/vendas/anexos_venda', () => ({ tamanhoMaximo: () => 16 * 1024 * 1024, maxPacote: async () => 0 }));

const b = require('../../services/fiscal/dfe/banco');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const pendencias = require('../../services/contabil/contador_pendencia');
const avisos = require('../../services/contabil/contador_pendencia/avisos');
const controller = require('../../controllers/contabil/contador_pendencia');
const { permissaoDaRota } = require('../../utils/contador_rotas');
const { regras } = pendencias;

const empresa = { userId: 7 };
const contador = { userId: 18, contador: true };
const arq = (nome, conteudo) => ({ nome, conteudo: Buffer.from(conteudo).toString('base64') });
const CORPO = { filial: 1, titulo: 'Extrato de novembro', prazo: '2099-12-30', texto: 'Preciso do extrato.' };
const linha = (x = {}) => ({ codigo: 10, filial: 1, empresa: 'Loja', titulo: 'Extrato', prazo: '2099-12-30', lado: 'CONTADOR', situacao: 'ABERTA', motivo: null, usuario: 18, mensagens: 1, respostas: 0, ...x });
const pendencia = (x) => { mockRespostas.length = 0; mockRespostas.push([/WHERE p\.ID = :id/, (s, r) => [linha({ codigo: r.id, ...x })]]); };
const gravou = (regex) => mockSqls.find((s) => regex.test(s.sql));
const situacaoGravada = () => (gravou(/SET SITUACAO = :situacao/) || { repl: {} }).repl.situacao;
const responder = () => { const res = { corpo: null, codigo: 200 }; res.status = (c) => { res.codigo = c; return res; }; res.json = (j) => { res.corpo = j; return res; }; return res; };

beforeEach(() => {
	jest.clearAllMocks();
	mockSqls.length = 0;
	mockRespostas.length = 0;
	mockPermissoes.clear();
	filiais.liberada.mockResolvedValue(true);
});

describe('campos e anexos', () => {
	test('título e prazo', () => {
		const hoje = '2026-12-25';
		expect(regras.lerDados({}, { hoje }).erros).toEqual(['Informe o título.']);
		expect(regras.lerDados({ titulo: 'x'.repeat(121), prazo: '2026-02-30' }, { hoje }).erros).toHaveLength(2);
		expect(regras.lerDados({ titulo: 'A', prazo: '2026-12-24' }, { hoje }).erros[0]).toMatch(/já passou/);
		expect(regras.lerDados({ titulo: 'A', prazo: '2026-12-24' }, { hoje, atual: '2026-12-24' }).erros).toEqual([]);
		expect(regras.lerDados({ titulo: ' A  b ', prazo: '' }, { hoje })).toEqual({ linha: { TITULO: 'A b', PRAZO: null }, erros: [] });
	});
	test('tipos aceitos, conferidos pelo conteúdo', () => {
		const erros = (...a) => regras.lerArquivos(a).erros;
		expect(erros(arq('a.pdf', '%PDF-1.4'), arq('b.xlsx', 'PK\u0003\u0004'), arq('c.txt', 'olá'), arq('d.XML', '<a/>'), arq('e.zip', 'PK'))).toEqual([]);
		expect(erros(arq('a.exe', 'MZ'))[0]).toMatch(/tipo não aceito/);
		expect(erros(arq('a.constructor', 'MZ'))[0]).toMatch(/tipo não aceito/);
		expect(erros(arq('a.pdf', 'MZ programa'))[0]).toMatch(/não é de um arquivo PDF/);
		expect(erros({ nome: 'a.pdf' })[0]).toMatch(/vazio/);
		expect(regras.lerArquivos([arq('a.txt', 'muito grande')], 5).erros[0]).toMatch(/passa de/);
		expect(regras.lerArquivos(Array(6).fill(arq('a.txt', 'a'))).erros[0]).toMatch(/até 5/);
		expect(regras.lerArquivos([arq('../../x.txt', 'a')]).arquivos[0].nome).toBe('.._.._x.txt');
	});
	test('mensagem: texto, arquivo ou os dois', () => {
		expect(regras.lerMensagem({}).erros).toEqual(['Escreva a mensagem ou anexe um arquivo.']);
		expect(regras.lerMensagem({ arquivos: [arq('a.txt', 'a')] }).erros).toEqual([]);
		expect(regras.lerMensagem({ texto: 'x'.repeat(2001) }).erros[0]).toMatch(/2\.000/);
	});
});

describe('abrir', () => {
	test('grava com o lado de quem pediu, a mensagem, o anexo e o log', async () => {
		pendencia();
		await expect(pendencias.abrir(contador, { ...CORPO, lado: 'EMPRESA', arquivos: [arq('a.txt', 'abc')] })).resolves.toMatchObject({ codigo: 90 });
		expect(gravou(/INSERT INTO teste_principal\.contador_pendencia \(/).repl).toMatchObject({ filial: 1, TITULO: 'Extrato de novembro', PRAZO: '2099-12-30', lado: 'CONTADOR', usuario: 18 });
		expect(gravou(/INSERT INTO teste_principal\.contador_pendencia_mensagem/).repl).toMatchObject({ pendencia: 90, lado: 'CONTADOR', texto: 'Preciso do extrato.' });
		expect(gravou(/INSERT INTO teste_principal\.contador_arquivo/).repl).toMatchObject({ codigo: 90, nome: 'a.txt', tamanho: 3 });
		expect(auditoria.registrar).toHaveBeenCalledWith(contador, expect.objectContaining({ tabela: 'contador_pendencia', acao: 'I', registroId: 90 }));
	});
	test('422 com tudo o que falta e 404 para empresa não liberada, sem gravar', async () => {
		await expect(pendencias.abrir(empresa, {})).rejects.toMatchObject({ status: 422, detalhes: { erros: ['Escolha a empresa.', 'Informe o título.', 'Escreva o que você precisa.'] } });
		filiais.liberada.mockResolvedValue(false);
		await expect(pendencias.abrir(empresa, CORPO)).rejects.toMatchObject({ status: 404 });
		expect(b.inserir).not.toHaveBeenCalled();
	});
	test('base sem as tabelas: 409 pedindo a atualização', async () => {
		mockRespostas.push([/INSERT INTO/, new Error("Table 'x.contador_pendencia' doesn't exist")]);
		await expect(pendencias.abrir(empresa, CORPO)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('não foi atualizado') });
	});
});

describe('conversa e situação', () => {
	test.each([['empresa responde', empresa, 'ABERTA', 'RESPONDIDA'], ['contador cobra de novo', contador, 'RESPONDIDA', 'ABERTA']])('%s', async (_, quem, de, para) => {
		pendencia({ situacao: de });
		await pendencias.responder(quem, 10, { texto: 'Segue.' });
		expect(situacaoGravada()).toBe(para);
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ acao: 'A', depois: { mensagem: 'Segue.' } });
	});
	test.each(['CONCLUIDA', 'CANCELADA'])('%s não recebe mensagem, alteração nem conclusão', async (situacao) => {
		pendencia({ situacao });
		for (const f of [() => pendencias.responder(contador, 10, { texto: 'a' }), () => pendencias.alterar(contador, 10, CORPO), () => pendencias.concluir(contador, 10), () => pendencias.cancelar(contador, 10, { motivo: 'não precisa' })]) await expect(f()).rejects.toMatchObject({ status: 409 });
		expect(b.executar).not.toHaveBeenCalled();
		expect(b.inserir).not.toHaveBeenCalled();
	});
	test('só o lado que pediu altera, conclui, reabre e cancela', async () => {
		pendencia({ situacao: 'RESPONDIDA' });
		for (const f of [() => pendencias.alterar(empresa, 10, CORPO), () => pendencias.concluir(empresa, 10), () => pendencias.cancelar(empresa, 10, { motivo: 'não precisa' })]) await expect(f()).rejects.toMatchObject({ status: 409, message: expect.stringContaining('o contador, que abriu') });
		pendencia({ situacao: 'CONCLUIDA' });
		await expect(pendencias.reabrir(empresa, 10, { texto: 'faltou' })).rejects.toMatchObject({ status: 409 });
		expect(b.executar).not.toHaveBeenCalled();
	});
	test('concluir, reabrir com a explicação e cancelar com o motivo', async () => {
		pendencia({ situacao: 'RESPONDIDA' });
		await pendencias.concluir(contador, 10);
		expect(situacaoGravada()).toBe('CONCLUIDA');
		mockSqls.length = 0; pendencia({ situacao: 'CONCLUIDA' });
		await expect(pendencias.reabrir(contador, 10, {})).rejects.toMatchObject({ status: 422 });
		await pendencias.reabrir(contador, 10, { texto: 'Faltou a página 2.' });
		expect(situacaoGravada()).toBe('ABERTA');
		expect(gravou(/contador_pendencia_mensagem \(/).repl.texto).toBe('Faltou a página 2.');
		mockSqls.length = 0; pendencia();
		await expect(pendencias.cancelar(contador, 10, { motivo: 'x' })).rejects.toMatchObject({ status: 422 });
		await pendencias.cancelar(contador, 10, { motivo: 'veio por e-mail' });
		expect(gravou(/SET SITUACAO/).repl).toMatchObject({ situacao: 'CANCELADA', motivo: 'veio por e-mail' });
	});
	test('reabrir só a concluída', async () => {
		pendencia({ situacao: 'CANCELADA' });
		await expect(pendencias.reabrir(contador, 10, { texto: 'a' })).rejects.toMatchObject({ status: 409 });
	});
});

describe('excluir', () => {
	test('tudo ou nada: respondida, do outro lado ou encerrada impedem', async () => {
		mockRespostas.push([/WHERE p\.ID = :id/, (s, r) => [linha({ codigo: r.id, ...({ 11: { respostas: 1 }, 12: { lado: 'EMPRESA' }, 13: { situacao: 'CONCLUIDA' } }[r.id] || {}) })]]);
		await expect(pendencias.excluir(contador, [10, 11, 12, 13])).rejects.toMatchObject({ status: 409, detalhes: { impedem: [11, 12, 13] } });
		expect(b.executar).not.toHaveBeenCalled();
		await expect(pendencias.excluir(contador, [10, '10'])).resolves.toEqual({ excluidas: 1 });
		expect(auditoria.registrar).toHaveBeenCalledWith(contador, expect.objectContaining({ acao: 'E', registroId: 10 }));
		await expect(pendencias.excluir(contador, ['x'])).rejects.toMatchObject({ status: 422 });
	});
});

describe('consulta', () => {
	test('o que cada lado pode', async () => {
		pendencia({ situacao: 'RESPONDIDA', respostas: 1 });
		expect(await pendencias.ler(contador, 10)).toMatchObject({ minha_vez: true, pode: { responder: true, alterar: true, concluir: true, reabrir: false, cancelar: true, excluir: false } });
		expect(await pendencias.ler(empresa, 10)).toMatchObject({ minha_vez: false, pode: { responder: true, alterar: false, concluir: false, cancelar: false, excluir: false } });
	});
	test('listagem filtra as empresas liberadas, a vez do lado e recusa filtro inválido', async () => {
		mockRespostas.push([/COUNT\(\*\) total/, [{ total: 1, minha_vez: 1 }]], [/ORDER BY/, [linha()]]);
		expect(await pendencias.listar(empresa, { situacao: 'MINHA_VEZ', texto: 'ext' })).toMatchObject({ total: 1, totais: { minha_vez: 1 }, data: [{ codigo: 10, minha_vez: true }] });
		expect(mockSqls[0].sql).toContain('p.FILIAL IN (1)');
		expect(mockSqls[0].repl).toMatchObject({ meu: 'EMPRESA' });
		await expect(pendencias.listar(empresa, { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 1 }] }) })).rejects.toMatchObject({ status: 422 });
	});
	test('anexo só pela pendência dele; empresa não liberada: 404', async () => {
		pendencia();
		await expect(pendencias.arquivo(empresa, 10, 5)).rejects.toMatchObject({ status: 404 });
		expect(gravou(/a\.ARQUIVO conteudo/).repl).toEqual({ codigo: 5, id: 10 });
		filiais.liberada.mockResolvedValue(false);
		await expect(pendencias.arquivo(empresa, 10, 5)).rejects.toMatchObject({ status: 404 });
	});
});

describe('permissões', () => {
	test.each([['index', '1077.01'], ['show', '1077.01'], ['arquivo', '1077.01'], ['store', '1077.02'], ['update', '1077.02'], ['responder', '1077.02'], ['concluir', '1077.02'], ['reabrir', '1077.02'], ['cancelar', '1077.03'], ['destroy', '1077.03']])('%s sem a %s: 403 com o caminho', async (metodo, codigo) => {
		const res = responder();
		await controller[metodo]({ ...empresa, params: { id: 10 }, query: {}, body: CORPO }, res);
		expect(res.codigo).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: codigo, message: expect.stringContaining('(1077)') });
		expect(mockSqls).toEqual([]);
	});
	test('o contador alcança as rotas', () => {
		for (const [m, r] of [['GET', '/contador_pendencia'], ['POST', '/contador_pendencia/10/mensagem'], ['GET', '/contador_pendencia/10/arquivo/5']]) expect(permissaoDaRota(m, r).permitido).toBe(true);
	});
});

describe('avisos', () => {
	test('quem já participou da conversa recebe; sem ninguém, todos os do lado; quem fez não recebe', async () => {
		mockRespostas.push([/contador_pendencia_mensagem m JOIN/, [{ codigo: 3 }]], [/SELECT DISTINCT/, [{ codigo: 4 }, { codigo: 7 }]]);
		expect(await avisos.movimento(linha(), 'responder', { lado: 'CONTADOR', usuario: 18 })).toBe(1);
		expect(notificacao.criar).toHaveBeenCalledWith(3, expect.objectContaining({ tipo: 'CONTADOR_PENDENCIA', link: 'accounting/accountant_requests/view/10' }));
		mockRespostas.shift();
		expect(await avisos.movimento(linha(), 'abrir', { lado: 'CONTADOR', usuario: 7 })).toBe(1);
		expect(notificacao.criar).toHaveBeenLastCalledWith(4, expect.anything());
	});
	test('contador: só com o acesso no prazo; nenhum = 0, sem cair nos supervisores', async () => {
		expect(await avisos.movimento(linha({ lado: 'EMPRESA' }), 'abrir', { lado: 'EMPRESA', usuario: 7 })).toBe(0);
		expect(mockSqls.every((s) => /TIPO_ACESSO = 'CONTADOR'/.test(s.sql) && /ACESSO_VALIDO_ATE >= :hoje/.test(s.sql))).toBe(true);
		expect(mockSqls.some((s) => /AND v\.SUPERVISOR = 'S'$/.test(s.sql))).toBe(false);
	});
	test('falha no aviso não derruba a gravação', async () => {
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		mockRespostas.push([/SELECT DISTINCT/, new Error('fora do ar')]);
		await expect(avisos.movimento(linha(), 'abrir', { lado: 'CONTADOR', usuario: 1 })).resolves.toBeNull();
		erro.mockRestore();
	});
	test('prazo: um aviso por usuário e prazo, para quem precisa responder', async () => {
		mockRespostas.push([/p\.PRAZO BETWEEN/, [linha({ prazo: '2026-12-26' })]], [/avisoslog/, [{ usuario: 3 }]], [/SELECT DISTINCT/, [{ codigo: 3 }, { codigo: 4 }]]);
		expect(await avisos.prazos({ hoje: '2026-12-25' })).toEqual({ avisos: 1 });
		expect(notificacao.criar).toHaveBeenCalledWith(4, expect.objectContaining({ tipo: 'CONTADOR_PENDENCIA_PRAZO', registroId: '10:2026-12-26', titulo: expect.stringContaining('amanhã') }));
		expect(gravou(/v\.TIPO_ACESSO <> 'CONTADOR'/)).toBeTruthy();
	});
});
