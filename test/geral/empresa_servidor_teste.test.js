/*
 * Login no servidor de teste (DB_LOCAL_HOST): o prefixo da Xkey vale quando o banco existe lá; senão a empresa é
 * procurada pelo CNPJ nas filiais dos bancos do servidor (services/geral/empresa_servidor_teste.js), inclusive com
 * a Xkey sem o cadastro, recusando por excesso de consultas ou com o prefixo "0" do cliente com servidor próprio.
 * Sem banco: mysql2 e a Xkey simulados. Rodar: npx jest test/geral/empresa_servidor_teste
 */
let mockBancos = {};
let mockServidorFora = false;
let mockXkey = null;
const mockConsultas = [];

jest.mock('mysql2/promise', () => ({
	createConnection: jest.fn(async () => {
		if (mockServidorFora) throw new Error('connect ETIMEDOUT');
		return {
			query: jest.fn(async (sql) => {
				mockConsultas.push(sql);
				if (/SHOW DATABASES/.test(sql)) return [Object.keys(mockBancos).map((p) => ({ Database: `${p}_principal` }))];
				const banco = /FROM `(\w+)_principal`\.empresas/.exec(sql);
				if (banco) {
					const filiais = mockBancos[banco[1]];
					if (!filiais) throw Object.assign(new Error('sem tabela'), { code: 'ER_NO_SUCH_TABLE' });
					return [filiais.map((cnpj) => ({ cnpj }))];
				}
				return [[]];
			}),
			end: jest.fn(async () => {}),
		};
	}),
}));

jest.mock('node-fetch', () => jest.fn(async () => {
	const { status, json } = mockXkey;
	return { status, ok: status >= 200 && status < 300, json: async () => json };
}));

const XKEY = '15551588000149';
const TAGLIARI = '02167184000104';
const AGUIA = '31179186000111';

const respostaXkey = (dados) => ({ status: 200, json: { dados } });

function carregar() {
	jest.resetModules();
	return require('../../services/geral/empresa_cnpj');
}

beforeEach(() => {
	process.env.DB_LOCAL_HOST = '192.168.100.241';
	delete process.env.EMPRESAS_FIXAS;
	delete process.env.URL_NODE_PROPRIA;
	mockServidorFora = false;
	mockConsultas.length = 0;
	mockBancos = {
		xkeysti: ['15.551.588/0001-49'],
		tagliari: [TAGLIARI],
		aguia: ['31.179.186/0001-11', '31.179.186/0002-00'],
		aguia2024: [AGUIA],
		semfiliais: null,
	};
	mockXkey = respostaXkey({ unidade: 'XKEY', prefixo_banco: 'xkeysti', ip: '173.16.239.254', token_api: 'tk' });
	jest.spyOn(console, 'info').mockImplementation(() => {});
	jest.spyOn(console, 'warn').mockImplementation(() => {});
	jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	jest.restoreAllMocks();
	delete process.env.DB_LOCAL_HOST;
});

