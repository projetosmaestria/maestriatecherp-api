/*
 * Licença do Open Finance: o vínculo de uma conta (Contas movimento > Open Finance) só passa com vaga na quantidade
 * contratada na Xkey ("Usuários" do módulo OpenFinance do SAX - OpenFinance, matriz e filiais somadas). Belka, 15/12/2026:
 * 10 contas na TecnoSpeed com 1 contratada, porque o ERP não conferia a licença.
 * Sem banco e sem rede (modelos e Xkey simulados). Rodar: npx jest test/financeiro/open_finance_licenca
 */

jest.mock('../../models/financeiro/contas_movimento', () => ({ findAll: jest.fn() }));
jest.mock('../../models/parametro/empresa', () => ({ findAll: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ atual: jest.fn(), config: jest.fn() }));
jest.mock('../../services/geral/login_xkey', () => ({ urlXkey: jest.fn(() => 'https://xkey/maestriaerp_app/open_finance_licenca'), postarXkey: jest.fn() }));

const contasMovimento = require('../../models/financeiro/contas_movimento');
const Filial = require('../../models/parametro/empresa');
const bancoEmpresa = require('../../utils/banco_empresa');
const loginXkey = require('../../services/geral/login_xkey');
const licenca = require('../../services/financeiro/open_finance_licenca');

const MATRIZ = '09419550000114';
const FILIAL = '09419550000203';
const OUTRA = '11222333000144';
const xkey = (status, json) => loginXkey.postarXkey.mockResolvedValue({ status, ok: status >= 200 && status < 300, json });

beforeEach(() => {
	jest.clearAllMocks();
	bancoEmpresa.atual.mockReturnValue({ cnpj: MATRIZ, tokenApi: 'tok', prefixo: 'belka' });
	bancoEmpresa.config.mockReturnValue('');
	contasMovimento.findAll.mockResolvedValue([]);
	Filial.findAll.mockResolvedValue([{ codigo: 1, cnpj: '09.419.550/0001-14' }, { codigo: 2, cnpj: FILIAL }, { codigo: 3, cnpj: OUTRA }]);
});

