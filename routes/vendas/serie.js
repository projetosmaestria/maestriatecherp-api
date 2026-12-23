var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var serie = require("../../controllers/vendas/serie");

/* GET series (lista simples usada pelo faturamento, recebimentos, transações e vendas) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista simples das séries (código, nome, empresa e último número), para escolher a série em outras telas.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Só as séries da empresa.', example: 1 } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código ou nome.' } */
    serie.index(req, res);
});

/* GET listagem do cadastro (antes de /:id) */
router.get('/cadastro', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listagem de Cadastros > Séries, só das empresas liberadas ao usuário.<br><br>
        <b>Exemplo</b>: <code>GET /serie/cadastro?filial=1&texto=NE&limit=25</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Só as séries da empresa.', example: 1 } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras no código, nome, série, modelo, empresa ou impressão.', example: 'NE' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /serie/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'prim_nf,origem' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;nome&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    serie.cadastro(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da listagem de séries.` */
    serie.filtros(req, res);
});

/* GET opções do formulário */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas do usuário, modelos de documento aceitos pelo banco e listas fixas do cadastro de séries.` */
    serie.opcoes(req, res);
});

/* GET série completa (cadastro) */
router.get('/:id/completo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Série com todos os campos do cadastro, os CFOPs do Convênio 93/2015 e se já foi usada em faturamentos.` */
    serie.completo(req, res);
});

/* GET números livres e faixas inutilizadas da série */
router.get('/:id/numeracao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Números sem faturamento entre o primeiro e o último da série (<code>livres</code>) e faixas já inutilizadas (<code>inutilizadas</code>), no ambiente da empresa. <code>disponivel</code> diz se a série pode ter numeração inutilizada pelo SAX Web (NF-e ou NFC-e própria, com o SysNF ativo na empresa); se não, <code>motivo</code> explica. Até 300 faixas de cada, das mais novas para as mais antigas.` */
    serie.numeracao(req, res);
});

/* POST inutilizar numeração */
router.post('/:id/inutilizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inutiliza uma faixa de números da NF-e ou da NFC-e na SEFAZ, pelo SysNF. <b>Não pode ser desfeito.</b> A faixa precisa estar entre o primeiro e o último número da série, sem faturamento e sem inutilização, com até 10.000 números. Só grava com a SEFAZ homologando (cStat 102). Exige a permissão 037.07.<br><br>
        409: faixa com faturamento ou já inutilizada, ou empresa sem o SysNF; 422: dados inválidos ou recusa da SEFAZ (<code>cStat</code>); 504: sem resposta conclusiva (confira na SEFAZ antes de repetir).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { inicio: 121, fim: 123, justificativa: 'Numeros pulados por falha de comunicacao', confirmado: true } } */
    serie.inutilizar(req, res);
});

/* GET XML da inutilização */
router.get('/inutilizacao/:codigo/xml', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `XML da inutilização (ProcInutNFe: pedido e resposta da SEFAZ), em <code>nome</code> e <code>xml</code>. Exige a permissão 037.07.` */
    /* #swagger.parameters['codigo'] = { in: 'path', type: 'integer', description: 'Código da inutilização (GET /serie/{id}/numeracao).', required: true } */
    serie.xmlInutilizacao(req, res);
});

/* GET serie (formato simples) */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    serie.read(req, res);
});

/* PUT serie */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a série (regras do SAX desktop). O último número só é gravado se mudou (ult_nf diferente de ult_nf_lido) e se ninguém faturou na série desde a leitura; senão responde 409. Exige a permissão 037.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, nome: 'NE', serie: '1', mod_sintegra: '55', modelo: '55', emissao_nfe: 1, gerar: 'S', prim_nf: 0, ult_nf: 120, ult_nf_lido: 118, repetir: 'NAO', num_auto: '0', origem: 'P', cfops_convenio: ['5102'] } } */
    serie.update(req, res);
});

/* POST serie */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma série com a configuração de impressão inicial do desktop. Exige a permissão 037.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, nome: 'NE', serie: '1', mod_sintegra: '55', modelo: '55', emissao_nfe: 1, prim_nf: 0, ult_nf: 0, repetir: 'NAO', num_auto: '0', origem: 'P' } } */
    serie.create(req, res);
});

/* DELETE serie(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias séries (códigos separados por vírgula), tudo ou nada: se alguma estiver em faturamentos, contas, clientes, transações ou tiver faixa inutilizada, responde 409 com a lista em <code>bloqueados</code>. Exige a permissão 037.04.` */
    serie.delete(req, res);
});

module.exports = router;
