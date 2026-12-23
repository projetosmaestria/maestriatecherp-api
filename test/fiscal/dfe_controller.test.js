/*
 * Documentos fiscais recebidos — parte HTTP (controllers/fiscal/dfe.js) com os serviços simulados, sem banco:
 * 403 com o caminho da permissão (1043.01 a .06), consulta pela 033.20 (só NF-e) e pela 485.01 (só CT-e), empresa não
 * liberada → 404, 422 com a lista, documentos de duas empresas num lote → 422, auditoria da manifestação e da
 * configuração sem a senha, "Buscar agora" em espera → 429 com o horário, e o catálogo das rotas (/dfe).
 * Lançar a entrada (1043.04 e 032.01): 403 de cada uma, tipo sem consulta → 404 e auditoria só do que foi gravado.
 * Rodar: npx jest test/fiscal/dfe_controller
 */
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
	config: (n) => process.env[n],
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../services/fiscal/dfe', () => {
	const real = {
		constantes: jest.requireActual('../../services/fiscal/dfe/constantes'),
		regras: jest.requireActual('../../services/fiscal/dfe/regras'),
		catalogo: jest.requireActual('../../services/fiscal/dfe/catalogo'),
	};
	return {
		...real,
		configuracao: { ler: jest.fn(), listar: jest.fn(async () => []), gravar: jest.fn(), gravarCertificado: jest.fn(), paraTela: jest.fn((c) => c), paraBanco: (d) => (d ? String(d) : null) },
		consulta: { listar: jest.fn(async () => ({ total: 0, data: [] })), lerDocumentos: jest.fn(), detalhe: jest.fn() },
		manifestacao: { manifestar: jest.fn() },
		distribuicao: { consultar: jest.fn(), xmlCompleto: jest.fn() },
		cron: { ligado: () => false },
	};
});

jest.mock('../../services/compra/documento_recebido', () => ({ entradaDaNfe: jest.fn(), cte: { conferir: jest.fn(), lancar: jest.fn() } }));

const recebido = require('../../services/compra/documento_recebido');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const dfe = require('../../services/fiscal/dfe');
const ctrl = require('../../controllers/fiscal/dfe');

