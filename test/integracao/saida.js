// Reporter dos testes de integração: guarda o resultado para o globalTeardown (encerrar.js) terminar o processo com o
// código certo. Com a API carregada em processo (Sequelize 5 + Bluebird com asyncHooks), o jest às vezes não termina
// depois do "Force exiting" e fica consumindo CPU; o encerrar.js sai explicitamente depois de apagar os bancos.
class Saida {
	onRunComplete(_contextos, resultado) {
		global.__INTEGRACAO_RESULTADO__ = resultado;
	}
}
module.exports = Saida;
