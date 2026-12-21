/*
 * Previsão de viagem (chamado 51693): distância pela rota do Google Maps (services/vendas/previsao_viagem/rota.js) e a
 * chave da empresa como parâmetro secreto (controllers/parametro/parametros_sistema.js).
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../services/vendas/previsao_viagem/banco', () => ({
	PRI: () => 'dp_principal', PUB: () => 'dp_publico', FIN: () => 'dp_financeiro',
	consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), r2: (v) => Math.round((Number(v) || 0) * 100) / 100, moeda: (v) => String(v), agora: () => ({}),
}));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async (t, l) => l) }));

const b = require('../../services/vendas/previsao_viagem/banco');
const parametrosCliente = require('../../utils/parametros_cliente');
const rota = require('../../services/vendas/previsao_viagem/rota');
const { _teste } = require('../../controllers/parametro/parametros_sistema');
const { todos } = require('../../utils/parametros_catalogo');

const EMPRESA = { nome: 'Empresa Exemplo', endereco: 'Rua das Indústrias', numero: '100', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR', cep: '80010000' };
const CLIENTE = { endereco: 'Rua A', numero: 'S/N', bairro: 'Vila', cidade: 'Maringá', uf: 'pr', cep: '87000-000', endereco_e: '', numero_e: '', bairro_e: '', cidade_e: '', uf_e: '', cep_e: '' };

function banco({ chave = 'AIzaChaveDeTeste1234', empresa = EMPRESA, orcamento = null, cliente = CLIENTE } = {}) {
	b.consultar.mockImplementation(async (sql) => {
		if (sql.includes('empresa_parametros')) return chave === null ? [] : [{ k: chave }];
		if (sql.includes('.empresas')) return empresa ? [empresa] : [];
		if (sql.includes('cad_orca')) return orcamento ? [orcamento] : [];
		if (sql.includes('cad_clie')) return cliente ? [cliente] : [];
		return [];
	});
}
const google = (status, corpo) => jest.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => corpo }));

beforeEach(() => {
	jest.clearAllMocks();
	rota._cache.clear();
	parametrosCliente.colunasExistentes.mockImplementation(async (t, l) => l);
});

describe('endereço', () => {
	test('monta só as partes preenchidas, sem número S/N e com CEP formatado', () => {
		expect(rota.montarEndereco(CLIENTE)).toBe('Rua A - Vila, Maringá - PR, 87000-000, Brasil');
		expect(rota.montarEndereco({ cidade: 'Curitiba', uf: 'PR', cep: '00000-000' })).toBe('Curitiba - PR, Brasil');
		expect(rota.montarEndereco({ endereco: 'Rua B', numero: '10' })).toBe('');
	});
	test('destino: o do orçamento quando é do mesmo cliente', async () => {
		banco({ orcamento: { cliente: 9, endereco: 'Av. Entrega', numero: '5', bairro: '', cidade: 'Londrina', uf: 'PR', cep: '' } });
		expect(await rota.destino({ orcamento: 3, cliente: 9 })).toEqual({ texto: 'Av. Entrega, 5, Londrina - PR, Brasil', fonte: 'orcamento' });
	});
	test('destino: cliente trocado na tela ignora o endereço do orçamento', async () => {
		banco({ orcamento: { cliente: 8, endereco: 'Av. Entrega', numero: '5', cidade: 'Londrina', uf: 'PR' } });
		expect((await rota.destino({ orcamento: 3, cliente: 9 })).fonte).toBe('principal');
	});
	test('destino: endereço de entrega do cliente antes do principal', async () => {
		banco({ cliente: { ...CLIENTE, endereco_e: 'Rua de Entrega', cidade_e: 'Cascavel', uf_e: 'PR' } });
		expect(await rota.destino({ cliente: 9 })).toEqual({ texto: 'Rua de Entrega, Cascavel - PR, Brasil', fonte: 'entrega' });
	});
	test('destino: sem cliente nem orçamento = null', async () => {
		banco();
		expect(await rota.destino({})).toBeNull();
	});
});

describe('chave da empresa', () => {
	test('disponível só com a chave gravada e a coluna criada', async () => {
		banco();
		expect(await rota.disponivel(1)).toBe(true);
		banco({ chave: '  ' });
		expect(await rota.disponivel(1)).toBe(false);
		banco({ chave: null });
		expect(await rota.disponivel(1)).toBe(false);
		parametrosCliente.colunasExistentes.mockResolvedValue([]);
		banco();
		expect(await rota.disponivel(1)).toBe(false);
		expect(await rota.disponivel(0)).toBe(false);
	});
});

describe('calcular', () => {
	test('km de ida com uma casa, duração, origem, destino e link; a chave vai só no cabeçalho', async () => {
		banco();
		const f = google(200, { routes: [{ distanceMeters: 425349, duration: '18000s' }] });
		const r = await rota.calcular({ filial: 1, cliente: 9 }, { fetcher: f });
		expect(r).toMatchObject({ km: 425.3, duracao_min: 300, destino: { fonte: 'principal' }, origem: { nome: 'Empresa Exemplo' } });
		expect(r.origem.texto).toBe('Rua das Indústrias, 100 - Centro, Curitiba - PR, 80010-000, Brasil');
		expect(r.link).toMatch(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
		expect(r.link).not.toMatch(/AIza/);
		const [url, op] = f.mock.calls[0];
		expect(url).toBe('https://routes.googleapis.com/directions/v2:computeRoutes');
		expect(op.headers['X-Goog-Api-Key']).toBe('AIzaChaveDeTeste1234');
		expect(JSON.parse(op.body)).toMatchObject({ travelMode: 'DRIVE', destination: { address: 'Rua A - Vila, Maringá - PR, 87000-000, Brasil' } });
	});
	test('a mesma rota não é consultada de novo (custo no Google)', async () => {
		banco();
		const f = google(200, { routes: [{ distanceMeters: 1000, duration: '60s' }] });
		await rota.calcular({ filial: 1, cliente: 9 }, { fetcher: f });
		await rota.calcular({ filial: 1, cliente: 9 }, { fetcher: f });
		expect(f).toHaveBeenCalledTimes(1);
	});
	test('sem chave: 422 sem chamar o Google', async () => {
		banco({ chave: '' });
		const f = google(200, {});
		await expect(rota.calcular({ filial: 1, cliente: 9 }, { fetcher: f })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/não tem a chave/) });
		expect(f).not.toHaveBeenCalled();
	});
	test('empresa sem endereço e cliente sem endereço: 422', async () => {
		banco({ empresa: { nome: 'X', cidade: '', uf: '', cep: '' } });
		await expect(rota.calcular({ filial: 1, cliente: 9 }, { fetcher: google(200, {}) })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/empresa está sem endereço/) });
		banco({ cliente: { ...CLIENTE, cidade: '', uf: '', cep: '' } });
		await expect(rota.calcular({ filial: 1, cliente: 9 }, { fetcher: google(200, {}) })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/endereço de entrega/) });
	});
	test('sem rota: 422; chave recusada: 502 com a explicação', async () => {
		banco();
		await expect(rota.calcular({ filial: 1, cliente: 9 }, { fetcher: google(200, {}) })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/não encontrou uma rota/) });
		jest.spyOn(console, 'error').mockImplementation(() => {});
		await expect(rota.calcular({ filial: 1, cliente: 9 }, { fetcher: google(403, { error: { status: 'PERMISSION_DENIED', message: 'API key not valid' } }) }))
			.rejects.toMatchObject({ status: 502, message: expect.stringMatching(/recusou a chave/) });
		rota._cache.clear();
		await expect(rota.calcular({ filial: 1, cliente: 9 }, { fetcher: google(400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } }) }))
			.rejects.toMatchObject({ status: 502, message: expect.stringMatching(/recusou a chave/) });
		await expect(rota.calcular({ filial: 1, cliente: 9 }, { fetcher: google(400, { error: { status: 'INVALID_ARGUMENT', message: 'Invalid address' } }) }))
			.rejects.toMatchObject({ status: 502, message: expect.stringMatching(/não entendeu o endereço/) });
		await expect(rota.calcular({ filial: 1, cliente: 9 }, { fetcher: jest.fn(async () => { throw new Error('timeout'); }) }))
			.rejects.toMatchObject({ status: 502, message: expect.stringMatching(/não respondeu/) });
	});
});

describe('parâmetro secreto', () => {
	const cat = todos('empresa');
	test('a chave está no catálogo da empresa como segredo, na tabela do MaestriaTech', () => {
		expect(cat.google_maps_chave).toMatchObject({ tipo: 'texto', segredo: true, tabela: 'empresa_parametros' });
		expect(cat.google_maps_chave.ajuda.length).toBeGreaterThan(30);
	});
	test('mascarada para a tela e para o log (só os 4 últimos caracteres)', () => {
		expect(_teste.mascarar('AIzaChaveDeTeste1234')).toBe('••••••••1234');
		expect(_teste.mascarar('')).toBe('');
		expect(_teste.mascarar(null)).toBe('');
		expect(_teste.semSegredos(cat, { google_maps_chave: 'AIzaXYZ9876', frete_pagar_dias_vencimento: 30 })).toEqual({ google_maps_chave: '••••••••9876', frete_pagar_dias_vencimento: 30 });
		expect(_teste.paraLog({ google_maps_chave: cat.google_maps_chave }, { google_maps_chave: 'AIzaXYZ9876' })).toEqual({ google_maps_chave: '••••••••9876' });
	});
	test('a máscara devolvida pela tela não é gravada; uma chave nova ou vazia é', () => {
		expect(_teste.validar(cat, { google_maps_chave: '••••••••1234' })).toEqual({ valores: {}, problemas: [] });
		expect(_teste.validar(cat, { google_maps_chave: ' AIzaNova ' }).valores).toEqual({ google_maps_chave: 'AIzaNova' });
		expect(_teste.validar(cat, { google_maps_chave: '' }).valores).toEqual({ google_maps_chave: '' });
	});
});

describe('km da cidade', () => {
	test('municipios.UF com o código IBGE do estado vira a sigla', () => {
		const { siglaUf } = require('../../services/vendas/previsao_viagem/consulta');
		expect(siglaUf('41')).toBe('PR');
		expect(siglaUf(35)).toBe('SP');
		expect(siglaUf('sc')).toBe('SC');
		expect(siglaUf('99')).toBe('');
		expect(siglaUf(null)).toBe('');
	});
});