function resposta() {
	const r = { statusCode: 200, corpo: null, headers: {} };
	r.status = (s) => { r.statusCode = s; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	r.set = (k, v) => { r.headers[k] = v; return r; };
	r.send = (c) => { r.corpo = c; return r; };
	return r;
}
const comPermissoes = (...lista) => helper.verificarPermissao.mockImplementation(async (p) => lista.includes(p));
const req = (extra = {}) => ({ userId: 9, query: {}, params: {}, body: {}, headers: {}, ...extra });

beforeEach(() => jest.clearAllMocks());

describe('permissões', () => {
	test('sem 1043.01, 033.20 nem 485.01: 403 com o caminho da 1043.01', async () => {
		comPermissoes();
		const res = resposta();
		await ctrl.index(req(), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/1043 - Documentos fiscais recebidos \(MD-e\).*Consultar \(1043\.01\)/s);
		expect(dfe.consulta.listar).not.toHaveBeenCalled();
	});

	test('033.20 consulta só NF-e e 485.01 só CT-e (decisão 11)', async () => {
		comPermissoes('033.20');
		let res = resposta();
		await ctrl.index(req({ query: {} }), res);
		expect(dfe.consulta.listar.mock.calls[0][1].tipo).toBe('NFE');
		res = resposta();
		await ctrl.index(req({ query: { tipo: 'CTE' } }), res);
		expect(res.corpo).toEqual({ total: 0, total_valor: 0, data: [] });
		comPermissoes('485.01');
		await ctrl.index(req({ query: {} }), resposta());
		expect(dfe.consulta.listar.mock.calls[1][1].tipo).toBe('CTE');
	});

	test('manifestar exige 1043.03; buscar 1043.02; configuração 1043.06', async () => {
		comPermissoes('1043.01');
		let res = resposta();
		await ctrl.manifestar(req({ body: { ids: [1], evento: 'ciencia' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('1043.03');
		res = resposta();
		await ctrl.buscar(req({ params: { filial: '1' } }), res);
		expect(res.corpo.permissao).toBe('1043.02');
		res = resposta();
		await ctrl.gravarConfiguracao(req({ params: { filial: '1' } }), res);
		expect(res.corpo.permissao).toBe('1043.06');
		res = resposta();
		await ctrl.enviarCertificado(req({ params: { filial: '1' } }), res);
		expect(res.corpo.permissao).toBe('1043.06');
	});
});

describe('lançar a entrada', () => {
	test('exige 1043.04 e também a da nota de entrada (032.01)', async () => {
		comPermissoes('1043.01');
		let res = resposta();
		await ctrl.lancarCte(req({ body: { ids: [1] } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('1043.04');
		comPermissoes('1043.01', '1043.04');
		for (const acao of ['entrada', 'conferirCte', 'lancarCte']) {
			res = resposta();
			await ctrl[acao](req({ params: { id: '1' }, body: { ids: [1] } }), res);
			expect(res.statusCode).toBe(403);
			expect(res.corpo.permissao).toBe('032.01');
		}
		expect(recebido.entradaDaNfe).not.toHaveBeenCalled();
		expect(recebido.cte.lancar).not.toHaveBeenCalled();
	});

	test('quem só consulta NF-e não lança CT-e, e o contrário', async () => {
		comPermissoes('033.20', '1043.04', '032.01');
		let res = resposta();
		await ctrl.conferirCte(req({ body: { ids: [1] } }), res);
		expect(res.statusCode).toBe(404);
		comPermissoes('485.01', '1043.04', '032.01');
		res = resposta();
		await ctrl.entrada(req({ params: { id: '1' } }), res);
		expect(res.statusCode).toBe(404);
	});

	test('auditoria só dos CT-e gravados, com o título quando há', async () => {
		comPermissoes('1043.01', '1043.04', '032.01');
		recebido.cte.lancar.mockResolvedValue({ empresa: 1, lancados: 1, resultados: [
			{ id: 1, numero: '500', ok: true, nota: 900, valor: 150.4, cfop: '2.353', fornecedor: { codigo: 70 }, titulo: { codigo: 31, documento: 'TR-000000500/01-01', valor: '150.40', vencimento: '2027-01-10', fornecedor: 70 } },
			{ id: 2, numero: '501', ok: false, mensagem: 'A transportadora não está cadastrada.' },
		] });
		const res = resposta();
		await ctrl.lancarCte(req({ body: { ids: [1, 2] } }), res);
		expect(res.corpo.lancados).toBe(1);
		const tabelas = auditoria.registrar.mock.calls.map(([, d]) => [d.tabela, d.registroId]);
		expect(tabelas).toEqual(expect.arrayContaining([['cad_nf', 900], ['ct_pagar', 31]]));
		expect(tabelas.filter(([t]) => t === 'cad_nf')).toHaveLength(1);
	});
});

describe('empresas e documentos', () => {
	test('empresa não liberada ao usuário: 404', async () => {
		comPermissoes('1043.06');
		filiais.liberada.mockResolvedValueOnce(false);
		const res = resposta();
		await ctrl.gravarConfiguracao(req({ params: { filial: '3' }, body: { processado_por: 'WEB' } }), res);
		expect(res.statusCode).toBe(404);
		expect(dfe.configuracao.gravar).not.toHaveBeenCalled();
	});

	test('422 da configuração volta com a lista dos problemas', async () => {
		comPermissoes('1043.06');
		dfe.configuracao.gravar.mockRejectedValueOnce(Object.assign(new Error('Confira'), { status: 422, erros: ['Envie o certificado', 'Qive ativa'] }));
		const res = resposta();
		await ctrl.gravarConfiguracao(req({ params: { filial: '1' }, body: { processado_por: 'WEB' } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Envie o certificado', 'Qive ativa']);
	});

	test('manifestar documentos de duas empresas no mesmo lote: 422', async () => {
		comPermissoes('1043.01', '1043.03');
		dfe.consulta.lerDocumentos.mockResolvedValueOnce([{ id: 1, empresa: 1, tipo: 'NFE' }, { id: 2, empresa: 2, tipo: 'NFE' }]);
		const res = resposta();
		await ctrl.manifestar(req({ body: { ids: [1, 2], evento: 'ciencia' } }), res);
		expect(res.statusCode).toBe(422);
		expect(dfe.manifestacao.manifestar).not.toHaveBeenCalled();
	});

	test('evento desconhecido: 422', async () => {
		comPermissoes('1043.01', '1043.03');
		const res = resposta();
		await ctrl.manifestar(req({ body: { ids: [1], evento: 'aprovar' } }), res);
		expect(res.statusCode).toBe(422);
	});

	test('manifestação registrada gera auditoria só dos documentos aceitos', async () => {
		comPermissoes('1043.01', '1043.03');
		const docs = [{ id: 1, empresa: 1, tipo: 'NFE', numero: '10', emitente: 'A', manifesto_rotulo: 'Sem manifestação' }, { id: 2, empresa: 1, tipo: 'NFE', numero: '11', emitente: 'B', manifesto_rotulo: 'Sem manifestação' }];
		dfe.consulta.lerDocumentos.mockResolvedValueOnce(docs);
		dfe.configuracao.ler.mockResolvedValueOnce({ filial: 1 });
		dfe.manifestacao.manifestar.mockResolvedValueOnce({ rotulo: 'Ciência da operação', justificativa: '', registrados: 1, resultados: [{ id: 1, ok: true, protocolo: '9' }, { id: 2, ok: false, mensagem: 'x' }] });
		const res = resposta();
		await ctrl.manifestar(req({ body: { ids: [1, 2], evento: 'ciencia' } }), res);
		expect(res.statusCode).toBe(200);
		expect(dfe.manifestacao.manifestar.mock.calls[0][2]).toBe(210210);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'nfe_destinadas', registroId: 1, acao: 'A', depois: { manifestacao: 'Ciência da operação', protocolo: '9' } });
	});

	test('certificado: a senha não vai para a auditoria nem para a resposta', async () => {
		comPermissoes('1043.06');
		const tela = { filial: 1, nome: 'X', processado_por: 'DESKTOP', ambiente_rotulo: 'Homologação', certificado: { titular: 'EMPRESA', cnpj: '1', validade: '2027-01-01 00:00:00' } };
		dfe.configuracao.gravarCertificado.mockResolvedValueOnce({ antes: { ...tela, certificado: null }, depois: tela });
		const res = resposta();
		await ctrl.enviarCertificado(req({ params: { filial: '1' }, body: { arquivo: Buffer.from('pfx').toString('base64'), senha: 'senha-secreta' } }), res);
		expect(res.statusCode).toBe(200);
		expect(JSON.stringify(res.corpo)).not.toContain('senha-secreta');
		expect(JSON.stringify(auditoria.registrar.mock.calls.map((c) => c[1]))).not.toContain('senha-secreta');
		expect(dfe.configuracao.gravarCertificado.mock.calls[0][2]).toBe('senha-secreta');
	});

	test('"Buscar agora" com NF-e e CT-e em espera: 429 com o horário', async () => {
		comPermissoes('1043.02');
		dfe.configuracao.ler.mockResolvedValue({ filial: 1, consultarCte: true });
		dfe.distribuicao.consultar.mockRejectedValue(Object.assign(new Error('espera de 1 hora'), { status: 429, ate: '2026-11-29 15:00:00' }));
		const res = resposta();
		await ctrl.buscar(req({ params: { filial: '1' } }), res);
		expect(res.statusCode).toBe(429);
		expect(res.corpo.ate).toBe('2026-11-29 15:00:00');
		dfe.configuracao.ler.mockReset();
		dfe.distribuicao.consultar.mockReset();
	});
});

describe('catálogos', () => {
	test('cada campo do filtro avançado compila e as colunas padrão existem', () => {
		const { compilar, OPERADORES } = require('../../utils/filtro_avancado');
		const campos = dfe.catalogo.campos();
		Object.entries(campos).forEach(([chave, c]) => {
			const operador = Object.keys(OPERADORES[c.tipo])[0];
			const valor = { texto: 'abc123', numero: 1, data: '2026-11-01', lista: ['NFE'], sn: undefined }[c.tipo];
			expect(() => compilar({ op: 'E', itens: [{ campo: chave, operador, valor }] }, campos)).not.toThrow();
		});
		const colunas = dfe.catalogo.colunas();
		expect(Object.keys(colunas).filter((c) => colunas[c].padrao)).toEqual(expect.arrayContaining(['emissao', 'tipo', 'emitente', 'valor', 'manifesto', 'prazo']));
		expect(colunas.emitente.fixa).toBe(true);
	});

	test('as telas estão registradas no filtro salvo e nas colunas da grid', () => {
		const fs = require('fs');
		expect(fs.readFileSync(require.resolve('../../controllers/geral/filtro_salvo'), 'utf8')).toMatch(/documentos_recebidos:/);
		expect(fs.readFileSync(require.resolve('../../controllers/geral/grid_preferencia'), 'utf8')).toMatch(/documentos_recebidos:/);
	});

	test('rotas /dfe ligadas ao controller', () => {
		const router = require('../../routes/fiscal/dfe');
		const rotas = router.stack.map((l) => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
		expect(rotas).toEqual(expect.arrayContaining(['GET /documentos', 'POST /documentos/manifestar', 'GET /documentos/:id', 'POST /documentos/:id/xml_completo',
			'GET /documentos/:id/danfe', 'GET /documentos/:id/entrada', 'POST /documentos/cte/conferir', 'POST /documentos/cte/lancar', 'PUT /empresas/:filial', 'POST /empresas/:filial/certificado', 'POST /empresas/:filial/testar', 'POST /empresas/:filial/buscar']));
	});
});
