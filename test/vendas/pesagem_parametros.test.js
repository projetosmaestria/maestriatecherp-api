/* Parâmetros da Pesagem (balança) em Parâmetros do sistema: utils/parametros_catalogo.js, assunto "pesagem". */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
const { _teste } = require('../../controllers/parametro/parametros_sistema');
const { ASSUNTOS } = require('../../utils/parametros_catalogo');

const cat = ASSUNTOS.pesagem.sistema;
const ip = (v) => _teste.validar(cat, { IP_BALACA_RODOVIARIA: v });

describe('parâmetros da pesagem', () => {
	test('IP ou nome do computador, com espaços nas pontas e em branco', () => {
		expect(ip(' 127.0.0.1 ')).toEqual({ valores: { IP_BALACA_RODOVIARIA: '127.0.0.1' }, problemas: [] });
		expect(ip('balanca-01.local').problemas).toEqual([]);
		expect(ip('').valores.IP_BALACA_RODOVIARIA).toBe('');
	});
	test.each(['http://127.0.0.1', '127.0.0.1:82', '10.0.0.1/peso', 'a b'])('recusa %s', (v) => {
		expect(ip(v).problemas[0]).toMatch(/só o IP/);
	});
	test('porta de 0 a 65535', () => {
		expect(_teste.validar(cat, { PORTA_BALACA_RODOVIARIA: '82' }).valores.PORTA_BALACA_RODOVIARIA).toBe(82);
		expect(_teste.validar(cat, { PORTA_BALACA_RODOVIARIA: '70000' }).problemas).toHaveLength(1);
	});
	test('todo parâmetro tem rótulo e explicação', () => {
		for (const d of Object.values(cat)) expect(d.rotulo && d.ajuda.length > 30).toBe(true);
	});
});
