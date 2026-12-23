var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var modelo = require("../../controllers/geral/documento_modelo");

/*
 * Parâmetros > Modelos de documentos (SAX Web): editor de modelos de orçamento, pedido e contrato de venda e o motor
 * que monta o documento (docs/modelos_documentos/README.md). Permissão 1034 por função; imprimir (render) usa a
 * permissão de imprimir do registro (017.09 / 019.08).
 */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Modelos de documentos das empresas liberadas ao usuário (e os de todas as empresas). Exige 1034.01.<br><b>Exemplo</b>: <code>GET /documento_modelo?tipo=contrato_venda&situacao=A&limit=20</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras na descrição ou o código.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'orcamento_venda, pedido_venda, contrato_venda (vários separados por vírgula).' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (0 = modelos de todas as empresas).' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A (ativos) ou I (inativos).' } */
    /* #swagger.parameters['padrao'] = { in: 'query', type: 'string', description: 'S ou N.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON) com os campos de GET /documento_modelo/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: '[{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer' } */
    modelo.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado.` */
    modelo.filtros(req, res);
});

router.get('/tipos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Tipos de documento e as funções da 1034 liberadas ao usuário.` */
    modelo.tipos(req, res);
});

router.get('/catalogo/:tipo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Variáveis do tipo por grupo (chave, rótulo, formato, descrição e exemplo fictício), listas que se repetem, blocos prontos, página padrão e o CSS base do documento.` */
    modelo.catalogo(req, res);
});

router.get('/disponiveis', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Modelos ativos e liberados ao usuário para o registro (?registro=; na ordem de produção, também tipo=ordem_producao) ou para ?tipo=&filial=, o padrão primeiro. Usado na escolha do modelo ao imprimir (sem a 1034). Com previsão de viagem gravada no registro, <code>previsao_viagem</code> { modalidade CIF|FOB|OUTRO } (a tela oferece imprimir com o frete junto ou separado).` */
    modelo.disponiveis(req, res);
});

router.post('/render', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Documento pronto do registro (HTML completo para o Dompdf), com o modelo escolhido ou o padrão do tipo e da empresa. Permissão de imprimir do registro (017.09 orçamento/contrato em aberto, 019.08 pedido/contrato finalizado) e a visibilidade do GET /pedidos_venda/:id. 404 sem modelo liberado. <code>frete</code>=CIF|FOB (registro com previsão de viagem): CIF sai com o frete rateado no valor unitário dos produtos, FOB com o produto sem o frete e o frete no total; o total geral é o mesmo; sem ele, como gravado. <b>Ordem de produção</b>: informe <code>tipo</code>=ordem_producao com o código da ordem; exige 424.04 (e 424.10 se ela já foi impressa), vale a visibilidade do PPCP e cada impressão fica no histórico da ordem.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { registro: 1234, modelo: 2 } } */
    modelo.render(req, res);
});

router.post('/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Prévia do modelo em edição com um registro real (registro) ou com dados fictícios; com <code>frete</code>=CIF|FOB, o registro com previsão de viagem sai com o frete junto ou separado (como no render). Exige 1034.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { tipo: 'pedido_venda', conteudo: '<p>{{cliente.nome}}</p>', cabecalho: '', rodape: '', pagina: {}, filial: 1, registro: null } } */
    modelo.previa(req, res);
});

router.get('/desktop', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Modelos HTML do SAX desktop (config_impressao) do tipo, com a indicação de já importados. Exige 1034.06.` */
    modelo.desktop(req, res);
});

router.get('/desktop/:codigo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Modelo do desktop convertido para o editor (marcadores »XX[000] viram variáveis; os sem tradução voltam em pendentes). Não grava. Exige 1034.06.` */
    modelo.desktopConverter(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Um modelo, com o conteúdo, a página, os usuários liberados e os marcadores do desktop a revisar. Exige 1034.01.` */
    modelo.read(req, res);
});

router.get('/:id/versoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Versões guardadas do modelo (cada gravação guarda a anterior; as últimas 50). Exige 1034.01.` */
    modelo.versoes(req, res);
});

router.get('/:id/versoes/:versao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Conteúdo de uma versão guardada. Exige 1034.01.` */
    modelo.versao(req, res);
});

router.post('/:id/versoes/:versao/restaurar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Volta o modelo para a versão (a atual também fica guardada). Exige 1034.03.` */
    modelo.restaurar(req, res);
});

router.post('/:id/padrao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Marca o modelo como padrão do tipo e da empresa (tira dos outros). Exige 1034.07.` */
    modelo.padrao(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um modelo. 422 com a lista de problemas (descrição repetida, variável fora do catálogo, variável de lista fora da linha repetida...). Exige 1034.02 (importado do desktop: e 1034.06).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Contrato padrão', tipo: 'contrato_venda', filial: 0, ativo: 'S', todos: 'N', usuarios: [7], conteudo: '<p>{{cliente.nome}}</p>', cabecalho: '', rodape: '', pagina: { orientacao: 'retrato' } } } */
    modelo.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o modelo (guarda a versão anterior). Exige 1034.03.` */
    modelo.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Modelos de documentos'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários modelos (vírgula), tudo ou nada: o padrão ativo responde 409 e nada é excluído. Exige 1034.04.` */
    modelo.delete(req, res);
});

module.exports = router;
