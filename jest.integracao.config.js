/*
 * Testes de integração com banco MySQL de verdade (bancos descartáveis itbaixa_*): `npm run test:integracao`.
 * Ficam fora do `npm test` (os arquivos terminam em .integracao.js, que o testMatch padrão não pega).
 * Ver test/integracao/README.md.
 */
module.exports = {
	testEnvironment: 'node',
	rootDir: __dirname,
	// Só esta pasta é varrida (a raiz da API tem pastas grandes que deixavam o início lento)
	roots: ['<rootDir>/test/integracao'],
	testMatch: ['<rootDir>/test/integracao/**/*.integracao.js'],
	setupFiles: ['<rootDir>/test/integracao/ambiente.js'],
	globalSetup: '<rootDir>/test/integracao/preparar.js',
	globalTeardown: '<rootDir>/test/integracao/encerrar.js',
	reporters: ['default', '<rootDir>/test/integracao/saida.js'],
	maxWorkers: 1,
	// Folga para o MySQL logo depois de criar 1.300 tabelas (a primeira consulta em information_schema pode levar dezenas de segundos)
	testTimeout: 180000,
	clearMocks: true,
	// As conexões do Sequelize ficam no pool da API carregada em processo
	forceExit: true,
	// Código CommonJS puro: sem transformação do Babel (transformar a API inteira levava mais de um minuto sem cache)
	transform: {},
};
