/*
 * Testes da Integração Precode (services/integracao/precode): regras puras e o cliente da API com a requisição
 * simulada (nunca a Precode real). Listas, vínculos, exportação e importação foram testados nos bancos reais (mac e
 * nrvmoveis só leitura; gravação no aguia com dados TESTE) contra um servidor Precode falso.
 * Rodar: npx jest test/integracao/precode
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/integracao/precode/regras');
const { criarCliente } = require('../../services/integracao/precode/cliente');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const falhaAsync = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não lançou'); };
const empresa = { filial: 1, url: 'https://api.exemplo/v1/', token: 'TOKEN' };

describe('URL, erros e SKU', () => {
	test('v3 e junção de caminho', () => {
		expect(regras.urlV3('https://www.precode.com.br/api/v1')).toBe('https://www.precode.com.br/api/v3');
		expect(regras.juntarUrl('https://a/v1/', '/erp/transportadora')).toBe('https://a/v1/erp/transportadora');
	});
	test('mensagem de erro da Precode (inclusive "memsagem")', () => {
		expect(regras.mensagemErro(400, '{"codigoErro":"12","mensagem":"SKU inválido"}')).toBe('12 - SKU inválido');
		expect(regras.mensagemErro(400, { codigoErro: '9', memsagem: 'erro' })).toBe('9 - erro');
		expect(regras.mensagemErro(500, '')).toBe('a Precode respondeu 500');
	});
	test('SKU do produto pelo vínculo da empresa', () => {
		const p = { codigo: 15, num_original: 'REF-1', outro_cod: 'X9' };
		expect(regras.skuDoProduto(p, 'CODIGO')).toBe('15');
		expect(regras.skuDoProduto(p, 'IDENTIFICACAO_1')).toBe('REF-1');
		expect(regras.skuDoProduto(p, 'IDENTIFICACAO_2')).toBe('X9');
		expect(regras.colunaSku('IDENTIFICACAO_2')).toBe('outro_cod');
		expect(regras.codigoDaLista({ sku: 'A', referencia: 'B' }, 'IDREFERENCIA')).toBe('B');
	});
});

describe('produto/grade da Precode', () => {
	const json = { produto: { codigoAgrupador: '123', titulo: 'Cadeira', NCM: '94017100', precoSite: 0, precoAvista: 150, atributos: [] } };
	test('produto sem atributos: o agrupador é o código de barras; preço à vista sem preço do site', () => {
		const p = regras.lerProdutoGrade(json);
		expect(p).toMatchObject({ codigo_agrupador: '123', ncm: '9401.71.00', atributos: [] });
		expect(regras.classificar(p)).toEqual({ tipo: 'produto', codigo_barras: '123' });
		expect(regras.precoVenda(p)).toBe(150);
	});
	test('um atributo sem grade: produto com o EAN; grade com eixos X e Y e as fotos', () => {
		const um = regras.lerProdutoGrade({ produto: { ...json.produto, atributos: [{ sku: 'S1', ean: '789', fotoprincipal: 'f1' }] } });
		expect(regras.classificar(um)).toEqual({ tipo: 'produto', codigo_barras: '789' });
		const grade = regras.lerProdutoGrade({ produto: { ...json.produto, atributos: [
			{ sku: 'A', tipogradex: 'COR', nomegradex: 'AZUL', tipogradey: 'VOLTAGEM', nomegradey: '110V', fotoprincipal: 'f1', fotosadicional: [{ foto: 'f2' }] },
			{ sku: 'B', tipogradex: 'COR', nomegradex: 'VERDE' },
		] } });
		expect(regras.classificar(grade).tipo).toBe('grade');
		expect(regras.eixosDaGrade(grade)).toEqual(['COR', 'VOLTAGEM']);
		expect(grade.atributos[0].fotos).toEqual(['f1', 'f2']);
		expect(regras.lerProdutoGrade({})).toBeNull();
	});
});

describe('vínculos, CSV e filtros', () => {
	test('o mesmo item do SAX em dois códigos da Precode é recusado', () => {
		const ler = (l) => regras.lerVinculos(l, { campoPrecode: 'precode', campoSax: 'fornecedor', nomeSax: 'O fornecedor' });
		expect(ler([{ precode: '1', fornecedor: 5 }, { precode: '2', fornecedor: 0 }, { fornecedor: 3 }])).toEqual([{ precode: '1', sax: 5 }, { precode: '2', sax: 0 }]);
		expect(falha(() => ler([{ precode: '1', fornecedor: 5 }, { precode: '2', fornecedor: 5 }])).status).toBe(422);
	});
	test('HTML fora dos textos longos', () => {
		expect(regras.semTags('<div>Linha 1<br>Linha&nbsp;2</div>\r\n')).toBe('Linha 1 Linha 2');
	});
	test('filtros da exportação', () => {
		expect(regras.filtrosExportacao({ grupo: '3', ativos: 'S', de: '2026-01-01' })).toMatchObject({ grupo: 3, ativos: true, destacados: false, de: '2026-01-01', ate: '' });
		expect(falha(() => regras.filtrosExportacao({ de: '2026-02-01', ate: '2026-01-01' })).status).toBe(422);
		expect(falha(() => regras.filtrosExportacao({ subgrupo: 2 })).message).toMatch(/grupo do subgrupo/);
	});
});

describe('cliente da API (requisição simulada)', () => {
	const resposta = (status, corpo) => ({ ok: status < 400, status, text: async () => corpo, arrayBuffer: async () => Buffer.from(corpo) });
	test('GET com o token no Authorization e a URL v3', async () => {
		const chamadas = [];
		const api = criarCliente({ requisitar: async (url, o) => { chamadas.push({ url, auth: o.headers.Authorization }); return resposta(200, '{"transportadora":[]}'); } });
		expect(await api.get(empresa, '/erp/transportadora')).toEqual({ transportadora: [] });
		await api.get(empresa, '/products/query/1/sku', { v3: true });
		expect(chamadas).toEqual([{ url: 'https://api.exemplo/v1/erp/transportadora', auth: 'TOKEN' }, { url: 'https://api.exemplo/v3/products/query/1/sku', auth: 'TOKEN' }]);
	});
	test('sem URL ou token: 422; erro da Precode: 502 com a mensagem; 404 mantido; resposta não JSON', async () => {
		const api = criarCliente({ requisitar: async () => resposta(401, '{"codigoErro":"401","mensagem":"Token inválido"}') });
		expect((await falhaAsync(api.get({ ...empresa, token: '' }, '/x'))).status).toBe(422);
		expect((await falhaAsync(api.get({ ...empresa, url: '' }, '/x'))).message).toMatch(/URL de integração/);
		const e = await falhaAsync(api.get(empresa, '/x'));
		expect(e.status).toBe(502);
		expect(e.message).toMatch(/401 - Token inválido/);
		expect((await falhaAsync(criarCliente({ requisitar: async () => resposta(404, '') }).get(empresa, '/x'))).status).toBe(404);
		expect((await falhaAsync(criarCliente({ requisitar: async () => resposta(200, '<html>') }).get(empresa, '/x'))).message).toMatch(/não é JSON/);
		expect((await falhaAsync(criarCliente({ requisitar: async () => { throw new Error('ECONNREFUSED'); } }).get(empresa, '/x'))).status).toBe(502);
	});
	test('foto: baixa só http(s) e devolve null quando falha', async () => {
		const api = criarCliente({ requisitar: async (url) => (url.includes('ok') ? resposta(200, 'PNG') : resposta(404, '')) });
		expect((await api.baixar('https://x/ok.png')).toString()).toBe('PNG');
		expect(await api.baixar('https://x/nao.png')).toBeNull();
		expect(await api.baixar('file:///c:/x.png')).toBeNull();
	});
});
