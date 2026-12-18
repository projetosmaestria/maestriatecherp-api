/**
 * Troca do tipo de recebimento de um título com boleto registrado no banco (chamado 52384): a parcela era boleto, o
 * cliente pagou por Pix e a troca do tipo na web não baixava o boleto no banco. Agora, como o desktop, a troca pede a
 * baixa ao banco (102.34, com a confirmação da tela) antes de gravar; se o banco não baixar, nada é gravado.
 * Rodar: npx jest test/financeiro/contas_receber_troca_tipo_boleto.test.js
 */
jest.mock('../../services/financeiro/cobranca_bancaria/exclusao', () => ({
	analisar: jest.fn(), baixarNoBanco: jest.fn(), baixarMotorNoBanco: jest.fn(), baixarDoMotor: jest.fn(async () => {}),
}));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));

const exclusao = require('../../services/financeiro/cobranca_bancaria/exclusao');
const helper = require('../../utils/helper.util');
const { baixaBoletoNaTroca } = require('../../controllers/financeiro/contas_receber')._interno;

const TITULO = { codigo: 10, documento: 'PRO.0007215-2' };
const BOLETO = { codigo: 10, documento: 'PRO.0007215-2', bloqueto: '0900000007228-4' };

function resposta() {
	const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
	return res;
}
const req = (query = {}) => ({ query, userId: 7, supervisor: 'N' });

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
});

test('sem boleto registrado (ou já baixado no banco): a troca segue como antes', async () => {
	exclusao.analisar.mockResolvedValue({ registrados: [], motor: [], baixar: [], impedem: [] });
	const res = resposta();
	expect(await baixaBoletoNaTroca(req(), res, TITULO)).toBeNull();
	expect(res.status).not.toHaveBeenCalled();
});

test('com boleto registrado: pede a confirmação antes de baixar no banco', async () => {
	exclusao.analisar.mockResolvedValue({ registrados: [BOLETO], motor: [], baixar: [BOLETO], impedem: [] });
	const res = resposta();
	expect(await baixaBoletoNaTroca(req(), res, TITULO)).toEqual({ respondido: true });
	expect(res.status).toHaveBeenCalledWith(409);
	expect(res.json.mock.calls[0][0]).toMatchObject({ confirmar_boleto: true, boletos: [{ codigo: 10, bloqueto: '0900000007228-4' }] });
	expect(exclusao.baixarNoBanco).not.toHaveBeenCalled();
});

test('confirmado: baixa no banco e libera a gravação', async () => {
	exclusao.analisar.mockResolvedValue({ registrados: [BOLETO], motor: [], baixar: [BOLETO], impedem: [] });
	exclusao.baixarNoBanco.mockResolvedValue({ baixados: [10], falhas: [] });
	const res = resposta();
	expect(await baixaBoletoNaTroca(req({ baixar_boleto: 'S' }), res, TITULO)).toEqual({ remessa: [] });
	expect(exclusao.baixarNoBanco).toHaveBeenCalledWith([BOLETO]);
	expect(res.status).not.toHaveBeenCalled();
});

test('boleto do MaestriaTech: baixa pelo motor, com o motivo da troca na fila', async () => {
	const doMotor = { ...BOLETO, motor: true };
	exclusao.analisar.mockResolvedValue({ registrados: [doMotor], motor: [doMotor], baixar: [], impedem: [] });
	exclusao.baixarNoBanco.mockResolvedValue({ baixados: [], falhas: [] });
	exclusao.baixarMotorNoBanco.mockResolvedValue({ baixados: [], falhas: [], remessa: [doMotor] });
	const r = await baixaBoletoNaTroca(req({ baixar_boleto: 'S' }), resposta(), TITULO);
	expect(r).toEqual({ remessa: [doMotor] });
	expect(exclusao.baixarMotorNoBanco).toHaveBeenCalledWith([doMotor], 7, { acao: 'Troca do tipo de recebimento' });
});

test('banco recusou: nada é gravado e a tela recebe o motivo', async () => {
	exclusao.analisar.mockResolvedValue({ registrados: [BOLETO], motor: [], baixar: [BOLETO], impedem: [] });
	exclusao.baixarNoBanco.mockResolvedValue({ baixados: [], falhas: [{ codigo: 10, documento: BOLETO.documento, motivo: 'o banco não respondeu' }] });
	const res = resposta();
	expect(await baixaBoletoNaTroca(req({ baixar_boleto: 'S' }), res, TITULO)).toEqual({ respondido: true });
	expect(res.status).toHaveBeenCalledWith(409);
	expect(res.json.mock.calls[0][0].message).toMatch(/não foi alterado: o banco não baixou o boleto \(o banco não respondeu\)/);
});

test('boleto que o MaestriaTech não baixa: impede a troca com o caminho', async () => {
	exclusao.analisar.mockResolvedValue({
		registrados: [BOLETO], motor: [], baixar: [],
		impedem: [{ codigo: 10, documento: BOLETO.documento, razao: 'tem boleto registrado no banco e a cobrança do tipo é por arquivo de remessa' }],
	});
	const res = resposta();
	expect(await baixaBoletoNaTroca(req({ baixar_boleto: 'S' }), res, TITULO)).toEqual({ respondido: true });
	expect(res.status).toHaveBeenCalledWith(422);
	expect(res.json.mock.calls[0][0].message).toMatch(/Baixe o boleto pelo SAX desktop ou no banco e depois troque o tipo/);
});

test('sem 102.34: 403 com o caminho da permissão', async () => {
	exclusao.analisar.mockResolvedValue({ registrados: [BOLETO], motor: [], baixar: [BOLETO], impedem: [] });
	helper.verificarPermissao.mockResolvedValue(false);
	const res = resposta();
	expect(await baixaBoletoNaTroca(req({ baixar_boleto: 'S' }), res, TITULO)).toEqual({ respondido: true });
	expect(res.status).toHaveBeenCalledWith(403);
	expect(res.json.mock.calls[0][0].permissao).toBe('102.34');
	expect(exclusao.baixarNoBanco).not.toHaveBeenCalled();
});
