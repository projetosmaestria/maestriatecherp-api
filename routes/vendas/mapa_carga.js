const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const mapa = require('../../controllers/vendas/mapa_carga');

/* Venda e Faturamento > Vendas > Mapa de carga (mapas de entrega, permissão 356). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = `Mapas de carga (principal.mapa_carga), dos mais novos para os mais antigos, com a quantidade de pedidos, o total e o
	   peso. Filtros: situacoes (A,E), texto (código, responsável, transportadora, placa, observação), avancado, ordem, offset, limit,
	   somente_total=1. Exige 356.01.` */
	mapa.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (situações, empresas, características de peso e volume e os parâmetros do SAX).' */
	mapa.filtros(req, res);
});
router.get('/pedidos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = `Pedidos para o mapa, como o desktop: cadastro_de/ate (AAAA-MM-DD; padrão do 1º dia do mês até hoje), filial, regiao,
	   subregiao, transportadora, vendedor, caracteristica_peso, caracteristica_volume, texto e mapa (traz também os pedidos do mapa). Pedidos de
	   outro mapa ficam fora. Até 2.000 pedidos. Exige 356.02 ou 356.03.` */
	mapa.pedidos(req, res);
});
router.get('/veiculos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = 'Veículos da transportadora (?transportadora=código). Exige 356.02 ou 356.03.' */
	mapa.veiculos(req, res);
});
router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = `Relatório de mapas de carga: filial, de/ate (cadastro do mapa), situacao (A/E), responsavel, transportadora, regiao,
	   subregiao, agrupar=pedido|produto. Exige 356.05.` */
	mapa.relatorio(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = 'Mapa completo: dados, entrega e os pedidos na ordem de entrega. Exige 356.01.' */
	mapa.read(req, res);
});
router.get('/:id/impressao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = 'Dados do Visualizar/imprimir: modelo=detalhado|simples, endereco_cliente=S, endereco_transportadora=S, ordenar_sequencia=S. Exige 356.01.' */
	mapa.impressao(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = `Novo mapa ({ responsavel, vendedor, transportadora, veiculo, caracteristica_peso, caracteristica_volume, observacao,
	   pedidos: [códigos na ordem de entrega] }). Recusa (409) pedido de outro mapa. Exige 356.02.` */
	mapa.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = 'Altera o mapa aguardando entrega (mesmo corpo do POST; os pedidos são substituídos pela lista). Exige 356.03.' */
	mapa.update(req, res);
});
router.post('/:id/entregar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = 'Marca o mapa como entregue; os pedidos dele saem de outros mapas aguardando entrega. Exige 356.06.' */
	mapa.situacao('entregar')(req, res);
});
router.post('/:id/aguardar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = 'Volta o mapa entregue para &quot;Aguardando entrega&quot;. Exige 356.06.' */
	mapa.situacao('aguardar')(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Mapa de carga']
	   #swagger.description = 'Exclui os mapas aguardando entrega (códigos separados por vírgula, tudo ou nada), com os pedidos ligados. Exige 356.04.' */
	mapa.delete(req, res);
});

module.exports = router;
