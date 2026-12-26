/*
 * Documentos com o contador (services/contabil/contador_documento e o controller), sem banco: campos, folha restrita, quem altera
 * e exclui, troca dos arquivos, log reservado, avisos de validade e o que o contador alcança.
 * Rodar: npx jest test/contabil/contador_documento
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
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn(async () => ' AND d.FILIAL IN (1)'), permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1), garantirEstrutura: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async (c) => mockPermissoes.has(c)) }));
jest.mock('../../services/vendas/anexos_venda', () => ({ tamanhoMaximo: () => 16 * 1024 * 1024, maxPacote: async () => 0 }));

const b = require('../../services/fiscal/dfe/banco');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const documentos = require('../../services/contabil/contador_documento');
const avisos = require('../../services/contabil/contador_documento/avisos');
const controller = require('../../controllers/contabil/contador_documento');
const { permissaoDaRota } = require('../../utils/contador_rotas');
const { regras } = documentos;

const empresa = { userId: 7 };
const contador = { userId: 18, contador: true };
const arq = (nome = 'a.pdf', conteudo = '%PDF-1.4') => ({ nome, conteudo: Buffer.from(conteudo).toString('base64') });
const CORPO = { filial: 1, categoria: 'CERTIDAO', titulo: 'Certidão federal', mes: '2026-12', validade: '2099-06-20', arquivos: [arq()] };
const linha = (x = {}) => ({ codigo: 10, filial: 1, empresa: 'Loja', categoria: 'CERTIDAO', titulo: 'Certidão', mes: '2026-12', validade: '2099-06-20', observacao: null, lado: 'CONTADOR', usuario: 18, arquivos: 1, ...x });
const documento = (x) => { mockRespostas.length = 0; mockRespostas.push([/WHERE d\.ID = :id/, (s, r) => [linha({ codigo: r.id, ...x })]], [/NOME nome, TAMANHO tamanho/, [{ codigo: 5, nome: 'velho.pdf', tamanho: 9 }]]); };
const gravou = (regex) => mockSqls.find((s) => regex.test(s.sql));
const responder = () => { const res = { corpo: null, codigo: 200 }; res.status = (c) => { res.codigo = c; return res; }; res.json = (j) => { res.corpo = j; return res; }; return res; };

beforeEach(() => {
	jest.clearAllMocks();
	mockSqls.length = 0;
	mockRespostas.length = 0;
	mockPermissoes.clear();
	filiais.liberada.mockResolvedValue(true);
});

describe('campos', () => {
	const hoje = '2026-12-25';
	test('obrigatórios, datas e limites', () => {
		expect(regras.lerDocumento({}, { hoje }).erros).toEqual(['Escolha a categoria.', 'Informe o título.', 'Escolha o arquivo.']);
		expect(regras.lerDocumento({ ...CORPO, categoria: 'constructor' }, { hoje }).erros).toEqual(['Escolha a categoria.']);
		expect(regras.lerDocumento({ ...CORPO, mes: '2026-13', validade: '2026-02-30', titulo: 'x'.repeat(121), observacao: 'x'.repeat(501) }, { hoje }).erros).toHaveLength(4);
		expect(regras.lerDocumento({ ...CORPO, validade: '2026-12-24' }, { hoje }).erros[0]).toMatch(/já passou/);
		expect(regras.lerDocumento({ ...CORPO, mes: '', validade: '' }, { hoje })).toMatchObject({ linha: { COMPETENCIA: null, VALIDADE: null }, erros: [] });
		expect(regras.lerDocumento({ ...CORPO, categoria: 'FOLHA_PAGAMENTO', mes: '' }, { hoje }).erros).toEqual(['Informe o mês da folha.']);
	});
	test('na alteração, arquivo opcional e validade vencida mantida', () => {
		expect(regras.lerDocumento({ ...CORPO, validade: '2026-01-10', arquivos: [] }, { hoje, atual: { validade: '2026-01-10' } }).erros).toEqual([]);
	});
	test.each([[null, 'SEM_VALIDADE'], ['2026-12-24', 'VENCIDO'], ['2026-12-25', 'A_VENCER'], ['2027-01-24', 'A_VENCER'], ['2027-01-25', 'VIGENTE']])('validade %s: %s', (v, s) => expect(regras.situacaoValidade(regras.dias(v, hoje))).toBe(s));
});

describe('enviar', () => {
	test('grava com o lado de quem enviou, o arquivo e o log', async () => {
		documento();
		await expect(documentos.enviar(contador, { ...CORPO, lado: 'EMPRESA' })).resolves.toMatchObject({ codigo: 90 });
		expect(gravou(/INSERT INTO teste_principal\.contador_documento \(/).repl).toMatchObject({ filial: 1, CATEGORIA: 'CERTIDAO', COMPETENCIA: '2026-12-01', lado: 'CONTADOR', usuario: 18 });
		expect(gravou(/INSERT INTO teste_principal\.contador_arquivo \(DOCUMENTO_ID/).repl).toMatchObject({ codigo: 90, nome: 'a.pdf', tamanho: 8 });
		expect(auditoria.registrar).toHaveBeenCalledWith(contador, expect.objectContaining({ tabela: 'contador_documento', acao: 'I', registroId: 90, depois: expect.objectContaining({ arquivos: 'a.pdf' }) }));
	});
	test('422 com tudo o que falta, 404 para empresa não liberada e 409 sem a tabela', async () => {
		await expect(documentos.enviar(empresa, {})).rejects.toMatchObject({ status: 422, detalhes: { erros: expect.arrayContaining(['Escolha a empresa.', 'Escolha o arquivo.']) } });
		filiais.liberada.mockResolvedValue(false);
		await expect(documentos.enviar(empresa, CORPO)).rejects.toMatchObject({ status: 404 });
		expect(b.inserir).not.toHaveBeenCalled();
		filiais.liberada.mockResolvedValue(true);
		mockRespostas.push([/INSERT INTO/, new Error("Table 'x.contador_documento' doesn't exist")]);
		await expect(documentos.enviar(empresa, CORPO)).rejects.toMatchObject({ status: 409 });
	});
});

describe('folha de pagamento', () => {
	const folha = { ...CORPO, categoria: 'FOLHA_PAGAMENTO', titulo: 'Folha do João' };
	test('sem a 1077.06: não envia, não abre, não baixa, não exclui e não transforma documento em folha', async () => {
		await expect(documentos.enviar(empresa, folha)).rejects.toMatchObject({ status: 403, detalhes: { permissao: '1077.06' } });
		documento({ categoria: 'FOLHA_PAGAMENTO', lado: 'EMPRESA' });
		for (const f of [() => documentos.ler(empresa, 10), () => documentos.arquivo(empresa, 10, 5), () => documentos.excluir(empresa, [10]), () => documentos.alterar(empresa, 10, CORPO)]) await expect(f()).rejects.toMatchObject({ status: 403 });
		documento({ lado: 'EMPRESA' });
		await expect(documentos.alterar(empresa, 10, folha)).rejects.toMatchObject({ status: 403 });
		expect(b.executar).not.toHaveBeenCalled();
		expect(b.inserir).not.toHaveBeenCalled();
	});
	test('fora da listagem sem a permissão; filtrar por ela responde 403', async () => {
		mockRespostas.push([/COUNT\(\*\) total/, [{ total: 0 }]]);
		await documentos.listar(empresa, {});
		expect(mockSqls.every((s) => s.sql.includes("d.CATEGORIA <> 'FOLHA_PAGAMENTO'"))).toBe(true);
		await expect(documentos.listar(empresa, { categoria: 'FOLHA_PAGAMENTO' })).rejects.toMatchObject({ status: 403 });
		mockSqls.length = 0; mockPermissoes.add('1077.06');
		await documentos.listar(empresa, { categoria: 'FOLHA_PAGAMENTO' });
		expect(mockSqls[0].sql).not.toContain("<> 'FOLHA_PAGAMENTO'");
	});
	test('o log não leva o título, a observação nem o nome do arquivo, mas diz o que mudou', async () => {
		mockPermissoes.add('1077.06');
		documento({ categoria: 'FOLHA_PAGAMENTO', lado: 'EMPRESA', titulo: 'Folha do João', observacao: 'João saiu' });
		await documentos.enviar(empresa, { ...folha, arquivos: [arq('joao.pdf')] });
		await documentos.alterar(empresa, 10, { ...folha, arquivos: [arq('joao2.pdf')] });
		await documentos.excluir(empresa, [10]);
		expect(auditoria.registrar).toHaveBeenCalledTimes(3);
		expect(JSON.stringify(auditoria.registrar.mock.calls.map((c) => c[1]))).not.toMatch(/jo[aã]o|velho/i);
		expect(auditoria.registrar.mock.calls[1][1].depois.arquivos).toMatch(/substituídos/);
	});
});

describe('alterar e excluir', () => {
	test('novos arquivos substituem os anteriores; sem arquivos, ficam os atuais', async () => {
		documento();
		await documentos.alterar(contador, 10, { ...CORPO, arquivos: [] });
		expect(gravou(/DELETE FROM teste_principal\.contador_arquivo/)).toBeUndefined();
		await documentos.alterar(contador, 10, { ...CORPO, filial: 2, arquivos: [arq('novo.pdf')] });
		expect(gravou(/DELETE FROM teste_principal\.contador_arquivo/).repl).toEqual({ id: 10 });
		expect(gravou(/UPDATE teste_principal\.contador_documento/).sql).not.toMatch(/FILIAL/);
		expect(auditoria.registrar.mock.calls[1][1]).toMatchObject({ acao: 'A', antes: { arquivos: 'velho.pdf' }, depois: { arquivos: 'novo.pdf' } });
	});
	test('só o lado que enviou; exclusão é tudo ou nada', async () => {
		mockRespostas.push([/WHERE d\.ID = :id/, (s, r) => [linha({ codigo: r.id, lado: r.id === 11 ? 'EMPRESA' : 'CONTADOR' })]]);
		await expect(documentos.alterar(empresa, 10, CORPO)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('pelo contador') });
		await expect(documentos.excluir(contador, [10, 11])).rejects.toMatchObject({ status: 409, detalhes: { impedem: [11] } });
		expect(b.executar).not.toHaveBeenCalled();
		await expect(documentos.excluir(contador, [10, '10'])).resolves.toEqual({ excluidos: 1 });
		await expect(documentos.excluir(contador, ['x'])).rejects.toMatchObject({ status: 422 });
	});
});

describe('consulta', () => {
	test('empresas liberadas, filtros e filtro avançado inválido', async () => {
		mockRespostas.push([/COUNT\(\*\) total/, [{ total: 1, a_vencer: 1, vencidos: 0 }]], [/ORDER BY/, [linha()]]);
		expect(await documentos.listar(empresa, { situacao: 'A_VENCER', mes: '2026-12', texto: 'cert' })).toMatchObject({ total: 1, totais: { a_vencer: 1 }, data: [{ codigo: 10, situacao: 'VIGENTE', pode: { alterar: false, excluir: false } }] });
		expect(mockSqls[0].sql).toContain('d.FILIAL IN (1)');
		expect(mockSqls[0].repl).toMatchObject({ mes: '2026-12-01', situacao: 'A_VENCER' });
		await expect(documentos.listar(empresa, { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 1 }] }) })).rejects.toMatchObject({ status: 422 });
	});
	test('arquivo só pelo documento dele; empresa não liberada: 404', async () => {
		documento();
		await expect(documentos.arquivo(empresa, 10, 77)).rejects.toMatchObject({ status: 404 });
		expect(gravou(/ARQUIVO conteudo/).repl).toEqual({ codigo: 77, id: 10 });
		filiais.liberada.mockResolvedValue(false);
		await expect(documentos.ler(empresa, 10)).rejects.toMatchObject({ status: 404 });
	});
});

describe('permissões', () => {
	test.each([['index', '1077.01'], ['show', '1077.01'], ['arquivo', '1077.01'], ['store', '1077.04'], ['update', '1077.04'], ['destroy', '1077.05']])('%s sem a %s: 403 com o caminho', async (metodo, codigo) => {
		const res = responder();
		await controller[metodo]({ ...empresa, params: { id: 10 }, query: {}, body: CORPO }, res);
		expect(res.codigo).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: codigo, message: expect.stringContaining('(1077)') });
		expect(mockSqls).toEqual([]);
	});
	test('o contador alcança as rotas', () => {
		for (const [m, r] of [['GET', '/contador_documento'], ['POST', '/contador_documento'], ['PUT', '/contador_documento/10'], ['GET', '/contador_documento/10/arquivo/5']]) expect(permissaoDaRota(m, r).permitido).toBe(true);
	});
});

describe('avisos', () => {
	test('envio: o outro lado, menos quem enviou; folha pede também a 1077.06', async () => {
		mockRespostas.push([/SELECT DISTINCT/, [{ codigo: 4 }, { codigo: 18 }]]);
		expect(await avisos.envio(linha(), { lado: 'CONTADOR', usuario: 18 })).toBe(1);
		expect(notificacao.criar).toHaveBeenCalledWith(4, expect.objectContaining({ tipo: 'CONTADOR_DOCUMENTO', link: 'accounting/accountant_documents/view/10' }));
		expect(mockSqls[0].repl).toMatchObject({ permissao0: '1077.04' });
		expect(mockSqls[0].repl.permissao1).toBeUndefined();
		mockSqls.length = 0;
		await avisos.envio(linha({ categoria: 'FOLHA_PAGAMENTO' }), { lado: 'CONTADOR', usuario: 18 });
		expect(mockSqls[0].repl).toMatchObject({ permissao0: '1077.04', permissao1: '1077.06' });
		expect(mockSqls[0].sql).toContain('x.OPCOES = :permissao1');
	});
	test('validade: os dois lados, um aviso por usuário e validade', async () => {
		mockRespostas.push([/d\.VALIDADE BETWEEN/, [linha({ validade: '2027-01-24' })]], [/avisoslog/, [{ usuario: 3 }]], [/TIPO_ACESSO = 'CONTADOR'/, [{ codigo: 18 }]], [/SELECT DISTINCT/, [{ codigo: 3 }, { codigo: 4 }]]);
		expect(await avisos.validades({ hoje: '2026-12-25' })).toEqual({ avisos: 2 });
		expect(notificacao.criar.mock.calls.map((c) => c[0])).toEqual([4, 18]);
		expect(notificacao.criar).toHaveBeenCalledWith(4, expect.objectContaining({ registroId: '10:2027-01-24', titulo: expect.stringContaining('em 30 dias') }));
	});
	test('falha no aviso não derruba o envio', async () => {
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		mockRespostas.push([/SELECT DISTINCT/, new Error('fora do ar')]);
		await expect(avisos.envio(linha(), { lado: 'CONTADOR', usuario: 1 })).resolves.toBeNull();
		erro.mockRestore();
	});
});
