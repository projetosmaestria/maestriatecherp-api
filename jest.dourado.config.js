/*
 * Teste dourado do cálculo de impostos contra o ambiente demo (bancos demo_*, dados FICTÍCIOS de
 * demo/dados/fiscal_dourado.js): `npm run test:dourado`. Fora do `npm test` e do `npm run test:integracao`
 * (os arquivos terminam em .dourado.js). Ver docs/fiscal/09_teste_dourado.md.
 */
module.exports = {
	testEnvironment: 'node',
	rootDir: __dirname,
	roots: ['<rootDir>/test/integracao'],
	testMatch: ['<rootDir>/test/integracao/**/*.dourado.js'],
	setupFiles: ['<rootDir>/test/integracao/dourado_ambiente.js'],
	maxWorkers: 1,
	testTimeout: 120000,
	clearMocks: true,
	forceExit: true,
	transform: {},
};
