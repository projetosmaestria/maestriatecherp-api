const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_ppcp');
const cadastros = require('../../controllers/ppcp/cadastros');

/*
 * Rotas dos cadastros auxiliares do PPCP (controllers/ppcp/cadastros): uma instância por cadastro, registrada em
 * endpoints.js com o prefixo do recurso, ex.: app.use('/maquina', require('./routes/ppcp/cadastro_auxiliar')('maquinas')).
 * As consultas (GET) não exigem permissão: os modais de busca de outras telas (roteiros, recursos) usam a listagem.
 * Gravações conferem a permissão do item (.02 Inserir/Novo, .03 Alterar, .04 Excluir) e respondem 403 com o caminho.
 */
module.exports = function rotasCadastro(chave) {
    const router = express.Router();
    const { item } = cadastros.DEFINICOES[chave];
    const c = () => cadastros.controlador(chave);

    /* GET catálogo do filtro avançado */
    router.get('/filtros', verificarjwt, (req, res) => c().filtros(req, res));
    /* GET listas usadas pelo formulário e pelos filtros (ex.: calendários) */
    router.get('/opcoes', verificarjwt, (req, res) => c().opcoes(req, res));
    /* GET listagem: texto, filtros rápidos, avancado, somente_total=1, colunas, ordem, offset, limit (-1 = todos) */
    router.get('/', verificarjwt, (req, res) => c().index(req, res));
    /* GET registro */
    router.get('/:id', verificarjwt, (req, res) => c().read(req, res));
    /* POST inclui */
    router.post('/', verificarjwt, exigir(`${item}.02`), (req, res) => c().create(req, res));
    /* PUT altera */
    router.put('/:id', verificarjwt, exigir(`${item}.03`), (req, res) => c().update(req, res));
    /* DELETE exclui um ou vários (códigos separados por vírgula; tudo ou nada) */
    router.delete('/:id', verificarjwt, exigir(`${item}.04`), (req, res) => c().delete(req, res));

    return router;
};
