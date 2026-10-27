const { AsyncLocalStorage } = require('async_hooks');

/*
 * Dados do usuário da requisição em andamento, gravados pelo middleware verificarjwt.
 * Permite que helper.verificarPermissao() saiba se quem pede é supervisor ou usuário de
 * acesso restrito (login "Acesso restrito" da tela de login) sem cada chamada repassar o req.
 *
 *   contexto.executar({ userId, supervisor, restrito }, next)
 *   contexto.atual() // { userId, supervisor, restrito } ou undefined fora de uma requisição
 */
const armazenamento = new AsyncLocalStorage();

module.exports = {
    executar: (dados, funcao) => armazenamento.run(dados, funcao),
    atual: () => armazenamento.getStore(),
};
