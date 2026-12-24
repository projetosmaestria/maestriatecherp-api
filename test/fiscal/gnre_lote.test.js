/*
 * Transmissão da GNRE em lote e oferta da guia ao faturar (services/fiscal/gnre/lote.js e controllers/fiscal/gnre.js), com
 * o banco simulado e o portal trocado por funções: 403, 404, conferência, preenchimento com o padrão da UF e auditoria.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mock = {};
jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (fn) => fn({})),
	query: jest.fn(async (sql, o = {}) => {
		const v = o.replacements || {};
		sql = sql.trim().replace(/`/g, '');
		mock.sql.push({ sql, v });
		if (/information_schema/.test(sql)) return ['ID', 'MES_REFERENCIA', 'ANO_REFERENCIA', 'DATA_DESPACHO_ADUANEIRO'].map((c) => ({ c }));
		if (/^SELECT cad_nf\.CODIGO c/.test(sql)) return mock.filtradas.map((c) => ({ c }));
		if (/^UPDATE teste_principal\.gnre SET/.test(sql)) { Object.assign(mock.guias.find((g) => g.id === v.id), v); return [1, 1]; }
		if (/emitente_razao/.test(sql)) {
			const g = mock.guias.find((x) => x.id === v.guia);
			return [{ ...mock.dados, receita: g.receita ? '100099' : null, documento: g.documento ? '10' : null, documento_tipo: g.documento ? 'NUMERO_NOTA_FISCAL' : null, produto: g.produto ? '20' : null }];
		}
		if (/FROM teste_principal\.parametro_gnre_padrao_estado pe/.test(sql)) return mock.padrao && mock.padrao.imposto === v.imposto ? [mock.padrao] : [];
		if (/^SELECT ID id, AMBIENTE/.test(sql)) return mock.ambiente ? [{ id: 1, ambiente: mock.ambiente }] : [];
		if (/FROM teste_principal\.cad_nf nf/.test(sql)) return mock.notas[v.codigo] ? [{ codigo: v.codigo, ...mock.notas[v.codigo] }] : [];
		if (/FROM teste_principal\.gnre g/.test(sql)) return mock.guias.filter((g) => g.nota === v.nota && (!v.guia || g.id === v.guia)).map((g) => ({ ...g }));
		return [];
	}),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ visivel: jest.fn(async () => true), visiveis: jest.fn(async (req, c) => c) }));
jest.mock('../../controllers/financeiro/faturamento_documentos', () => ({ _interno: { condicaoListagem: jest.fn(async () => ({ sql: ' AND cad_nf.FILIAL = 1' })) } }));
jest.mock('../../services/fiscal/gnre/portal', () => {
	class ErroPortal extends Error {}
	return { ErroPortal, certificadoDaEmpresa: jest.fn(async () => ({})) };
});
jest.mock('../../services/fiscal/gnre/transmissao', () => ({ ...jest.requireActual('../../services/fiscal/gnre/transmissao'), transmitir: jest.fn(), consultar: jest.fn() }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const acoes = require('../../controllers/financeiro/faturamento_acoes');
const { condicaoListagem } = require('../../controllers/financeiro/faturamento_documentos')._interno;
const portal = require('../../services/fiscal/gnre/portal');
const transmissao = require('../../services/fiscal/gnre/transmissao');
const controller = require('../../controllers/fiscal/gnre');

const NOTA = { filial: 1, numero: '55', serie: 2, serie_nome: '1', cli_for: 'C', cliente: 7, cliente_nome: 'CLIENTE TESTE', uf: 'RJ', emissao: '2026-12-24', valor_icms_st: '100.00', valor_difal: '0', valor_fcp: '0', cancelada: 'N', situacao_nfe: 'A', calculo: 'ICMS' };
const GUIA = { tipo_imposto: 'ICMS', receita: 1, documento: 1, produto: 1, valor: '100.00', vencimento: '2026-12-30', codigo_retorno: '', descricao_retorno: '', recibo: '', enviada: 0, conta_pagar: 5 };
const DADOS = {
	conta: 5, valor: '100.00', vencimento: '2026-12-30', hoje: '2026-12-24', cancelada: 'N', situacao_nfe: 'A', chave: '', numero: 55, uf: 'RJ', emissao: '2026-12-24', ibge_nota: '3304557',
	cliente_nome: 'CLIENTE TESTE', cliente_documento: '11222333000181', emitente_cnpj: '11222333000181', emitente_razao: 'EMPRESA', emitente_endereco: 'RUA A', emitente_ibge: '4106902', emitente_cep: '80000000',
};
const PADRAO = { imposto: 'ICMS', receita: 3, receita_codigo: '100099', documento: 4, documento_codigo: '10', documento_tipo: 'NUMERO_NOTA_FISCAL', produto: 6, produto_codigo: '20' };

async function chamar(metodo, { params = {}, query = {}, body = {} } = {}) {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	await controller[metodo]({ params, query, body, userId: 1, headers: {} }, res);
	return res;
}
const conferir = async (notas) => (await chamar('conferirLote', { query: { notas } })).corpo.itens;
const gravacoes = () => mock.sql.filter((x) => /^(INSERT|UPDATE|DELETE)/.test(x.sql));

beforeEach(() => {
	jest.clearAllMocks();
	Object.assign(mock, { sql: [], filtradas: [], ambiente: 'PRODUCAO', padrao: { ...PADRAO }, dados: { ...DADOS }, notas: { 10: { ...NOTA } }, guias: [{ ...GUIA, id: 9, nota: 10 }] });
	helper.verificarPermissao.mockResolvedValue(true);
	acoes.visivel.mockResolvedValue(true);
	acoes.visiveis.mockImplementation(async (req, c) => c);
	portal.certificadoDaEmpresa.mockResolvedValue({});
	condicaoListagem.mockResolvedValue({ sql: ' AND cad_nf.FILIAL = 1' });
	transmissao.transmitir.mockResolvedValue({ antes: { id: 9 }, guia: { id: 9 }, aceita: true, mensagem: 'ok' });
});

describe('permissão e visibilidade', () => {
	test.each([['conferirLote', '710.01'], ['divergenciasLote', '710.02'], ['transmitirLote', '710.01'], ['consultarLote', '710.01'], ['oferta', '033.34']])('%s sem %s responde 403 com o caminho', async (metodo, codigo) => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
		const res = await chamar(metodo, { params: { id: 10, guia: 9 }, query: { notas: '10' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain(codigo);
		expect(transmissao.transmitir).not.toHaveBeenCalled();
	});
	test('nota de empresa não liberada: 404 no envio e fora da conferência e da oferta', async () => {
		acoes.visivel.mockResolvedValue(false);
		acoes.visiveis.mockResolvedValue([]);
		for (const m of ['transmitirLote', 'consultarLote']) expect((await chamar(m, { params: { id: 10, guia: 9 } })).statusCode).toBe(404);
		expect(await conferir('10')).toEqual([]);
		expect((await chamar('oferta', { query: { notas: '10' } })).corpo.notas).toEqual([]);
	});
});

describe('conferência', () => {
	test('guia pronta pode ser transmitida, e nada é gravado', async () => {
		expect(await conferir('10,10')).toMatchObject([{ nota: 10, guia: 9, acao: 'transmitir', motivos: [], completar: [], producao: true }]);
		expect(gravacoes()).toEqual([]);
	});
	test('campos vazios vão com o padrão da UF só se ele for do mesmo imposto', async () => {
		Object.assign(mock.guias[0], { receita: null, documento: null, produto: null });
		expect((await conferir('10'))[0]).toMatchObject({ acao: 'transmitir', completar: ['Receita 100099', 'Documento de origem 10', 'Produto 20'] });
		mock.padrao.imposto = 'DIFAL';
		const [item] = await conferir('10');
		expect(item).toMatchObject({ acao: null, completar: [] });
		expect(item.motivos.join()).toMatch(/Informe a receita.*Informe o documento/);
	});
	test('sem guia, já enviada, sem resposta, autorizada, SP e empresa sem certificado', async () => {
		Object.assign(mock.notas, { 11: { ...NOTA }, 12: { ...NOTA }, 13: { ...NOTA }, 14: { ...NOTA, uf: 'SP' }, 15: { ...NOTA, calculo: '' } });
		mock.guias = [{ ...GUIA, id: 1, nota: 11, codigo_retorno: '400', recibo: '123', enviada: 1 }, { ...GUIA, id: 2, nota: 12, enviada: 1 }, { ...GUIA, id: 3, nota: 13, codigo_retorno: '402', recibo: '1' }, { ...GUIA, id: 4, nota: 14 }];
		const itens = await conferir('10,11,12,13,14,15');
		expect(itens.map((i) => i.acao)).toEqual([null, 'consultar', null, null, null, null]);
		expect(itens.map((i) => i.motivos.join())).toEqual([expect.stringMatching(/ainda não foi gerada/), '', expect.stringMatching(/sem resposta/), expect.stringMatching(/já foi autorizada/), expect.stringMatching(/SP não aceita/), expect.stringMatching(/não calcula a guia/)]);
		mock.guias = [{ ...GUIA, id: 9, nota: 10 }];
		portal.certificadoDaEmpresa.mockRejectedValue(new portal.ErroPortal('sem certificado'));
		expect((await conferir('10'))[0]).toMatchObject({ acao: null, motivos: ['sem certificado'] });
	});
	test('sem marcar notas usa os filtros da listagem, avisa o limite e esconde as autorizadas', async () => {
		mock.filtradas = [10, ...Array.from({ length: 200 }, (x, i) => 1000 + i)];
		const { corpo } = await chamar('conferirLote', { query: { filial: '1' } });
		expect(corpo).toMatchObject({ marcadas: false, excedeu: true, limite: 200 });
		expect(corpo.itens).toHaveLength(1);
		expect(require('../../databases/sq_principal').query.mock.calls.find((c) => /^SELECT cad_nf/.test(c[0].trim()))[1].replacements).toBeUndefined();
		expect(mock.sql.find((x) => /^SELECT cad_nf/.test(x.sql)).sql).toContain('AND cad_nf.FILIAL = 1');
		Object.assign(mock, { filtradas: [10], ambiente: 'HOMOLOGACAO' });
		Object.assign(mock.guias[0], { codigo_retorno: '402', recibo: '1', descricao_retorno: 'ok (ambiente de testes)' });
		expect((await chamar('conferirLote')).corpo.itens).toEqual([]);
	});
	test('mais de 200 marcadas e filtro inválido são recusados', async () => {
		expect((await chamar('conferirLote', { query: { notas: Array.from({ length: 201 }, (x, i) => i + 1).join(',') } })).statusCode).toBe(422);
		condicaoListagem.mockResolvedValue({ erro: { status: 403, message: 'Esta empresa não está liberada para você.' } });
		expect((await chamar('conferirLote')).statusCode).toBe(403);
	});
	test('divergências: as que não podem ir e as rejeitadas, com o motivo do portal', async () => {
		mock.notas[11] = { ...NOTA };
		mock.notas[12] = { ...NOTA };
		mock.guias.push({ ...GUIA, id: 1, nota: 11, codigo_retorno: '213', recibo: '1', descricao_retorno: 'Produto obrigatório' });
		mock.notas[13] = { ...NOTA };
		mock.guias.push({ ...GUIA, id: 2, nota: 13, codigo_retorno: '402', recibo: '1' });
		const { corpo } = await chamar('divergenciasLote', { query: { notas: '10,11,12,13' } });
		expect(corpo.itens.map((i) => [i.nota, i.motivos[0]])).toEqual([[11, 'Rejeitada: Produto obrigatório'], [12, expect.stringMatching(/ainda não foi gerada/)]]);
	});
});

describe('envio de uma guia do lote', () => {
	const params = { id: 10, guia: '9' };
	test('completa com o padrão, audita as duas mudanças e envia sem confirmar reenvio', async () => {
		Object.assign(mock.guias[0], { receita: null, produto: 0 });
		expect((await chamar('transmitirLote', { params, body: { confirmar_reenvio: true } })).corpo).toMatchObject({ aceita: true });
		const [g] = gravacoes();
		expect(g.sql).toMatch(/SET RECEITA_GNRE_ID = :receita, PRODUTO_GNRE_ID = :produto WHERE ID = :id/);
		expect(g.v).toEqual({ id: 9, receita: 3, produto: 6 });
		expect(transmissao.transmitir).toHaveBeenCalledWith(10, 9, { usuario: 1 });
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar.mock.calls[0][1].descricao).toMatch(/padrão da UF/);
	});
	test.each([['vencida', () => { mock.dados.vencimento = '2026-12-01'; }, /já passou/], ['sem resposta', () => { mock.guias[0].enviada = 1; }, /sem resposta/], ['em processamento', () => { Object.assign(mock.guias[0], { recibo: '1', codigo_retorno: '400' }); }, /já foi enviada/]])('guia %s não é enviada nem completada', async (nome, preparar, motivo) => {
		mock.guias[0].produto = null;
		preparar();
		const res = await chamar('transmitirLote', { params });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(motivo);
		expect(gravacoes()).toEqual([]);
		expect(transmissao.transmitir).not.toHaveBeenCalled();
	});
	test('guia de outra nota responde 404', async () => {
		expect((await chamar('transmitirLote', { params: { id: 10, guia: 77 } })).statusCode).toBe(404);
		expect((await chamar('transmitirLote', { params: { id: 10, guia: 'x' } })).statusCode).toBe(404);
	});
});

test('oferta: só a nota com valor, transação que calcula a guia e sem guia do imposto', async () => {
	Object.assign(mock.notas, { 11: { ...NOTA }, 12: { ...NOTA, valor_icms_st: '0' }, 13: { ...NOTA, calculo: 'NENHUM' }, 14: { ...NOTA, cli_for: 'F' } });
	const { corpo } = await chamar('oferta', { query: { notas: '10,11,12,13,14' } });
	expect(corpo.notas).toMatchObject([{ nota: 11, descricao: '1-55', uf: 'RJ', imposto_nome: 'ICMS-ST', valor: 100 }]);
});
