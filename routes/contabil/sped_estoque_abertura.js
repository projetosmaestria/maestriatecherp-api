var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var estoque = require("../../controllers/contabil/sped_estoque_abertura");

/* Estoque de abertura da CBS (registro F150 do SPED PIS/COFINS). As rotas fixas vêm antes das de /:id. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Itens do estoque de abertura da CBS de uma pessoa jurídica (raiz do CNPJ), com a sugestão ou a conferência, no padrão das listagens. Responde <code>{ total, totais: { estoque, base, credito }, data }</code>. É preciso ter todas as empresas do CNPJ liberadas. Permissão 383.01.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true, description: 'Qualquer empresa da pessoa jurídica.' } */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Só os itens desta empresa.' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Descrição ou código do produto, ou o começo do NCM.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'CONFERIR, SUGERIDO ou CONFERIDO.' } */
    /* #swagger.parameters['descricao_estoque'] = { in: 'query', type: 'string', description: 'Descrição do estoque (campo 13 do F150), ou FORA para os que não vão no arquivo.' } */
    /* #swagger.parameters['com_direito'] = { in: 'query', type: 'string', description: 'S ou N.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON) com os campos de /contabil_sped_estoque_abertura/filtros.' } */
    /* #swagger.parameters['memoria'] = { in: 'query', type: 'integer', description: '1 = com o nome do fornecedor em cada nota de compra (memória de cálculo).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a contagem.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{ campo, ordem }].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 50, até 1000; -1 = todos (exportação).' } */
    estoque.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Catálogo do filtro avançado dos itens do estoque de abertura. Permissão 383.01.` */
    estoque.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Listas da tela (pessoas jurídicas, regimes com as descrições aceitas, motivos, meses do arquivo). Com a empresa, também o estoque gravado (regime, situação, inventários, avisos e totais por descrição, com o crédito), as empresas sem o inventário encerrado de 31/12/2026 (sem_inventario) e o regime sugerido. Permissão 383.01.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Qualquer empresa da pessoa jurídica.' } */
    estoque.opcoes(req, res);
});

router.post('/calcular', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Calcula a sugestão a partir do inventário encerrado de 31/12/2026 de cada empresa do CNPJ e das compras. Mantém os itens já conferidos se a quantidade, o custo e o regime não mudaram. 422 sem o inventário ou no Simples; 409 com o estoque fechado. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, regime: 'CUMULATIVO' } } */
    estoque.calcular(req, res);
});

router.put('/conferir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Confere itens, todos ou nenhum: os de <code>codigos</code> ou, com <code>filtros</code> (os mesmos da listagem), todos os filtrados. Em <code>mudanca</code> só vai o que muda; vazia, aceita a sugestão. Valores e custos são de um item por vez. 422 com o motivo por produto; 409 com o estoque fechado. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, codigos: [10, 11], mudanca: { com_direito: 'S', descricao_estoque: 'CUMULATIVO_NACIONAL', motivo: 'OUTRO', observacao: 'Nota conferida', valor_sem_direito: 0, custo_insumos: 12.5, valor_pis: 21, valor_cofins: 96.5, aliquota_pis: 2.1, aliquota_cofins: 9.65 } } } */
    estoque.conferir(req, res);
});

router.post('/devolucoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Soma ao valor sem direito o que foi devolvido ao fornecedor de 01/01/2027 até a data, nas compras que cobrem o estoque. Pode ser repetido: refaz a conta inteira. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ate: '2027-03-31' } } */
    estoque.devolucoes(req, res);
});

router.put('/fechar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Fecha o estoque de abertura com o mês do arquivo (01 a 06/2027). 409 se ainda há itens para conferir. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, competencia: '2027-03' } } */
    estoque.fechar(req, res);
});

router.put('/reabrir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Reabre o estoque fechado. 409 depois que o arquivo foi transmitido. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1 } } */
    estoque.reabrir(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Um item com a memória de cálculo: quantidade, custo, valores e as notas de compra que cobrem o estoque. Permissão 383.01.` */
    estoque.show(req, res);
});

module.exports = router;
