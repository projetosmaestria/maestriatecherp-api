/* Texto do link enviado pelo WhatsApp: com carta de cobrança configurada, vai o texto dela (SAX desktop). */
jest.mock('../../services/financeiro/link_pagamento/gateway', () => ({ parametros: jest.fn() }));
jest.mock('../../services/financeiro/cobranca/carta', () => ({ FORMATOS_WHATSAPP: ['W'], modelo: jest.fn(), cartaDoTitulo: jest.fn(), parametrosDoModelo: jest.fn(async () => ['a']) }));
jest.mock('../../controllers/financeiro/cobranca', () => ({ titulosPorCodigo: jest.fn(async () => [{ codigo: 1 }]) }));
const gateway = require('../../services/financeiro/link_pagamento/gateway');
const carta = require('../../services/financeiro/cobranca/carta');
const { mensagemDoLink } = require('../../services/financeiro/link_pagamento/exclusao');
const LINK = { origem: 'RECEBER', ct_receb_id: 1, empresa_id: 1, url: 'https://pag.teste/a' };
const MODELO = { id: 3, ativo: true, formato: 'W', texto: 'x' };
beforeEach(() => { gateway.parametros.mockResolvedValue({ carta: 3 }); carta.modelo.mockResolvedValue(MODELO); });

test('carta com o link vai como está; sem o link, ele entra no fim', async () => {
	carta.cartaDoTitulo.mockResolvedValue('Olá\r\nPague: https://pag.teste/a');
	expect(await mensagemDoLink(LINK)).toMatchObject({ texto: 'Olá\nPague: https://pag.teste/a', cartaId: 3 });
	carta.cartaDoTitulo.mockResolvedValue('Olá');
	expect((await mensagemDoLink(LINK)).texto).toBe('Olá\n\nhttps://pag.teste/a');
});
test('modelo aprovado manda o identificador e as variáveis', async () => {
	carta.modelo.mockResolvedValue({ ...MODELO, modelo_aprovado: true, template_id: 't1', template_nome: 'Cobrança' });
	expect(await mensagemDoLink(LINK)).toMatchObject({ texto: 'Cobrança', modelo: { id: 't1', parametros: ['a'] } });
});
test('sem carta, carta inativa, orçamento e PIX: só o endereço', async () => {
	gateway.parametros.mockResolvedValue({ carta: 0 });
	expect(await mensagemDoLink(LINK)).toEqual({ texto: LINK.url, cartaId: null });
	gateway.parametros.mockResolvedValue({ carta: 3 });
	carta.modelo.mockResolvedValue({ ...MODELO, ativo: false });
	expect((await mensagemDoLink(LINK)).cartaId).toBeNull();
	expect((await mensagemDoLink({ ...LINK, origem: 'ORCAMENTO' })).cartaId).toBeNull();
	expect((await mensagemDoLink({ ...LINK, pix: { id: 1 } })).cartaId).toBeNull();
});
