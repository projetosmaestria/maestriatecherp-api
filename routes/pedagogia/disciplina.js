const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const cadastros = require('../../controllers/pedagogia/cadastros');

/*
 * Consulta de disciplinas da Pedagogia (controllers/pedagogia/cadastros/disciplinas.js): só leitura, para a busca de
 * disciplinas do cadastro de cursos. O cadastro de disciplinas continua no SAX desktop.
 */
const router = express.Router();
const c = () => cadastros.controlador('disciplinas');

/* GET listagem */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Disciplinas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as disciplinas (banco da Pedagogia) com sigla, valor da hora-aula, situação, quantidade e duração total das aulas (<code>carga_minutos</code>) e quantidade de cursos que a usam. Resposta { total, data }. Base sem o banco da Pedagogia responde 503 com o aviso.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Descrição ou sigla (ou o código).' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ativas, N inativas, vazio todas.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Início da página.' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.' } */
    c().index(req, res);
});

/* GET registro */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Pedagogia - Disciplinas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Disciplina pelo código. 404 se não existe.` */
    c().read(req, res);
});

module.exports = router;
