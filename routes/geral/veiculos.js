var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var veiculos = require("../../controllers/geral/veiculos");
var acoes = require("../../controllers/geral/veiculo_acoes");

/* GET veiculos */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Veículos'] */
	/* #swagger.description = `Veículos: <code>texto</code> (placa, frota, cliente, modelo ou código), <code>cliente_id</code>, <code>marca_id</code>, <code>combustivel</code>, <code>data_inicial</code> e <code>data_final</code> (cadastro), <code>ordem</code>, <code>offset</code> e <code>limit</code> (padrão 100; -1 = todos). Devolve { total, data }. O token de integração exige a 006.01.` */
    veiculos.index(req, res);
});

/* Observações do veículo (obs_vei) */
/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	veiculos.filtros(req, res);
});

/* Histórico (obs_vei) e ordens de serviço: "Mais ações" (controllers/geral/veiculo_acoes.js) */
router.get('/:id/observacoes', verificarjwt, (req, res) => acoes.observacoes(req, res));
router.post('/:id/observacoes', verificarjwt, (req, res) => acoes.incluirObservacao(req, res));
router.delete('/:id/observacoes/:obs', verificarjwt, (req, res) => acoes.excluirObservacao(req, res));
router.get('/:id/contratos', verificarjwt, (req, res) => acoes.contratos(req, res));

/* GET veiculos */
/* Prévia e "Mais ações" da listagem */
router.get('/:id/resumo', verificarjwt, (req, res) => veiculos.resumo(req, res));
router.get('/:id/ordens_servico', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Veículos'] */
	/* #swagger.description = `Ordens de serviço de manutenção do veículo, das mais recentes para as mais antigas, com itens, mecânico e fornecedor: <code>situacao</code> (ABERTO, EM EXECUCAO ou FINALIZADO), <code>offset</code> e <code>limit</code> (até 200). Exige 006.01.` */
	acoes.ordensServico(req, res);
});
router.post('/:id/ordens_servico', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Veículos'] */
	/* #swagger.description = `Nova ordem de serviço de manutenção do veículo: { data_ordem (padrão hoje), data_servico, data_execucao, situacao (ABERTO, EM EXECUCAO ou FINALIZADO; padrão ABERTO), contador (quilometragem ou horímetro), mecanico_id, fornecedor_id, observacoes, produtos: [{ produto_id, quantidade }], servicos: [{ servico_id, quantidade, observacao }] }, com ao menos um produto ou serviço. Datas em AAAA-MM-DD. Fora de ABERTO pede data_execucao; FINALIZADO pede o contador. Devolve { id, message }. Exige 006.03; 404 sem o veículo e 422 com a lista dos problemas. A ordem de serviço do cliente (venda) é o POST /pedidos_venda com tipo 3.` */
	acoes.incluirOrdemServico(req, res);
});
router.get('/:id/ordens_servico/:os', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Veículos'] */
	/* #swagger.description = `Uma ordem de serviço do veículo completa. Exige 006.01.` */
	acoes.ordemServico(req, res);
});
router.put('/:id/ordens_servico/:os', verificarjwt, (req, res) => acoes.alterarOrdemServico(req, res));

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Veículos'] */
	/* #swagger.description = `Cadastro completo do veículo pelo código. O token de integração exige a 006.01.` */
    veiculos.read(req, res);
});

/* PUT veiculos */
router.put('/:id', verificarjwt, (req, res) => {
    veiculos.update(req, res);
});

/* POST veiculos */
router.post('/', verificarjwt, (req, res) => {
    veiculos.create(req, res);
});

/* DELETE veiculos */
router.delete('/:id', verificarjwt, async (req, res) => {
    veiculos.delete(req, res);
});

module.exports = router;
