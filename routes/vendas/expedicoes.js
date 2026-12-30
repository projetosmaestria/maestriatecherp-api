const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const expedicoes = require('../../controllers/vendas/expedicoes');

/*
 * Venda e Faturamento > Faturamento > Expedição (permissão 356). As rotas fixas vêm antes de /:id. A rota antiga
 * /expedicao (entregas do responsável, tela general/expedition) é outra e continua como está.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = `Expedições (principal.expedicoes), das mais novas para as mais antigas, com a quantidade de notas, o total e o peso.
	   Filtros: situacoes (A,E), de/ate (cadastro), responsavel, texto (código, responsável, transportadora, placa, cliente, pedido ou número das
	   notas), avancado, ordem, offset, limit, somente_total=1. Exige 356.01.` */
	expedicoes.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (situações, empresas liberadas, transações, séries, regiões, marcas, características e os parâmetros do SAX). Exige 356.01.' */
	expedicoes.filtros(req, res);
});
router.get('/notas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = `Notas para a expedição, como o desktop: emissao_de/ate (AAAA-MM-DD; padrão do 1º dia do mês até hoje, até 1.100 dias),
	   filial, tipo (D/T/V/O), transacao, serie, regiao, subregiao, transportadora, vendedor, marca, codigo_interno, caracteristica_peso,
	   caracteristica_volume, texto e expedicao (traz também as notas da expedição). Só notas não canceladas, de transação de saída com produtos e
	   expedição, das empresas liberadas e fora de outra expedição. Até 2.000 notas. Exige 356.02 ou 356.03.` */
	expedicoes.notas(req, res);
});
router.get('/veiculos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = 'Veículos da transportadora (?transportadora=código). Exige 356.02 ou 356.03.' */
	expedicoes.veiculos(req, res);
});
router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = `Relatório de expedições: filial, de/ate (cadastro da expedição), situacao (A/E), responsavel, transportadora (da
	   expedição), regiao, subregiao, expedicao, agrupar=faturamento|produto. Exige 356.05.` */
	expedicoes.relatorio(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = 'Expedição completa: dados, entrega e as notas na ordem de entrega. Exige 356.01.' */
	expedicoes.read(req, res);
});
router.get('/:id/entrega', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = 'Notas da expedição com a entrega informada no rastreio e as pendentes (passo antes de entregar). Exige 356.06.' */
	expedicoes.entrega(req, res);
});
router.get('/:id/impressao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = 'Dados do romaneio e da planilha de roteirização: a expedição e as notas na ordem de entrega, com endereço, telefone, observações e janela de entrega. Exige 356.01.' */
	expedicoes.impressao(req, res);
});
router.get('/:id/canhotos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = 'Dados dos canhotos das notas não canceladas da expedição, na ordem de entrega: emitente, destinatário, número, série, emissão e valor. Exige 356.05.' */
	expedicoes.canhotos(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = `Nova expedição ({ responsavel, vendedor, transportadora, veiculo, caracteristica_peso, caracteristica_volume,
	   notas: [códigos das notas na ordem de entrega] }). Recusa (409) nota de outra expedição. Exige 356.02.` */
	expedicoes.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = 'Altera a expedição aguardando entrega (mesmo corpo do POST; as notas são substituídas pela lista). Exige 356.03.' */
	expedicoes.update(req, res);
});
router.post('/:id/entregar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = `Marca a expedição como entregue ({ data_entrega, entregar_notas: [códigos das notas pendentes entregues], retirar_pendentes }).
	   Com notas sem entrega e sem retirar_pendentes: 409 com a lista (pendentes). Grava o rastreio, as quantidades expedidas, a situação das notas,
	   as pendências das integrações e a baixa de estoque dos itens que baixam na expedição. Exige 356.06.` */
	expedicoes.entregar(req, res);
});
router.post('/:id/aguardar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = 'Volta a expedição entregue para &quot;Aguardando entrega&quot;, devolvendo as quantidades expedidas e o estoque. Exige 356.06.' */
	expedicoes.aguardar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Expedição']
	   #swagger.description = 'Exclui as expedições aguardando entrega (códigos separados por vírgula, tudo ou nada), com as notas ligadas. Exige 356.04.' */
	expedicoes.delete(req, res);
});

module.exports = router;
