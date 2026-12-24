const { ErroLote } = require('../lote');

/* Erros do banco na exportação para o Cordilheira em mensagem para o usuário. */

const conflito = () => new ErroLote('em_uso', 'Outra pessoa exportou ou alterou lançamentos deste período agora há pouco. Nada foi gerado: confira a prévia de novo.');

/** Base sem o script ou outra geração ao mesmo tempo; os demais erros seguem como vieram. */
function traduzir(erro) {
	const codigo = erro && (erro.original || erro.parent || {}).code;
	if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(codigo)) {
		console.error('Cordilheira: estrutura ausente:', erro.message);
		return new ErroLote('invalido', 'Esta base ainda não tem as tabelas da exportação para o Cordilheira. Peça ao suporte para atualizar o banco (script_exportacao_cordilheira.sql).');
	}
	if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(codigo)) return conflito();
	return erro;
}

const comTraducao = (fn) => async (...args) => {
	try {
		return await fn(...args);
	} catch (erro) {
		throw traduzir(erro);
	}
};

module.exports = { conflito, comTraducao };
