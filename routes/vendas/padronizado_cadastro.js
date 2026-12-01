const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const padronizado = require('../../controllers/vendas/padronizado_cadastro');

/*
 * Venda e Faturamento > Cadastros > Padronizados (permissão 015). As rotas fixas vêm antes de /:id.
 * O /padronizado antigo (lançamento do padronizado na tela de vendas) continua em routes/compra/padronizado.js.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = `Padronizados de produtos (publico.cad_padr). Filtros: texto (descrição, identificação, códigos; número também no código),
	   mostrar_inativos=1, avancado (JSON do filtro avançado), colunas, ordem, offset, limit, somente_total=1. Exige 015.01.` */
	padronizado.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = 'Catálogo do filtro avançado (campos, operadores e filtros prontos) e as origens da mercadoria.' */
	padronizado.filtros(req, res);
});
router.get('/tabelas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = 'Tabelas de preço ativas, a padrão do usuário (tabprecos_vendedor) e se ele pode trocar a tabela (017.36) e vender abaixo do mínimo (017.14).' */
	padronizado.tabelas(req, res);
});
router.get('/produto_item', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = 'Produto para o item do padronizado (?produto=&unidade=&tabela=): unidades, preço na tabela para a unidade e preço mínimo.' */
	padronizado.produtoItem(req, res);
});
router.get('/servico_item', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = 'Serviço para o item do padronizado de serviços (?servico=): descrição, situação e o preço de venda. Exige 015.01.' */
	padronizado.servicoItem(req, res);
});
router.get('/caracteristicas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = 'Características cadastradas (para marcar no padronizado).' */
	padronizado.caracteristicas(req, res);
});
router.get('/foto/:foto', (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = 'Imagem de uma foto do padronizado (sem token, para <img>). Aceita ?largura= (miniatura) e ETag/304.' */
	padronizado.fotoArquivo(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = 'Padronizado com os itens, as características, as integrações por empresa e o uso em vendas. Exige 015.01.' */
	padronizado.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = 'Novo padronizado { cabeçalho, itens: [{ produto, unidade, tabela, quantidade, valor_unitario, valor_desconto | percentual_desconto }], caracteristicas: [{ caracteristica, valor, mult }], confirmar_identificacao }. Exige 015.02.' */
	padronizado.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = 'Altera o padronizado (mesmo corpo do POST). Exige 015.03.' */
	padronizado.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Padronizados']
	   #swagger.description = 'Exclui os padronizados (códigos separados por vírgula, tudo ou nada); recusa os usados em vendas ou publicados num marketplace. Exige 015.04.' */
	padronizado.delete(req, res);
});
router.get('/:id/fotos', verificarjwt, (req, res) => padronizado.fotoListar(req, res));
router.post('/:id/fotos', verificarjwt, (req, res) => padronizado.fotoEnviar(req, res));
router.put('/:id/fotos/ordem', verificarjwt, (req, res) => padronizado.fotoOrdenar(req, res));
router.put('/:id/fotos/:foto', verificarjwt, (req, res) => padronizado.fotoAlterar(req, res));
router.delete('/:id/fotos/:foto', verificarjwt, (req, res) => padronizado.fotoRemover(req, res));

module.exports = router;
