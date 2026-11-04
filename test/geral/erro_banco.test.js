const { ConnectionAcquireTimeoutError } = require('sequelize');
const erroBanco = require('../../utils/erro_banco');

describe('erro_banco: pool de conexões esgotado', () => {
    function timeoutDoPool() {
        const original = new Error('Operation timeout');
        original.name = 'TimeoutError';
        return new ConnectionAcquireTimeoutError(original);
    }

    test('reconhece o "Operation timeout" do pool e responde 503', () => {
        const erro = timeoutDoPool();
        expect(erroBanco.bancoOcupado(erro)).toBe(true);
        expect(erroBanco.statusDoErro(erro)).toBe(503);
    });

    test('outros erros mantêm o próprio status ou 500', () => {
        const semEmpresa = Object.assign(new Error('Empresa não identificada.'), { status: 401 });
        expect(erroBanco.bancoOcupado(semEmpresa)).toBe(false);
        expect(erroBanco.statusDoErro(semEmpresa)).toBe(401);
        expect(erroBanco.statusDoErro(new Error('qualquer'))).toBe(500);
        expect(erroBanco.bancoOcupado(undefined)).toBe(false);
    });
});