describe('open_finance_licenca.conferirVaga', () => {
	test('MaestriaTech sem o total em uso (versão anterior): conta as ligadas neste banco; consulta sem token', async () => {
		xkey(200, { grupo: '09419550', limite: 2, em_uso_xkey: 0 });
		contasMovimento.findAll.mockResolvedValue([{ codigo: 10, filial: 1 }]);
		await expect(licenca.conferirVaga({ titular: FILIAL, contaAtual: 20 })).resolves.toMatchObject({ conferida: true, limite: 2, emUso: 1 });
		expect(loginXkey.postarXkey).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ cnpj: MATRIZ, titular: FILIAL }), 60000);
	});

	test('sem vaga: 409 (conta da matriz e da filial somadas, a de outra raiz não conta)', async () => {
		xkey(200, { grupo: '09419550', limite: 2, em_uso_xkey: 0 });
		contasMovimento.findAll.mockResolvedValue([{ codigo: 10, filial: 1 }, { codigo: 11, filial: 2 }, { codigo: 12, filial: 3 }]);
		await expect(licenca.conferirVaga({ titular: MATRIZ, contaAtual: 20 })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('2 em uso de 2') });
	});

	test('3 contratadas, 1 ativa e 2 aguardando autorização: 409, mesmo com uma só ligada neste banco', async () => {
		xkey(200, { limite: 3, em_uso_xkey: 0, em_uso: 3, pendentes: 2, sem_acesso: false });
		contasMovimento.findAll.mockImplementation(async ({ where }) => (where.open_finance ? [{ codigo: 10, filial: 1 }] : []));
		await expect(licenca.conferirVaga({ titular: MATRIZ, contaAtual: 20 })).rejects.toMatchObject({
			status: 409, message: expect.stringMatching(/3 em uso de 3.*2 ainda sem a autorização concluída.*peça à Xkey para desligar/),
		});
	});

	test('revogada no banco libera a vaga, mesmo ainda marcada como ligada no ERP', async () => {
		xkey(200, { limite: 1, em_uso_xkey: 0, em_uso: 0, pendentes: 0, sem_acesso: false });
		contasMovimento.findAll.mockImplementation(async ({ where }) => (where.open_finance ? [{ codigo: 10, filial: 1 }] : []));
		await expect(licenca.conferirVaga({ titular: MATRIZ, contaAtual: 20 })).resolves.toMatchObject({ conferida: true, emUso: 0 });
	});

	test('TecnoSpeed sem reconhecer um dos CNPJs: vale o maior entre o total da MaestriaTech e as ligadas neste banco', async () => {
		xkey(200, { limite: 1, em_uso_xkey: 0, em_uso: 0, pendentes: 0, sem_acesso: true });
		contasMovimento.findAll.mockImplementation(async ({ where }) => (where.open_finance ? [{ codigo: 10, filial: 1 }] : []));
		await expect(licenca.conferirVaga({ titular: MATRIZ, contaAtual: 20 })).rejects.toMatchObject({ status: 409 });
	});

	test('envia a conta que está sendo ligada e só os CNPJs do grupo', async () => {
		xkey(200, { limite: 1, em_uso_xkey: 0, em_uso: 0 });
		contasMovimento.findAll.mockResolvedValue([{ codigo: 20, banco: '033-7', agencia: '4541-0', conta: '013011534-4', openfinance_hash: 'abc' }]);
		await licenca.conferirVaga({ titular: MATRIZ, contaAtual: 20 });
		expect(loginXkey.postarXkey.mock.calls[0][1]).toEqual({
			cnpj: MATRIZ, titular: MATRIZ, documentos: [MATRIZ, FILIAL], conta: { hash: 'abc', banco: '033', agencia: '4541', conta: '013011534' },
		});
	});

	test('contas cadastradas pela API do MaestriaTech Chamados ocupam vaga', async () => {
		xkey(200, { grupo: '09419550', limite: 1, em_uso_xkey: 1 });
		await expect(licenca.conferirVaga({ titular: MATRIZ, contaAtual: 20 })).rejects.toMatchObject({ status: 409 });
	});

	test('a conta que está sendo ligada não conta contra ela mesma', async () => {
		xkey(200, { grupo: '09419550', limite: 1, em_uso_xkey: 0 });
		contasMovimento.findAll.mockResolvedValue([{ codigo: 20, filial: 1 }]);
		await expect(licenca.conferirVaga({ titular: MATRIZ, contaAtual: 20 })).resolves.toMatchObject({ conferida: true, emUso: 0 });
	});

	test('sem o MaestriaTech - OpenFinance habilitado (limite 0): 409', async () => {
		xkey(200, { grupo: '09419550', limite: 0, em_uso_xkey: 0 });
		await expect(licenca.conferirVaga({ titular: MATRIZ, contaAtual: 20 })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('não tem o MaestriaTech - OpenFinance') });
	});

	test('MaestriaTech fora do ar ou sem reconhecer a empresa: 503, sem ligar a conta', async () => {
		loginXkey.postarXkey.mockRejectedValue(new Error('ECONNREFUSED'));
		await expect(licenca.conferirVaga({ titular: MATRIZ })).rejects.toMatchObject({ status: 503 });
		xkey(404, { erro: true });
		await expect(licenca.conferirVaga({ titular: MATRIZ })).rejects.toMatchObject({ status: 503, message: expect.stringContaining('não reconheceu') });
		xkey(500, null);
		await expect(licenca.conferirVaga({ titular: MATRIZ })).rejects.toMatchObject({ status: 503 });
	});

	test('não depende de token: empresa sem token_api confere do mesmo jeito (o token do Open Finance é só de terceiros)', async () => {
		bancoEmpresa.atual.mockReturnValue({ cnpj: MATRIZ, tokenApi: null });
		xkey(200, { grupo: '09419550', limite: 1, em_uso_xkey: 0 });
		await expect(licenca.conferirVaga({ titular: MATRIZ })).resolves.toMatchObject({ conferida: true });
		expect(loginXkey.postarXkey.mock.calls[0][1]).not.toHaveProperty('token');
	});

	test('ambiente simulado e banco único (demo) não conferem', async () => {
		bancoEmpresa.config.mockReturnValue('S');
		await expect(licenca.conferirVaga({ titular: MATRIZ })).resolves.toEqual({ conferida: false });
		bancoEmpresa.config.mockReturnValue('');
		bancoEmpresa.atual.mockReturnValue({ cnpj: null, padrao: true });
		await expect(licenca.conferirVaga({ titular: MATRIZ })).resolves.toEqual({ conferida: false });
		expect(loginXkey.postarXkey).not.toHaveBeenCalled();
	});

	test('grupo: raiz do CNPJ ou o CPF inteiro', () => {
		expect(licenca.grupo('09.419.550/0001-14')).toBe('09419550');
		expect(licenca.grupo('123.456.789-09')).toBe('12345678909');
		expect(licenca.grupo('')).toBe('');
	});
});
