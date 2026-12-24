/*
 * Prévia das ocorrências de fornecedor (GET /fornecedor_ocorrencia/:id/resumo), encerrar/reabrir e vínculo com pedido e
 * nota de empresa não liberada (controllers/compra/fornecedor_ocorrencia.js), sem banco e com dados fictícios.
 * Rodar: npx jest test/compra/fornecedor_ocorrencia_resumo
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true), permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/compra/orcamento_compra_regras', () => ({ visibilidade: jest.fn(async () => '') }));
jest.mock('../../controllers/compra/fornecedor', () => ({ resumoSelo: (s) => ({ classe: (s && s.classe) || '', iqf: s ? s.iqf : null }) }));
jest.mock('../../services/compras/avaliacao_fornecedor/config', () => ({ parametros: jest.fn(async () => ({ ativa: true })) }));
jest.mock('../../services/compras/avaliacao_fornecedor/selo', () => ({ selosSeAtiva: jest.fn(async () => new Map([[5, { classe: 'B', iqf: 82 }]])) }));
jest.mock('../../services/compras/avaliacao_fornecedor/calculo', () => ({ recalcularFornecedor: jest.fn(async () => {}) }));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const regras = require('../../controllers/compra/orcamento_compra_regras');
const config = require('../../services/compras/avaliacao_fornecedor/config');
const oc = require('../../controllers/compra/fornecedor_ocorrencia');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const chamar = async (fn, req) => { const res = resposta(); await fn({ query: {}, params: { id: '9' }, body: {}, userId: 7, ...req }, res); return res; };
const semPermissao = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

let banco;
const registro = (extra = {}) => ({ id: 9, fornecedor: 5, fornecedor_nome: 'Fornecedor Exemplo', tipo: 'RECLAMACAO', gravidade: '', data: '2026-11-10', descricao: 'Embalagem rasgada', situacao: 'A', pedido: 0, nota: 0, atrasada: 'N', ...extra });
beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.condicao.mockResolvedValue('');
	filiais.liberada.mockResolvedValue(true);
	regras.visibilidade.mockResolvedValue('');
	config.parametros.mockResolvedValue({ ativa: true });
	banco = { registro: registro(), pedido: null, nota: null, outras: [] };
	db.query.mockImplementation(async (sql) => {
		if (/^\s*INSERT/.test(sql)) return [9];
		if (/^\s*UPDATE/.test(sql)) return [1];
		if (/WHERE o\.ID = :id/.test(sql)) return banco.registro ? [banco.registro] : [];
		if (/o\.ID <> :id/.test(sql)) return banco.outras;
		if (/COUNT\(\*\) total, SUM/.test(sql)) return [{ total: 1 + banco.outras.length, abertas: '1' }];
		if (/for_cont/.test(sql)) return [{ nome: 'Contato Exemplo', telefone: '', celular: '', email: '' }];
		if (/TELEFONE/.test(sql)) return [{ telefone: '(44) 3000-0000', celular: '', email: 'compras@exemplo.com.br' }];
		if (/cad_comp/.test(sql)) return banco.pedido ? [banco.pedido] : [];
		if (/cad_nf/.test(sql)) return banco.nota ? [banco.nota] : [];
		if (/cad_forn WHERE CODIGO = :c/.test(sql)) return [{ CODIGO: 5 }];
		throw new Error(`consulta não simulada: ${sql}`);
	});
});

// O recálculo da avaliação roda em setImmediate: espera antes de encerrar cada teste
afterEach(() => new Promise((ok) => { setImmediate(ok); }));

describe('prévia (resumo)', () => {
	test('traz contato, avaliação, pedido, nota e as outras ocorrências', async () => {
		banco.registro = registro({ pedido: 30, nota: 40, nota_numero: '123', pedido_situacao: 'EA' });
		banco.pedido = { codigo: 30, situacao: 'EA', data_pedido: null, data: '2026-11-01' };
		banco.nota = { codigo: 40, numero: '123', serie: '1', total: '150.50', cancelada: 'N', entrada: '2026-11-09' };
		banco.outras = [registro({ id: 3, situacao: 'E' })];
		const { statusCode, corpo } = await chamar(oc.resumo);
		expect(statusCode).toBe(200);
		expect(corpo).toMatchObject({
			id: 9, pedido_rotulo: 'Orçamento', contato: { email: 'compras@exemplo.com.br', contato: { nome: 'Contato Exemplo' } }, avaliacao: { classe: 'B', iqf: 82 },
			pedido_dados: { codigo: 30, pedido: false, situacao_nome: 'Em aberto' }, nota_dados: { codigo: 40, total: 150.5 },
			outras: { total: 2, abertas: 1 },
		});
		expect(corpo.outras.ultimas.map((x) => x.id)).toEqual([3]);
	});

	test('sem 002.01 e 1029.01 os blocos voltam bloqueados com o caminho, sem os dados', async () => {
		semPermissao('002.01', '1029.01');
		const { corpo } = await chamar(oc.resumo);
		expect(corpo.contato).toEqual({ bloqueado: true, mensagem: expect.stringContaining('Cadastros &gt; Fornecedores &gt; 002 - Fornecedores &gt; Marcar Consultar (002.01)') });
		expect(corpo.contato.mensagem).not.toContain('1030');
		expect(corpo.avaliacao).toEqual({ bloqueado: true, mensagem: expect.stringContaining('1029.01') });
	});

	test('pedido e nota de empresa não liberada voltam só como restritos', async () => {
		banco.registro = registro({ pedido: 30, nota: 40 });
		regras.visibilidade.mockResolvedValue(' AND k.FILIAL IN (2)');
		filiais.condicao.mockResolvedValue(' AND n.FILIAL IN (2)');
		const { corpo } = await chamar(oc.resumo);
		expect(corpo.pedido_dados).toEqual({ restrito: true });
		expect(corpo.nota_dados).toEqual({ restrito: true });
		const sqls = db.query.mock.calls.map((c) => c[0]);
		expect(sqls.some((q) => /cad_comp k .*k\.FILIAL IN \(2\)/s.test(q))).toBe(true);
		expect(sqls.some((q) => /cad_nf n .*n\.FILIAL IN \(2\)/s.test(q))).toBe(true);
	});

	test('avaliação desligada: sem o bloco da classe, mesmo sem a 1029.01', async () => {
		config.parametros.mockResolvedValue({ ativa: false });
		semPermissao('1029.01');
		expect((await chamar(oc.resumo)).corpo.avaliacao).toBeNull();
	});

	test('403 sem 1030.01, 403 ao imprimir sem 1030.05 e 404 para ocorrência inexistente', async () => {
		semPermissao('1030.01');
		expect((await chamar(oc.resumo)).statusCode).toBe(403);
		semPermissao('1030.05');
		expect((await chamar(oc.resumo)).statusCode).toBe(200);
		const negada = await chamar(oc.resumo, { query: { imprimir: '1' } });
		expect(negada.statusCode).toBe(403);
		expect(negada.corpo.message).toContain('1030.05');
		semPermissao();
		banco.registro = null;
		expect((await chamar(oc.resumo)).statusCode).toBe(404);
	});
});

describe('vínculo com pedido e nota de empresa não liberada', () => {
	const corpo = { fornecedor: 5, tipo: 'RECLAMACAO', data: '2026-11-10', descricao: 'Embalagem rasgada', pedido: 30, nota: 40 };
	beforeEach(() => {
		banco.pedido = { CODIGO: 30, FORNECEDOR: 5, FILIAL: 1 };
		banco.nota = { CODIGO: 40, CODIGO_CLI_FOR: 5, CLI_FOR: 'F', NUMERO_NF: '123', FILIAL: 1 };
	});

	test('a inclusão recusa os dois (422) e não grava', async () => {
		filiais.liberada.mockResolvedValue(false);
		const { statusCode, corpo: r } = await chamar(oc.store, { body: corpo });
		expect(statusCode).toBe(422);
		expect(r.erros).toEqual([expect.stringContaining('pedido de compra 30'), expect.stringContaining('nota fiscal')]);
		expect(db.query.mock.calls.some((c) => /INSERT/.test(c[0]))).toBe(false);
	});

	test('empresa liberada grava e registra a auditoria', async () => {
		expect((await chamar(oc.store, { body: corpo })).statusCode).toBe(201);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'I', registroId: 9 }));
	});

	test('a alteração mantém o vínculo que já estava gravado, mas recusa trocar por outro não liberado', async () => {
		filiais.liberada.mockResolvedValue(false);
		banco.registro = registro({ pedido: 30, nota: 40 });
		expect((await chamar(oc.update, { body: { ...corpo, descricao: 'Texto novo' } })).statusCode).toBe(200);
		banco.registro = registro({ pedido: 31, nota: 40 });
		const { statusCode, corpo: r } = await chamar(oc.update, { body: corpo });
		expect(statusCode).toBe(422);
		expect(r.erros).toHaveLength(1);
	});
});

describe('encerrar e reabrir pela listagem', () => {
	test('exigem a 1030.06', async () => {
		semPermissao('1030.06');
		expect((await chamar(oc.encerrar, { body: { resultado: 'ok' } })).statusCode).toBe(403);
		expect((await chamar(oc.reabrir)).statusCode).toBe(403);
	});
	test('encerrar pede o resultado (422), recusa a já encerrada (409) e registra a auditoria', async () => {
		expect((await chamar(oc.encerrar)).statusCode).toBe(422);
		expect((await chamar(oc.encerrar, { body: { resultado: 'Fornecedor trocou a embalagem' } })).statusCode).toBe(200);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		banco.registro = registro({ situacao: 'E' });
		expect((await chamar(oc.encerrar, { body: { resultado: 'x' } })).statusCode).toBe(409);
	});
	test('reabrir recusa a que já está aberta (409)', async () => {
		expect((await chamar(oc.reabrir)).statusCode).toBe(409);
	});
});
