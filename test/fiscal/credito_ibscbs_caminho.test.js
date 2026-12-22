/*
 * Endereço da API da CBS na Receita por variável (decisão 13 de docs/fiscal/fase3_cbs.md): CBS_CAMINHO_PRODUCAO e
 * CBS_CAMINHO_PRODUCAO_RESTRITA trocam o caminho de cada ambiente; valor inválido vale o padrão e vai para o console.
 * Rodar: npx jest test/fiscal/credito_ibscbs_caminho
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', chave: () => 'teste', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(async () => []), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../services/fiscal/painel_cbs/credencial', () => ({ aoObterToken: jest.fn(async () => {}) }));
const cliente = require('../../services/fiscal/credito_ibscbs/cliente');

beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { console.error.mockRestore(); });

test('sem as variáveis: os caminhos padrão', () => {
	expect(cliente.caminho('PRODUCAO', {})).toBe('apuracao-cbs/v2');
	expect(cliente.caminho('PRODUCAO_RESTRITA', {})).toBe('prr-apuracao-cbs/v2');
	// Ambiente desconhecido segue a produção restrita, como antes
	expect(cliente.caminho('OUTRO', { CBS_CAMINHO_PRODUCAO: 'x/v9' })).toBe('prr-apuracao-cbs/v2');
});

test('com as variáveis: o caminho de cada ambiente (sem a barra final)', () => {
	const env = { CBS_CAMINHO_PRODUCAO: 'apuracao-cbs/v3/', CBS_CAMINHO_PRODUCAO_RESTRITA: 'prr-apuracao-cbs/v3' };
	expect(cliente.caminho('PRODUCAO', env)).toBe('apuracao-cbs/v3');
	expect(cliente.caminho('PRODUCAO_RESTRITA', env)).toBe('prr-apuracao-cbs/v3');
	expect(console.error).not.toHaveBeenCalled();
});

test.each(['/apuracao-cbs/v3', 'apuracao-cbs/../v3', 'https://outro.gov.br/v3', 'Apuracao/v3', 'a//b', '..', 'a b', 'a?x=1'])('inválido "%s": usa o padrão e registra no console', (valor) => {
	expect(cliente.caminho('PRODUCAO', { CBS_CAMINHO_PRODUCAO: valor })).toBe('apuracao-cbs/v2');
	expect(cliente.caminhoValido(valor)).toBe(false);
});

test('as chamadas usam o caminho configurado', async () => {
	const urls = [];
	const buscar = jest.fn(async (url) => {
		urls.push(url);
		if (url.endsWith('/token')) return { status: 200, ok: true, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ access_token: 'tk', expires_in: 3600 }) };
		return { status: 201, ok: true, json: async () => ({ tiqueteSolicitacao: 'T1', tEASegundos: 5 }) };
	});
	const env = { CBS_URL_API: 'http://127.0.0.1:9', CBS_CAMINHO_PRODUCAO: 'apuracao-cbs/v3' };
	await cliente.solicitarCreditos({ id: 'a', segredo: 'b', ambiente: 'PRODUCAO' }, '11222333', { env, buscar });
	expect(urls[1]).toBe('http://127.0.0.1:9/apuracao-cbs/v3/creditos/11222333');
});