describe('empresa no servidor de teste (DB_LOCAL_HOST)', () => {
	test('prefixo da Xkey que existe no servidor de teste: usado como veio, conectando no servidor de teste', async () => {
		const empresas = carregar();
		const empresa = await empresas.localizar(XKEY);
		expect(empresa).toMatchObject({ cnpj: XKEY, prefixo: 'xkeysti', nome: 'XKEY', tokenApi: 'tk', urlApi: null });
		expect(empresas.servidorDaEmpresa(empresa).host).toBe('192.168.100.241');
	});

	test('cliente com servidor próprio (prefixo "0", url_node): acha o banco pelo CNPJ e ignora o url_node', async () => {
		mockXkey = respostaXkey({ unidade: 'TAGLIARI', prefixo_banco: '0', ip: '0', url_node: 'https://cliente.ngrok.dev', token_api: 'tk2' });
		const empresa = await carregar().localizar(TAGLIARI);
		expect(empresa).toMatchObject({ prefixo: 'tagliari', nome: 'TAGLIARI', tokenApi: 'tk2', urlApi: null });
	});

	test('Xkey sem o cadastro (404): acha o banco pelo CNPJ', async () => {
		mockXkey = { status: 404, json: { erro: true, msg: 'CNPJ não encontrado ou sem prefixo do banco e IP cadastrados.' } };
		const empresa = await carregar().localizar(TAGLIARI);
		expect(empresa).toMatchObject({ cnpj: TAGLIARI, prefixo: 'tagliari', nome: null, tokenApi: null });
	});

	test('Xkey recusando por excesso de consultas (429): não impede o login no servidor de teste', async () => {
		mockXkey = { status: 429, json: { erro: true, msg: 'Muitas consultas.' } };
		const empresa = await carregar().localizar(TAGLIARI);
		expect(empresa.prefixo).toBe('tagliari');
	});

	test('CNPJ em mais de um banco: prefere o que começa pelo prefixo da Xkey', async () => {
		mockXkey = respostaXkey({ unidade: 'AGUIA', prefixo_banco: 'agui', ip: '0' });
		mockBancos = { aaa: [AGUIA], aguia2024: [AGUIA] };
		const empresa = await carregar().localizar(AGUIA);
		expect(empresa.prefixo).toBe('aguia2024');
	});

	test('banco da Xkey ausente e CNPJ em nenhum banco: 404 com a explicação', async () => {
		mockXkey = respostaXkey({ unidade: 'NOVA', prefixo_banco: 'nova', ip: '10.0.0.1' });
		await expect(carregar().localizar('08156542000160')).rejects.toMatchObject({ status: 404, message: expect.stringContaining('"nova"') });
	});

	test('sem cadastro na Xkey e sem banco no servidor de teste: empresa não encontrada', async () => {
		mockXkey = { status: 404, json: {} };
		await expect(carregar().localizar('08156542000160')).rejects.toMatchObject({ status: 404, message: expect.stringContaining('Empresa não encontrada') });
	});

	test('banco sem a tabela de filiais fica de fora da busca, sem erro', async () => {
		mockXkey = { status: 404, json: {} };
		const empresa = await carregar().localizar(TAGLIARI);
		expect(empresa.prefixo).toBe('tagliari');
		expect(mockConsultas.some((sql) => sql.includes('`semfiliais_principal`'))).toBe(true);
	});

	test('o índice do servidor de teste é montado uma vez para várias empresas', async () => {
		mockXkey = { status: 404, json: {} };
		const empresas = carregar();
		await empresas.localizar(TAGLIARI);
		await empresas.localizar(AGUIA);
		expect(mockConsultas.filter((sql) => /SHOW DATABASES/.test(sql))).toHaveLength(1);
	});

	test('servidor de teste fora do ar: vale o prefixo da Xkey, como antes', async () => {
		mockServidorFora = true;
		const empresa = await carregar().localizar(XKEY);
		expect(empresa.prefixo).toBe('xkeysti');
	});

	test('EMPRESAS_FIXAS continua valendo sem consultar o servidor de teste', async () => {
		process.env.EMPRESAS_FIXAS = `${AGUIA}=aguia@local`;
		const empresa = await carregar().localizar(AGUIA);
		expect(empresa.prefixo).toBe('aguia');
		expect(mockConsultas).toHaveLength(0);
	});
});

describe('sem DB_LOCAL_HOST (produção)', () => {
	test('o servidor de teste não é consultado e o prefixo e o IP da Xkey valem', async () => {
		delete process.env.DB_LOCAL_HOST;
		const empresas = carregar();
		const empresa = await empresas.localizar(XKEY);
		expect(empresa).toMatchObject({ prefixo: 'xkeysti', ip: '173.16.239.254' });
		expect(empresas.servidorDaEmpresa(empresa).host).toBe('173.16.239.254');
		expect(require('mysql2/promise').createConnection).not.toHaveBeenCalled();
	});

	test('Xkey sem o cadastro: empresa não encontrada, sem procurar em outro servidor', async () => {
		delete process.env.DB_LOCAL_HOST;
		mockXkey = { status: 404, json: {} };
		await expect(carregar().localizar(TAGLIARI)).rejects.toMatchObject({ status: 404 });
		expect(mockConsultas).toHaveLength(0);
	});
});
