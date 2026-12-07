/*
 * Cobrança registrada: aviso no sino do certificado do convênio perto de vencer (30 dias), uma vez por dia por convênio,
 * para qualquer banco; não avisa certificado da MD-e (avisado lá), canal CNAB nem certificado longe de vencer.
 */
jest.mock('../../services/financeiro/cobranca_bancaria/aviso', () => ({ avisar: jest.fn(async () => true) }));
const aviso = require('../../services/financeiro/cobranca_bancaria/aviso');
const { avisarCertificado } = require('../../services/financeiro/cobranca_bancaria');

const conv = (dias, extra = {}) => ({ id: 7, tipo: 15, banco: '077', canal: 'API', certificado_origem: 'P', atualizado_por: 1,
	credenciais: { validade: new Date(Date.now() + dias * 86400000 + 3600000).toISOString() }, ...extra });

beforeEach(() => aviso.avisar.mockClear());

test('vence em 10 dias: avisa uma vez por dia, com o banco e o link do tipo', async () => {
	expect(await avisarCertificado(conv(10))).toBe(true);
	expect(aviso.avisar).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), expect.objectContaining({
		titulo: 'Certificado da cobrança vence em 10 dias (Inter)', link: 'financial/receipt_type/edit/15',
	}));
	expect(await avisarCertificado(conv(10))).toBe(false);
	expect(aviso.avisar).toHaveBeenCalledTimes(1);
});

test('vencido: título próprio', async () => {
	await avisarCertificado(conv(-3, { id: 8, banco: '341' }));
	expect(aviso.avisar.mock.calls[0][1].titulo).toBe('Certificado da cobrança vencido (Itaú)');
});

test('não avisa longe de vencer, certificado da MD-e, canal CNAB nem sem validade', async () => {
	expect(await avisarCertificado(conv(60, { id: 9 }))).toBe(false);
	expect(await avisarCertificado(conv(5, { id: 10, certificado_origem: 'D' }))).toBe(false);
	expect(await avisarCertificado(conv(5, { id: 11, canal: 'CNAB240' }))).toBe(false);
	expect(await avisarCertificado(conv(5, { id: 12, credenciais: {} }))).toBe(false);
	expect(aviso.avisar).not.toHaveBeenCalled();
});
