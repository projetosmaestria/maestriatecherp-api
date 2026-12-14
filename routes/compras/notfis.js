var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var notfis = require("../../controllers/compras/notfis");

router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Opções da geração do NOTFIS (694.01): empresas liberadas, versões do layout (PROCEDA 3.1 e 5.0) e os padrões (data inicial no começo do mês, hoje, versão 3.1 e o próximo sequencial de parametros.NOTFIS_SEQUENCIAL). <code>historico_disponivel</code> falso quando a tabela cad_notfis não existe no banco.` */
	notfis.opcoes(req, res);
});

router.get('/expedicoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Expedições não canceladas com notas da empresa (as 30 mais recentes, ou a do código em <code>texto</code>), com a transportadora, o responsável e a quantidade de notas. Exige 694.01.` */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', required: true, description: 'Empresa (filial liberada)' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código da expedição' } */
	notfis.expedicoes(req, res);
});

router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Histórico dos arquivos NOTFIS gerados (cad_notfis), do mais recente para o mais antigo, só das empresas liberadas: <code>{ total, historico_disponivel, data: [...] }</code>. Exige 694.01.` */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Nome do arquivo ou da transportadora; número também no código, expedição, transportadora e sequencial' } */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['transportadora'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Gerado a partir de (AAAA-MM-DD)' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Gerado até (AAAA-MM-DD)' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 200 (padrão 25)' } */
	notfis.historico(req, res);
});

router.post('/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Notas que entram no arquivo, sem gravar. Corpo <code>{ empresa, expedicao, transportadora, data_inicial, data_final, versao (31 ou 50), sequencia, id }</code>: com expedição, as notas dela (transportadora e data vêm da expedição); sem expedição, as notas da transportadora com data de saída no período. Só notas de saída, não canceladas, da empresa. Devolve o nome do arquivo, as notas com destinatário, peso cubado e avisos, o resumo e os arquivos do histórico com o mesmo sequencial. 422 com os problemas do formulário. Exige 694.01.` */
	notfis.previa(req, res);
});

router.post('/gerar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Gera o arquivo NOTFIS (mesmo corpo da prévia; com <code>id</code>, gera de novo um arquivo do histórico e atualiza o registro) numa transação: grava cad_notfis com o arquivo e, no arquivo novo, o sequencial em parametros.NOTFIS_SEQUENCIAL. Devolve <code>{ id, nome, conteudo (base64, latin1 com CRLF), resumo, ... }</code>. 422 sem notas ou com problemas no formulário. Exige 694.01.` */
	notfis.gerar(req, res);
});

router.get('/:id/arquivo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `O arquivo guardado no histórico, igual ao gerado: <code>{ id, nome, conteudo (base64) }</code>. 404 quando o registro não guardou o arquivo (gerado pelo desktop). Exige 694.01.` */
	notfis.baixar(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exclui o arquivo do histórico (cad_notfis), como o desktop. Exige 694.01; 403 para empresa não liberada.` */
	notfis.excluir(req, res);
});

module.exports = router;
