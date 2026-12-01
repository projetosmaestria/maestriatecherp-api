const { AsyncLocalStorage, AsyncResource } = require('async_hooks');

/*
 * Dados da requisição em andamento:
 *   - empresa: gravada pelo middleware identificar_empresa (qual banco a requisição usa, ver databases/fachada.js);
 *   - userId, supervisor, restrito: gravados pelo middleware verificarjwt. Permitem que
 *     helper.verificarPermissao() saiba se quem pede é supervisor ou usuário de acesso restrito
 *     (login "Acesso restrito" da tela de login) sem cada chamada repassar o req.
 *
 *   contexto.executar({ userId, supervisor, restrito }, next) // acrescenta aos dados já gravados
 *   contexto.atual() // { empresa, userId, supervisor, restrito } ou undefined fora de uma requisição
 *   contexto.vincularRequisicao(req) // eventos do stream do req (uploads) rodam com os dados atuais
 */
const armazenamento = new AsyncLocalStorage();

module.exports = {
    executar: (dados, funcao) => armazenamento.run({ ...(armazenamento.getStore() || {}), ...dados }, funcao),
    atual: () => armazenamento.getStore(),

    // formidable/multer chamam o callback a partir dos eventos 'data'/'end' do req, que nasceram fora do
    // contexto: sem isto a consulta feita no callback não saberia de qual empresa é a requisição
    vincularRequisicao: (req) => {
        if (!req._emitOriginal) req._emitOriginal = req.emit;
        req.emit = AsyncResource.bind(req._emitOriginal, 'SaxRequisicao', req);
    },
};
