jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'demo', porEmpresa: (f) => { const c = f(); return () => c; } }));
jest.mock('../../services/parametro/empresa', () => ({ codigosPermitidos: jest.fn(), liberada: jest.fn() }));

const db = require('../../databases/sq_principal');
const EmpresaService = require('../../services/parametro/empresa');
const catalogo = require('../../utils/integracoes_catalogo');
const helper = require('../../utils/helper.util');
const { ativas, ativar } = require('../../controllers/parametro/integracoes');

const chamar = async () => {
	const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
	await ativas({ query: {}, userId: 5 }, res);
	expect(res.status).not.toHaveBeenCalled();
	return res.json.mock.calls[0][0];
};

describe('GET /integracoes/ativas', () => {
	beforeEach(() => {
		db.query.mockResolvedValue([{ codigo: 1, nome: 'Matriz', situacao: 'A' }, { codigo: 2, nome: 'Filial', situacao: 'A' }]);
		jest.spyOn(catalogo, 'ligadas').mockResolvedValue(new Map([[1, new Set(['magento1', 'mercos'])]]));
		jest.spyOn(catalogo, 'registradas').mockResolvedValue(new Map([[2, new Set(['vipp'])]]));
	});

	test('chaves traz também as que ainda são do desktop; data só as refeitas', async () => {
		EmpresaService.codigosPermitidos.mockResolvedValue(null);
		const r = await chamar();
		expect(r.chaves.sort()).toEqual(['magento1', 'mercos', 'vipp']);
		expect(r.data.map((i) => i.chave)).toEqual(['mercos']);
		expect(r.data[0].empresas).toEqual([{ codigo: 1, nome: 'Matriz', ligada: true }]);
		expect(r.total).toBe(1);
		// Registrada na loja, mas não ligada, não vale para as ações do registro
		expect(r.empresas_chaves).toEqual({ vipp: [], magento1: [1], mercos: [1] });
	});

	test('integração de empresa não liberada fica de fora', async () => {
		EmpresaService.codigosPermitidos.mockResolvedValue([2]);
		db.query.mockResolvedValue([{ codigo: 2, nome: 'Filial', situacao: 'A' }]);
		const r = await chamar();
		expect(r.chaves).toEqual(['vipp']);
		expect(r.data).toEqual([]);
	});

	test('sem empresa liberada não consulta as integrações', async () => {
		EmpresaService.codigosPermitidos.mockResolvedValue([]);
		const r = await chamar();
		expect(r).toEqual({ total: 0, data: [], chaves: [], empresas_chaves: {} });
		expect(catalogo.ligadas).not.toHaveBeenCalled();
	});

	afterEach(() => jest.restoreAllMocks());
});

describe('Correios: ligada só com o acesso preenchido', () => {
	const colunas = (lista) => lista.map((c) => ({ t: 'empresas', c }));
	const ligadas = async (lista) => {
		db.query.mockReset();
		db.query.mockResolvedValueOnce(colunas(lista)).mockResolvedValue([{ chave: 'correios', empresa: 1 }]);
		catalogo.renovarEstrutura();
		const mapa = await catalogo.ligadas(null, ['correios']);
		catalogo.renovarEstrutura();
		return { mapa, sql: (db.query.mock.calls[1] || [''])[0] };
	};

	test('confere usuário, senha e cartão na mesma consulta', async () => {
		const { mapa, sql } = await ligadas(['CORREIO_ATIVO', 'ID_CORREIO_API', 'SENHA_CORREIO_API', 'CORREIO_NUMERO_CARTAO_POSTAGEM']);
		expect([...mapa.get(1)]).toEqual(['correios']);
		for (const c of ['ID_CORREIO_API', 'SENHA_CORREIO_API', 'CORREIO_NUMERO_CARTAO_POSTAGEM']) expect(sql).toContain(`TRIM(IFNULL(\`${c}\`, '')) <> ''`);
	});

	test('base sem as colunas do acesso: não conta como ligada', async () => {
		expect((await ligadas(['CORREIO_ATIVO'])).mapa.size).toBe(0);
	});
});

describe('Shopee: em desenvolvimento, não ativa', () => {
	const tentar = async (permissao) => {
		db.query.mockReset();
		helper.verificarPermissao.mockResolvedValue(permissao);
		const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
		await ativar({ params: { chave: 'shopee', id: 1 }, userId: 5 }, res);
		expect(db.query).not.toHaveBeenCalled();
		return { status: res.status.mock.calls[0][0], corpo: res.json.mock.calls[0][0] };
	};

	test('com permissão: 422 com o aviso, sem gravar', async () => {
		const r = await tentar(true);
		expect(r.status).toBe(422);
		expect(r.corpo.message).toContain('em desenvolvimento');
	});

	test('sem permissão: 403 com o caminho, sem gravar', async () => {
		const r = await tentar(false);
		expect(r.status).toBe(403);
		expect(r.corpo.message).toContain('1013.02');
	});

	test('fica fora do menu Integrações', () => {
		expect(catalogo.obter('shopee')).toMatchObject({ bloco: 'marketplaces', web: 'em_desenvolvimento' });
		expect(catalogo.refeitas().map((i) => i.chave)).not.toContain('shopee');
	});
});
