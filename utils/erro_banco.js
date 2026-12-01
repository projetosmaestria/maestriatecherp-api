/*
 * Erros de acesso ao banco que não são culpa da requisição.
 *
 * Cada banco da empresa tem um pool de DB_POOL_MAX conexões (databases/conexoes_empresa.js). Quando todas
 * ficam ocupadas por mais de 60 s (servidor MySQL lento ou muitas consultas pesadas ao mesmo tempo), o
 * Sequelize desiste com ConnectionAcquireTimeoutError ("Operation timeout"). A resposta é 503 com um aviso
 * para tentar de novo, em vez de 500 genérico ou de uma requisição que fica sem resposta.
 */

const MENSAGEM_OCUPADO = 'O banco de dados está ocupado no momento. Aguarde alguns segundos e tente novamente.';

function bancoOcupado(erro) {
    if (!erro) return false;
    if (erro.name === 'SequelizeConnectionAcquireTimeoutError') return true;
    const origem = erro.original || erro.parent;
    return !!origem && origem.name === 'TimeoutError' && /operation timeout/i.test(origem.message || '');
}

/** Status HTTP de um erro inesperado: 503 com o banco ocupado, o status do próprio erro (ex.: 401 sem empresa) ou 500. */
function statusDoErro(erro) {
    if (bancoOcupado(erro)) return 503;
    return erro && Number.isInteger(erro.status) ? erro.status : 500;
}

module.exports = { MENSAGEM_OCUPADO, bancoOcupado, statusDoErro };
