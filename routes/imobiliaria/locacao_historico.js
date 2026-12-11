var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var historico = require("../../controllers/imobiliaria/locacao_historico");

/* GET histórico de locações */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista o histórico dos contratos de locação (registros automáticos do sistema e observações manuais) das locações das empresas liberadas ao usuário. O texto manual gravado em RTF pelo SAX desktop volta como texto simples. Exige a permissão 459.01.<br><br>
        <b>Exemplo</b>: <code>GET /locacao_historico?tipo=M&inicio=2026-01-01&fim=2026-12-31</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número da locação ou do registro, locatário, usuário, imóvel da locação ou texto do histórico.', example: 'desativação' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'A (automático) ou M (manual). Vazio = os dois.', example: 'M' } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Registrado a partir de (AAAA-MM-DD).', example: '2026-01-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Registrado até (AAAA-MM-DD).', example: '2026-12-31' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da locação.', example: 1 } */
    /* #swagger.parameters['locacao'] = { in: 'query', type: 'integer', description: 'Número da locação.' } */
    /* #swagger.parameters['usuario'] = { in: 'query', type: 'integer', description: 'Código do usuário que registrou.' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer', description: 'Código do cliente locatário.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes registros (números separados por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /locacao_historico/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'vigencia_final' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    historico.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado do histórico de locações. Exige 459.01.` */
    historico.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário (filtro da listagem). Exige 459.01.` */
    historico.opcoes(req, res);
});

router.get('/locacao/:numero/registros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Histórico completo de uma locação, em ordem de data, com a locação (locatário, empresa, situação, imóveis): o relatório "Histórico da locação". Contrato excluído devolve só os registros. Exige 459.01.` */
    historico.daLocacao(req, res);
});

router.get('/locacao/:numero', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Locação para o formulário: locatário, empresa, situação, vigência e imóveis. Locação de empresa não liberada responde 404. Exige 459.01.` */
    historico.locacao(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do registro para a prévia da listagem: a locação (vigência, situação, imóveis) e quantos registros ela tem. Exige 459.01.` */
    historico.resumo(req, res);
});

/* GET registro */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o registro do histórico. Registro de locação de empresa não liberada ao usuário responde 404. Exige 459.01.` */
    historico.read(req, res);
});

/* POST observação manual */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Registra uma observação manual no histórico da locação (usuário, data e hora da gravação). Locação inexistente ou de empresa não liberada, ou texto vazio ou com mais de 5.000 caracteres, responde 422. Exige 459.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { locacao: 120, mensagem: 'Locatário pediu a segunda via do contrato.' } } */
    historico.create(req, res);
});

/* PUT observação manual */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a observação manual (locação e texto; usuário e data do registro ficam). Registro automático não é alterado (422). Exige 459.01.` */
    historico.update(req, res);
});

/* DELETE observação(ões) manual(is) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários registros manuais (números separados por vírgula), tudo ou nada: se algum for automático, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige 459.01.` */
    historico.delete(req, res);
});

module.exports = router;
