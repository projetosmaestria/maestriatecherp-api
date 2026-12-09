/*
 * Roteador do SysNF (services/fiscal/sysnf/roteador.js) e GET /sysnf/faturamento/:id (controllers/fiscal/sysnf_documento.js),
 * sem banco e sem rede: qual documento o faturamento é (modelo da série e serviços), se a empresa o emite pelo SysNF e a
 * situação mostrada na tela do faturamento. Rodar: npx jest test/fiscal/sysnf_roteador
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
	config: (n) => process.env[n],
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ visivel: jest.fn(async () => true) }));

const mockDb = { nf: null, empresa: {} };
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	emTransacao: jest.fn(async (t, fn) => fn({})),
	consultar: jest.fn(async (sql) => {
		const s = sql.replace(/\s+/g, ' ');
		if (/FROM teste_principal\.empresas/.test(s) && /SYSNF_URL/.test(s)) return [{ ...mockDb.empresa }];
		if (/SELECT CNPJ FROM teste_principal\.empresas/.test(s)) return [{ CNPJ: mockDb.empresa.CNPJ }];
		if (/FROM teste_principal\.cad_nf N LEFT JOIN teste_principal\.series S/.test(s)) return mockDb.nf ? [{ ...mockDb.nf }] : [];
		throw new Error(`consulta não prevista: ${s.slice(0, 120)}`);
	}),
	executar: jest.fn(async () => 1),
}));

const roteador = require('../../services/fiscal/sysnf/roteador');
const ctrl = require('../../controllers/fiscal/sysnf_documento');
const faturamentos = require('../../controllers/financeiro/faturamento_acoes');

const NF = (extra = {}) => ({
	CODIGO: 16631, FILIAL: 1, NUMERO_NF: 5674, SITUACAO_NFE: 'N', CHAVE_NFE: '', PROTOCOLO_NFE: '', AMBIENTE_NFE: 0, ULT_MOTIVO_NFE: '',
	SITUACAO_NFSE: 'N', NUMERO_NFSE: 0, COD_VERIFICACAO_NFSE: '', ULT_MOTIVO_NFSE: '', MODELO: '55', QTD_SERVICOS: 0, ...extra,
});

beforeEach(() => {
	jest.clearAllMocks();
	mockDb.nf = NF();
	mockDb.empresa = { FILIAL: 1, CNPJ: '07.266.363/0001-12', SYSNF_URL: 'https://sysnf.exemplo.com.br', SYSNF_TOKEN_EMITENTE: 'et_x', SYSNF_TIPOS: 'nfce,nfe' };
});

describe('tipo do documento', () => {
	test('modelo 55 é NF-e, 65 é NFC-e, outra série com serviços é NFS-e e sem serviços não é documento fiscal', () => {
		expect(roteador.tipoDoDocumento('55', false)).toBe('nfe');
		expect(roteador.tipoDoDocumento('65', true)).toBe('nfce');
		expect(roteador.tipoDoDocumento('01', true)).toBe('nfse');
		expect(roteador.tipoDoDocumento('01', false)).toBeNull();
		expect(roteador.tipoDoDocumento(null, false)).toBeNull();
	});
});

describe('documento do faturamento', () => {
	test('NF-e habilitada na empresa: usa o SysNF', async () => {
		const d = await roteador.documento(16631);
		expect(d).toMatchObject({ codigo: 16631, filial: 1, tipo: 'nfe', nome: 'NF-e', usa_sysnf: true, situacao: 'N', numero: 5674 });
	});

	test('documento que a empresa não habilitou segue pelo caminho antigo', async () => {
		mockDb.empresa.SYSNF_TIPOS = 'nfce';
		expect((await roteador.documento(16631)).usa_sysnf).toBe(false);
		mockDb.empresa.SYSNF_TIPOS = 'nfce,nfe'; mockDb.empresa.SYSNF_URL = '';
		expect((await roteador.documento(16631)).usa_sysnf).toBe(false);
	});

	test('protocolo 0 do desktop vira vazio', async () => {
		mockDb.nf = NF({ PROTOCOLO_NFE: '0' });
		expect((await roteador.documento(16631)).protocolo).toBe('');
	});

	test('NFC-e: chave, protocolo, ambiente e motivo vêm do cadastro da nota', async () => {
		mockDb.nf = NF({ MODELO: '65', SITUACAO_NFE: 'A', CHAVE_NFE: '4'.repeat(44), PROTOCOLO_NFE: '123', AMBIENTE_NFE: 2, ULT_MOTIVO_NFE: '(100) Autorizado' });
		expect(await roteador.documento(16631)).toMatchObject({ tipo: 'nfce', usa_sysnf: true, situacao: 'A', chave_acesso: '4'.repeat(44), protocolo: '123', ambiente: 2, motivo: '(100) Autorizado' });
	});

	test('NFS-e: lê situação, número e verificação dos campos da NFS-e', async () => {
		mockDb.empresa.SYSNF_TIPOS = 'nfse';
		mockDb.nf = NF({ MODELO: '01', QTD_SERVICOS: 2, SITUACAO_NFE: 'N', SITUACAO_NFSE: 'A', NUMERO_NFSE: 321, COD_VERIFICACAO_NFSE: 'ABC123', ULT_MOTIVO_NFSE: 'ok' });
		expect(await roteador.documento(16631)).toMatchObject({ tipo: 'nfse', nome: 'NFS-e', usa_sysnf: true, situacao: 'A', numero: 321, chave_acesso: 'ABC123', protocolo: '', ambiente: null, motivo: 'ok' });
	});

	test('nota que não é documento fiscal (série modelo 01 sem serviços)', async () => {
		mockDb.nf = NF({ MODELO: '01' });
		expect(await roteador.documento(16631)).toMatchObject({ tipo: null, nome: null, usa_sysnf: false });
	});

	test('faturamento que não existe devolve null', async () => {
		mockDb.nf = null;
		expect(await roteador.documento(1)).toBeNull();
	});

	test('empresa sem cadastro de SysNF não derruba a consulta', async () => {
		mockDb.empresa = {};
		expect((await roteador.documento(16631)).usa_sysnf).toBe(false);
	});
});

describe('GET /sysnf/faturamento/:id', () => {
	const resposta = () => {
		const r = { statusCode: 200, corpo: null };
		r.status = (s) => { r.statusCode = s; return r; };
		r.json = (c) => { r.corpo = c; return r; };
		return r;
	};

	test('devolve a situação fiscal', async () => {
		const res = resposta();
		await ctrl.documento({ userId: 9, params: { id: '16631' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ tipo: 'nfe', usa_sysnf: true, situacao: 'N' });
	});

	test('id inválido: 422; faturamento que o usuário não enxerga ou que não existe: 404', async () => {
		let res = resposta();
		await ctrl.documento({ userId: 9, params: { id: 'abc' } }, res);
		expect(res.statusCode).toBe(422);

		faturamentos.visivel.mockResolvedValueOnce(false);
		res = resposta();
		await ctrl.documento({ userId: 9, params: { id: '16631' } }, res);
		expect(res.statusCode).toBe(404);

		mockDb.nf = null;
		res = resposta();
		await ctrl.documento({ userId: 9, params: { id: '16631' } }, res);
		expect(res.statusCode).toBe(404);
	});
});
