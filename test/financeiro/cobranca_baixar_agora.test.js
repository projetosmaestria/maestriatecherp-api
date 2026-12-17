/**
 * Baixa na hora do boleto do SAX Web antes de excluir o título (chamado 52462): registro.baixarAgora. O banco de dados
 * e o banco (Cresol) são simulados.
 * Rodar: npx jest test/financeiro/cobranca_baixar_agora.test.js
 */
let mockFila = [];
const mockGravacoes = [];
let mockPegou = 1;
const mockBoleto = { ID: 34, CONVENIO_ID: 4, CONTA_RECEBER_ID: 10, SITUACAO: 'REGISTRADO', NOSSO_NUMERO: 508, NOSSO_NUMERO_TEXTO: '0900000000508-0', ID_BANCO: '44500001', VENCIMENTO: '2027-01-10' };
jest.mock('../../services/financeiro/baixa/banco', () => ({
	FIN: () => 'x_financeiro', PUB: () => 'x_publico', PRI: () => 'x_principal',
	consultar: jest.fn(async (sql) => {
		if (/FROM x_financeiro\.cobranca_titulo/.test(sql)) return [mockBoleto];
		if (/FROM x_financeiro\.cobranca_convenio/.test(sql)) return [{ tipo: 10 }];
		if (/FROM x_financeiro\.cobranca_fila/.test(sql)) return mockFila;
		return [];
	}),
	executar: jest.fn(async (sql, p) => { mockGravacoes.push({ sql, p }); return /SITUACAO = 'PROCESSANDO'/.test(sql) ? mockPegou : 1; }),
	inserir: jest.fn(async (sql, p) => { mockGravacoes.push({ sql, p }); return 77; }),
}));
jest.mock('../../services/financeiro/cobranca_bancaria/convenio', () => ({ ler: jest.fn(), cliente: jest.fn() }));
jest.mock('../../services/financeiro/cobranca_bancaria/aviso', () => ({ avisar: jest.fn() }));

const convenios = require('../../services/financeiro/cobranca_bancaria/convenio');
const { avisar } = require('../../services/financeiro/cobranca_bancaria/aviso');
const registro = require('../../services/financeiro/cobranca_bancaria/registro');

let api;
const gravou = (re) => mockGravacoes.filter((g) => re.test(g.sql));
const fila = () => gravou(/UPDATE x_financeiro\.cobranca_fila/).pop();

beforeEach(() => {
	jest.clearAllMocks();
	mockGravacoes.length = 0; mockFila = []; mockPegou = 1;
	api = { baixar: jest.fn(async () => {}), consultar: jest.fn(async () => ({ situacao: 'EM_ABERTO' })) };
	convenios.ler.mockResolvedValue({ id: 4, tipo: 10, canal: 'API', ativo: true });
	convenios.cliente.mockResolvedValue({ api, perfil: { nome: 'Cresol', capacidades: {} } });
});

test('banco confirma: boleto BAIXADO, BAIXADO_API = S e comando FEITO', async () => {
	expect(await registro.baixarAgora(10, 7)).toEqual({ baixado: true });
	expect(api.baixar).toHaveBeenCalledWith(508, expect.objectContaining({ idBanco: '44500001' }));
	expect(gravou(/SITUACAO = 'BAIXADO'/)).toHaveLength(1);
	expect(gravou(/BAIXADO_API = 'S'/)).toHaveLength(1);
	expect(fila().sql).toMatch(/'FEITO'/);
});

test('banco fora do ar: erro para quem chama, boleto continua registrado e nada fica para nova tentativa', async () => {
	api.baixar.mockRejectedValue(Object.assign(new Error('Banco indisponível (ETIMEDOUT).'), { transitorio: true }));
	api.consultar.mockRejectedValue(new Error('sem resposta'));
	await expect(registro.baixarAgora(10, 7)).rejects.toThrow(/indisponível/);
	expect(fila().p.s).toBe('ERRO');
	expect(gravou(/BAIXADO_API = 'S'|SITUACAO = 'BAIXADO'/)).toHaveLength(0);
	expect(avisar).not.toHaveBeenCalled();
});

test('boleto pago no banco: recusa e não marca como baixado', async () => {
	api.baixar.mockRejectedValue(new Error('Título liquidado não pode ser baixado'));
	api.consultar.mockResolvedValue({ situacao: 'LIQUIDADO' });
	await expect(registro.baixarAgora(10, 7)).rejects.toThrow(/liquidado/);
	expect(gravou(/BAIXADO_API = 'S'/)).toHaveLength(0);
});

test('já baixado no banco (a resposta anterior se perdeu): vale como feito', async () => {
	api.baixar.mockRejectedValue(new Error('Título baixado não pode ser baixado'));
	api.consultar.mockResolvedValue({ situacao: 'BAIXADO_MANUALMENTE' });
	expect(await registro.baixarAgora(10, 7)).toEqual({ baixado: true });
	expect(gravou(/BAIXADO_API = 'S'/)).toHaveLength(1);
	expect(fila().sql).toMatch(/'FEITO'/);
});

test('pedido que já esperava na fila é aproveitado e volta a esperar na falha', async () => {
	mockFila = [{ ID: 5 }];
	api.baixar.mockRejectedValue(new Error('Serviço indisponível'));
	await expect(registro.baixarAgora(10, 7)).rejects.toThrow();
	expect(gravou(/INSERT INTO x_financeiro\.cobranca_fila/)).toHaveLength(0);
	expect(fila().p).toMatchObject({ s: 'PENDENTE', id: 5 });
});

test('baixa já em andamento pela fila: não chama o banco de novo', async () => {
	mockFila = [{ ID: 5 }]; mockPegou = 0;
	await expect(registro.baixarAgora(10, 7)).rejects.toThrow(/já está sendo enviada/);
	expect(api.baixar).not.toHaveBeenCalled();
});

test('arquivo de remessa: não faz nada; cobrança desligada: erro', async () => {
	convenios.ler.mockResolvedValue({ id: 4, tipo: 10, canal: 'CNAB240', ativo: true });
	expect(await registro.baixarAgora(10, 7)).toEqual({ remessa: true });
	convenios.ler.mockResolvedValue({ id: 4, tipo: 10, canal: 'API', ativo: false });
	await expect(registro.baixarAgora(10, 7)).rejects.toThrow(/desligada/);
	expect(api.baixar).not.toHaveBeenCalled();
	expect(mockGravacoes).toHaveLength(0);
});
