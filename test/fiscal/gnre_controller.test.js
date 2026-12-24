/*
 * Guia GNRE do faturamento e parâmetros da empresa (controllers/fiscal/gnre.js e services/fiscal/gnre), com o banco
 * simulado: 403 sem permissão, 404 nota ou empresa não liberada, 422 campos, 409 guia repetida ou autorizada, gravação da
 * conta a pagar e da guia na mesma transação e auditoria.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mock = { nota: null, guias: [], colunas: true, sql: [], falharGuia: false, padroes: [], parametro: null, uf: 'SC', campoExtra: '', enum: "enum('ICMS','ICMS_FCP')", confirmadas: 0 };
jest.mock('../../databases/sq_principal', () => {
	const query = jest.fn(async (sql, o = {}) => {
		const v = o.replacements || {};
		sql = sql.trim().replace(/`/g, ''); mock.sql.push({ sql, v, t: !!o.transaction });
		// O nome do banco vai como valor: com crase (bancoEmpresa.banco) a consulta não acharia a tabela
		if (/information_schema/.test(sql) && v.banco !== 'teste_principal') return [];
		if (/information_schema/.test(sql)) return /COLUMN_TYPE/.test(sql) ? [{ t: mock.enum }] : ['ID', ...(mock.colunas ? ['MES_REFERENCIA', 'ANO_REFERENCIA', 'DATA_DESPACHO_ADUANEIRO'] : [])].map((c) => ({ c }));
		if (/^INSERT INTO teste_financeiro\.ct_pagar/.test(sql)) return [501, 1];
		if (/^INSERT INTO teste_principal\.gnre/.test(sql)) {
			if (mock.falharGuia) throw new Error('falha simulada');
			mock.guias.push({ id: 9, tipo_imposto: v.imposto, receita: v.receita, documento: v.documento, transmitir_ie: v.ie, periodo: v.periodo, mes_referencia: v.mes, ano_referencia: v.ano, conta_pagar: v.conta, valor: '100.00' });
			return [9, 1];
		}
		if (/^INSERT INTO teste_principal\.parametro_gnre /.test(sql)) { mock.parametro = { id: 4, ambiente: v.ambiente, ultimo_lote: v.lote }; return [4, 1]; }
		if (/^(INSERT|UPDATE|DELETE)/.test(sql)) return [1, { affectedRows: 1 }];
		if (/FROM teste_principal\.cad_nf nf/.test(sql)) return mock.nota ? [{ ...mock.nota }] : [];
		if (/FROM teste_principal\.gnre g/.test(sql)) return mock.guias.filter((g) => !v.guia || g.id === v.guia).map((g) => ({ ...g }));
		if (/FROM teste_principal\.parametro_gnre_padrao_estado pe/.test(sql)) return [];
		if (/FROM teste_principal\.parametro_gnre_padrao_estado WHERE/.test(sql)) return mock.padroes;
		if (/FROM teste_principal\.parametro_gnre WHERE/.test(sql)) return mock.parametro ? [mock.parametro] : [];
		if (/_gnre (d|x)? ?.*WHERE (d\.)?ID = :id/s.test(sql)) return v.id === 404 ? [] : [{ uf: mock.uf, campo_extra: mock.campoExtra }];
		if (/plano_financeiro/.test(sql)) return [{ tipo: v.c === 99 ? 'T' : 'O', ativo: 'S' }];
		if (/FROM teste_principal\.empresas/.test(sql)) return [{ f: 1, uf: 'PR' }];
		return [];
	});
	return { query, transaction: jest.fn(async (fn) => { const x = await fn({}); mock.confirmadas += 1; return x; }) };
});
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ visivel: jest.fn(async () => true) }));
jest.mock('../../controllers/financeiro/contas_pagar', () => ({ _cadastro: { validar: jest.fn(async (d) => (d.fornecedor ? [] : ['Informe o fornecedor.'])) } }));
jest.mock('../../services/financeiro/teto_gastos', () => ({ conferir: jest.fn(async () => []), doTitulo: (t) => t, ErroTetoGastos: class extends Error { constructor(b) { super(b.join()); this.mensagem = b.join(); } } }));

jest.mock('../../services/fiscal/gnre/transmissao', () => ({ transmitir: jest.fn(), consultar: jest.fn(), imprimir: jest.fn() }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const acoes = require('../../controllers/financeiro/faturamento_acoes');
const teto = require('../../services/financeiro/teto_gastos');
const transmissao = require('../../services/fiscal/gnre/transmissao');
const { ErroGnre } = require('../../services/fiscal/gnre/guia');
const controller = require('../../controllers/fiscal/gnre');

const NOTA = { codigo: 10, filial: 1, numero: '000000055', serie: 2, serie_nome: '1', cli_for: 'C', cliente: 7, cliente_nome: 'CLIENTE TESTE', uf: 'SC', emissao: '2026-12-24', centro_custo: 1, valor_icms_st: '100.00', valor_difal: '0.00', valor_fcp: '3.00', cancelada: 'N', situacao_nfe: 'A', calculo: 'ICMS' };
const CORPO = { fornecedor: 5, plano: 13, centro_custo: 1, tipo_pagamento: 3, vencimento: '2027-01-05', receita: 1, documento: 1 };
async function chamar(metodo, { params = { id: 10 }, body = {} } = {}) {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; }, set(c) { this.cabecalhos = c; return this; }, send(c) { this.corpo = c; return this; } };
	await controller[metodo]({ params, body, userId: 1, headers: {} }, res);
	return res;
}
const gravou = (re) => mock.sql.filter((x) => re.test(x.sql));

beforeEach(() => {
	jest.clearAllMocks();
	Object.assign(mock, { nota: { ...NOTA }, guias: [], sql: [], falharGuia: false, padroes: [], parametro: null, uf: 'SC', campoExtra: '', enum: "enum('ICMS','ICMS_FCP')", confirmadas: 0 });
	helper.verificarPermissao.mockResolvedValue(true);
	acoes.visivel.mockResolvedValue(true);
	filiais.liberada.mockResolvedValue(true);
	teto.conferir.mockResolvedValue([]);
});

describe('permissão e visibilidade', () => {
	test.each([['abrir', '033.34'], ['gerar', '033.34'], ['alterar', '033.40'], ['transmitir', '033.37'], ['consultar', '033.39'], ['imprimir', '033.38'], ['parametros', '315.03'], ['gravarParametros', '315.03']])('%s sem %s responde 403 com o caminho', async (metodo, codigo) => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = await chamar(metodo, { params: { id: 10, guia: 9, filial: 1 }, body: CORPO });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain(codigo);
		expect(gravou(/^(INSERT|UPDATE|DELETE)/)).toHaveLength(0);
	});
	test('nota ou empresa não liberada responde 404', async () => {
		acoes.visivel.mockResolvedValue(false);
		filiais.liberada.mockResolvedValue(false);
		for (const m of ['abrir', 'gerar', 'alterar', 'transmitir', 'consultar', 'imprimir']) expect((await chamar(m)).statusCode).toBe(404);
		for (const m of ['parametros', 'gravarParametros']) expect((await chamar(m, { params: { filial: 3 } })).statusCode).toBe(404);
		for (const m of Object.values(transmissao)) expect(m).not.toHaveBeenCalled();
	});
	test('quem só pode imprimir abre a guia', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '033.38');
		const res = await chamar('abrir');
		expect(res.statusCode).toBe(200);
		expect(res.corpo.permissoes).toEqual({ gerar: false, alterar: false, transmitir: false, consultar: false, imprimir: true });
	});
});

describe('gerar', () => {
	test('grava a conta a pagar e a guia na mesma transação e audita as duas', async () => {
		const res = await chamar('gerar', { body: { ...CORPO, valor: 1 } });
		expect(res.statusCode).toBe(201);
		const [titulo] = gravou(/^INSERT INTO teste_financeiro\.ct_pagar/);
		const [guia] = gravou(/^INSERT INTO teste_principal\.gnre/);
		expect(titulo.t && guia.t).toBe(true);
		expect(titulo.v).toMatchObject({ valor: 100, vencimento: '2027-01-05', competencia: '01/2027', lancamento: '2026-12-24', documento: '1-000000055', nota: 10, plano: 13, centro: 1, tipo: 3 });
		expect(guia.v).toMatchObject({ nota: 10, conta: 501, imposto: 'ICMS', receita: 1, documento: 1, produto: null, mes: 12, ano: 2026 });
		expect(auditoria.registrar.mock.calls.map((c) => c[1].tabela)).toEqual(['gnre', 'ct_pagar']);
	});
	test('falha ao gravar a guia não confirma a conta a pagar', async () => {
		mock.falharGuia = true;
		jest.spyOn(console, 'error').mockImplementationOnce(() => {});
		expect((await chamar('gerar', { body: CORPO })).statusCode).toBe(500);
		expect(mock.confirmadas).toBe(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('lista todos os campos pendentes de uma vez', async () => {
		const res = await chamar('gerar', { body: {} });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining(['Informe o plano financeiro.', 'Informe o tipo de pagamento.', 'Informe o fornecedor.']));
	});
	test('grupo do plano, cadastro de outra UF e despacho exigido', async () => {
		mock.uf = 'RS';
		expect((await chamar('gerar', { body: { ...CORPO, plano: 99 } })).corpo.erros.join()).toMatch(/grupo.*|.*UF da guia é SC/);
		mock.uf = 'SC'; mock.campoExtra = 'DATA_DESPACHO_ADUANEIRO';
		expect((await chamar('gerar', { body: CORPO })).corpo.erros).toEqual([expect.stringMatching(/despacho aduaneiro/)]);
		expect((await chamar('gerar', { body: { ...CORPO, data_despacho: '2026-12-20' } })).statusCode).toBe(201);
	});
	test('nota sem valor responde o motivo e guia do mesmo imposto responde 409', async () => {
		mock.nota.valor_icms_st = '0.00';
		expect((await chamar('gerar', { body: CORPO })).statusCode).toBe(422);
		mock.nota.valor_icms_st = '100.00';
		mock.guias = [{ id: 1, tipo_imposto: 'DIFAL' }];
		expect((await chamar('gerar', { body: CORPO })).statusCode).toBe(201);
		expect((await chamar('gerar', { body: CORPO })).statusCode).toBe(409);
	});
	test('acima do teto de gastos responde 403', async () => {
		teto.conferir.mockResolvedValue(['Acima do teto']);
		const res = await chamar('gerar', { body: CORPO });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.teto_gastos).toBe(true);
	});
});

describe('alterar', () => {
	const GUIA = { id: 9, tipo_imposto: 'ICMS', receita: 1, documento: 1, transmitir_ie: 'N', periodo: '0', mes_referencia: 12, ano_referencia: 2026 };
	const params = { id: 10, guia: '9' };
	test('altera e audita', async () => {
		mock.guias = [GUIA];
		expect((await chamar('alterar', { params, body: { receita: 2, periodo: '1' } })).statusCode).toBe(200);
		expect(gravou(/^UPDATE teste_principal\.gnre/)[0].v).toMatchObject({ id: 9, receita: 2, documento: 1, periodo: '1', imposto: 'ICMS' });
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'gnre', acao: 'A' });
	});
	test('guia autorizada ou em processamento responde 409; de outra nota, 404', async () => {
		for (const codigo_retorno of ['402', '401']) {
			mock.guias = [{ ...GUIA, codigo_retorno, enviada: 1 }];
			expect((await chamar('alterar', { params, body: {} })).statusCode).toBe(409);
		}
		expect((await chamar('alterar', { params: { id: 10, guia: '77' }, body: {} })).statusCode).toBe(404);
		expect(gravou(/^UPDATE/)).toHaveLength(0);
	});
	test('imposto que outra guia da nota já tem responde 409', async () => {
		mock.guias = [GUIA, { ...GUIA, id: 11, tipo_imposto: 'DIFAL' }];
		expect((await chamar('alterar', { params, body: { tipo_imposto: 'DIFAL' } })).statusCode).toBe(409);
	});
});

describe('transmitir, consultar e imprimir', () => {
	const params = { id: 10, guia: '9' };
	const antes = { id: 9, situacao_nome: 'Não transmitida' };
	const depois = { id: 9, situacao_nome: 'Em processamento no portal', codigo_retorno: '400', descricao_retorno: 'Lote recebido', recibo: '123', lote: 8 };
	test('transmite, audita e só confirma o reenvio com true', async () => {
		transmissao.transmitir.mockResolvedValue({ antes, guia: depois, aceita: true, mensagem: 'ok' });
		expect((await chamar('transmitir', { params, body: { confirmar_reenvio: 'S' } })).corpo).toMatchObject({ aceita: true, guia: { id: 9 } });
		expect(transmissao.transmitir).toHaveBeenCalledWith(10, 9, { usuario: 1, confirmarReenvio: false });
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'gnre', registroId: 9, acao: 'A', depois: { retorno: '400 - Lote recebido', recibo: '123', lote: 8 } });
	});
	test('sem resposta do portal responde 502 e fica no histórico; bloqueio 409 não audita', async () => {
		transmissao.transmitir.mockRejectedValue(new ErroGnre(502, 'sem resposta', [], { sem_resposta: true }));
		expect((await chamar('transmitir', { params })).statusCode).toBe(502);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		transmissao.transmitir.mockRejectedValue(new ErroGnre(409, 'x', [], { confirmar_reenvio: true }));
		expect((await chamar('transmitir', { params }))).toMatchObject({ statusCode: 409, corpo: { confirmar_reenvio: true } });
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});
	test('consulta só audita quando a guia mudou', async () => {
		transmissao.consultar.mockResolvedValue({ antes, guia: depois, mudou: false, mensagem: 'ok' });
		await chamar('consultar', { params });
		expect(auditoria.registrar).not.toHaveBeenCalled();
		transmissao.consultar.mockResolvedValue({ antes, guia: depois, mudou: true, mensagem: 'ok' });
		await chamar('consultar', { params });
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});
	test('imprime o PDF do portal', async () => {
		transmissao.imprimir.mockResolvedValue({ nome: 'GNRE-10-9.pdf', pdf: Buffer.from('%PDF') });
		const res = await chamar('imprimir', { params });
		expect(res.cabecalhos['Content-Type']).toBe('application/pdf');
		expect(res.corpo.toString()).toBe('%PDF');
	});
});

describe('parâmetros da empresa', () => {
	const params = { filial: 1 };
	test('cria na versão 2.00 com a UF da empresa e grava os padrões', async () => {
		const res = await chamar('gravarParametros', { params, body: { ambiente: 'HOMOLOGACAO', ultimo_lote: 5, padroes: [{ uf: 'SC', tipo_imposto: 'ICMS_FCP', receita: 1 }] } });
		expect(res.statusCode).toBe(200);
		expect(gravou(/^INSERT INTO teste_principal\.parametro_gnre /)[0].sql).toContain("'ve200'");
		expect(gravou(/^INSERT INTO teste_principal\.parametro_gnre_padrao_estado/)[0].v).toMatchObject({ par: 4, uf: 'SC', receita: 1 });
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'parametro_gnre', acao: 'I' });
	});
	test('retira a UF que não veio e mantém o registro da que ficou', async () => {
		mock.parametro = { id: 4, ambiente: 'PRODUCAO', ultimo_lote: 8 };
		mock.padroes = [{ id: 1, uf: 'SC', tipo_imposto: 'ICMS' }, { id: 2, uf: 'RS', tipo_imposto: 'ICMS' }];
		await chamar('gravarParametros', { params, body: { ambiente: 'PRODUCAO', ultimo_lote: 8, padroes: [{ uf: 'SC' }] } });
		expect(gravou(/^DELETE/).map((x) => x.v.id)).toEqual([2]);
		expect(gravou(/^UPDATE teste_principal\.parametro_gnre_padrao_estado/)[0].v.id).toBe(1);
	});
	test('422: ambiente, lote, UF repetida e banco sem ICMS_FCP', async () => {
		const res = await chamar('gravarParametros', { params, body: { ambiente: 'X', ultimo_lote: -1, padroes: [{ uf: 'SC' }, { uf: 'SC' }] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(3);
		mock.enum = "enum('ICMS','ICMS +FCP')";
		expect((await chamar('gravarParametros', { params, body: { ambiente: 'PRODUCAO', ultimo_lote: 0, padroes: [{ uf: 'SC', tipo_imposto: 'ICMS_FCP' }] } })).corpo.message).toMatch(/script_gnre/);
		expect(gravou(/^(INSERT|UPDATE|DELETE)/)).toHaveLength(0);
	});
});
