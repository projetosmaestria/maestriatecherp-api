/*
 * Recebimentos > Cobranças: cabeçalho da duplicata (desktop F4 "Cabeçalho...", tela DadosDuplicata). Os dados do
 * emitente podem ser trocados só na impressão, sem gravar no cadastro da empresa. Sem banco.
 */
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', banco: (b) => `x_${b}` }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn() }));
jest.mock('../../services/financeiro/cobranca/dados', () => ({ apoio: jest.fn(), empresas: jest.fn(), dataIso: (d) => d }));
jest.mock('../../controllers/financeiro/cobranca', () => ({ exigir: jest.fn(), titulosDaSelecao: jest.fn(), PERMISSAO: { acessar: { codigo: '113.01' } } }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({}));
jest.mock('../../controllers/financeiro/contas_receber_acoes', () => ({ _interno: { extenso: () => 'valor por extenso' } }));
jest.mock('../../controllers/financeiro/cobranca_acoes', () => ({ _interno: { nomeTitulo: () => '' } }));

const db = require('../../databases/sq_financeiro');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const dados = require('../../services/financeiro/cobranca/dados');
const cobranca = require('../../controllers/financeiro/cobranca');
const impressos = require('../../controllers/financeiro/cobranca_impressos');

const EMPRESA = { codigo: 1, razao_social: 'EMPRESA DO CADASTRO', cnpj: '11.111.111/0001-11', endereco: 'Rua do Cadastro', numero: '5', complemento: 'Sala 1', bairro: 'Centro', cidade: 'Maringá', estado: 'PR', cep: '87000-000', telefone: '4433330000' };
const TITULOS = [
	{ codigo: 10, filial: 1, cliente: 7, documento: 'D10', valor: 100, acrescimo: 0, vencimento: '2026-12-10', data_lancamento: '2026-11-01', impres_duplic: 'S' },
	{ codigo: 11, filial: 1, cliente: 7, documento: 'D11', valor: 50, acrescimo: 0, vencimento: '2026-12-10', data_lancamento: '2026-11-01', impres_duplic: 'N' },
];
const resposta = () => { const r = {}; r.status = jest.fn(() => r); r.json = jest.fn(() => r); return r; };

beforeEach(() => {
	jest.clearAllMocks();
	cobranca.exigir.mockResolvedValue(true);
	cobranca.titulosDaSelecao.mockResolvedValue(TITULOS);
	filiais.liberada.mockResolvedValue(true);
	dados.empresas.mockResolvedValue(new Map([[1, EMPRESA]]));
	dados.apoio.mockResolvedValue({ empresas: new Map([[1, EMPRESA]]), clientes: new Map([[7, { nome: 'Cliente' }]]), tipos: new Map() });
	db.query.mockImplementation(async (sql) => (/INSCRICAO/.test(sql) ? [{ f: 1, inscricao: '123456' }] : []));
});

describe('GET /cobranca/cabecalho', () => {
	test('sem a permissão 113.01: não lê nada', async () => {
		cobranca.exigir.mockImplementation(async (req, res) => { res.status(403).json({ message: 'sem permissão' }); return false; });
		const res = resposta();
		await impressos.cabecalho({ query: { filial: '1' } }, res);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(dados.empresas).not.toHaveBeenCalled();
	});

	test('sem empresa: 422', async () => {
		const res = resposta();
		await impressos.cabecalho({ query: {} }, res);
		expect(res.status).toHaveBeenCalledWith(422);
	});

	test('empresa não liberada para o usuário: 403', async () => {
		filiais.liberada.mockResolvedValue(false);
		const res = resposta();
		await impressos.cabecalho({ query: { filial: '1' } }, res);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(res.json.mock.calls[0][0].message).toMatch(/Liberação de filial/);
	});

	test('devolve os dados da empresa com o complemento no endereço', async () => {
		const res = resposta();
		await impressos.cabecalho({ query: { filial: '1' } }, res);
		expect(res.json).toHaveBeenCalledWith({ data: expect.objectContaining({ razao_social: 'EMPRESA DO CADASTRO', inscricao: '123456', endereco: 'Rua do Cadastro, 5 - Sala 1', estado: 'PR' }) });
	});
});

describe('POST /cobranca/duplicata com cabeçalho', () => {
	const cabecalho = { razao_social: 'OUTRO EMITENTE', cnpj: '22.222.222/0001-22', inscricao: 'ISENTO', endereco: 'Av. Nova, 100', bairro: 'Zona 1', cidade: 'Londrina', estado: 'pr', cep: '86000-000', telefone: '4300000000' };

	test('o emitente de todas as duplicatas sai do cabeçalho, sem gravar na empresa', async () => {
		const res = resposta();
		await impressos.duplicata({ body: { codigos: [10, 11], cabecalho } }, res);
		const { data } = res.json.mock.calls[0][0];
		expect(data).toHaveLength(2);
		for (const d of data) {
			expect(d.empresa).toEqual(expect.objectContaining({ codigo: 1, razao_social: 'OUTRO EMITENTE', endereco: 'Av. Nova, 100', complemento: '', estado: 'PR', inscricao: 'ISENTO' }));
		}
		const sqls = db.query.mock.calls.map(([sql]) => sql);
		expect(sqls.some((s) => /UPDATE .*empresas/i.test(s))).toBe(false);
		// Só a marca de duplicata impressa do título que ainda não estava marcado, com auditoria
		expect(sqls.filter((s) => /UPDATE .*ct_receb SET IMPRES_DUPLIC/.test(s))).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});

	test('cabeçalho sem razão social é ignorado (como o desktop)', async () => {
		const res = resposta();
		await impressos.duplicata({ body: { codigos: [10, 11], cabecalho: { ...cabecalho, razao_social: '  ' } } }, res);
		expect(res.json.mock.calls[0][0].data[0].empresa.razao_social).toBe('EMPRESA DO CADASTRO');
	});

	test('campos inválidos: 422 com a lista, sem marcar nada', async () => {
		const res = resposta();
		await impressos.duplicata({ body: { codigos: [10, 11], cabecalho: { ...cabecalho, estado: 'XX', razao_social: 'A'.repeat(101) } } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0].erros).toEqual(['Razão social: no máximo 100 caracteres.', 'UF inválida.']);
		expect(cobranca.titulosDaSelecao).not.toHaveBeenCalled();
		expect(db.query).not.toHaveBeenCalled();
	});

	test('sem cabeçalho continua com os dados da empresa do título', async () => {
		const res = resposta();
		await impressos.duplicata({ body: { codigos: [10, 11] } }, res);
		expect(res.json.mock.calls[0][0].data[0].empresa).toEqual(expect.objectContaining({ razao_social: 'EMPRESA DO CADASTRO', endereco: 'Rua do Cadastro, 5', complemento: 'Sala 1' }));
	});
});
