var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var impostos = require('../../controllers/fiscal/impostos');

/*
 * Fiscal > cálculo de impostos (controllers/fiscal/impostos.js, services/fiscal/tributacao). Contrato completo em
 * docs/fiscal/07_endpoint.md. O formato antigo do pedido continua em POST /pedido/imposto (mesmo serviço).
 */

router.post('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Fiscal']
	// #swagger.summary = 'Calcula os impostos de uma operação (só calcula, não grava)'
	// #swagger.description = 'Produtos (ICMS, ST, IPI, II, PIS/COFINS, FCP, DIFAL, desoneração, monofásico), serviços (ISS, PIS/COFINS/CSLL, retenções), IBS/CBS, devolução com a nota de origem, importação e permuta, como a NF-e do SAX desktop. Presença e frete com os códigos da NF-e (indPres 0-5 e 9; modFrete 0-4 e 9). A empresa precisa estar liberada ao usuário (Colaboradores > Liberação de filial), senão 404. tributos = N (caixa &quot;Tributos&quot; do pedido desmarcada): ICMS, IPI, PIS/COFINS, ISS e retenções zerados e IBS/CBS pela regra. ibscbs no produto, ou em tributos.ibscbs no serviço: IBS/CBS digitado (cst, classificacao, ibs_estadual, ibs_municipal, cbs e regular), no lugar da regra; listas em GET /fiscal/impostos/ibscbs. Erros de entrada: 422 com a lista de todos os problemas. Contrato e exemplos em docs/fiscal/07_endpoint.md.'
	/* #swagger.parameters['body'] = {
		in: 'body',
		required: true,
		schema: {
			empresa_id: 1,
			cliente_id: 1234,
			transacao: 18,
			consumidor_final: 'N',
			presenca: 1,
			frete: 9,
			data_emissao: '2026-11-11',
			tributos: 'S',
			cabecalho: { desconto: 0, frete: 25, seguro: 0, outras: 0 },
			produtos: [{ sequencia: 1, produto: 123, quantidade: 2, valor_unitario: 50, desconto: 0 }],
			servicos: [{ sequencia: 1, servico: 39, quantidade: 1, valor_unitario: 1000 }],
			servico: { municipio_incidencia_iss: 0, responsavel_retencao_iss: 'P', subtrair: { iss: true, inss: false, irrf: false, csll: false }, valores: { inss: 0, irrf: 0 } },
			devolucao: { nota_origem: 0 },
			opcoes: { somar_outras_despesas_base_icms: false }
		}
	} */
	/* #swagger.responses[200] = { description: 'Cálculo: { cabecalho, produtos: { itens, totais }, servicos: { itens, totais }, permuta, total: { produtos, servicos, retencoes, ibscbs, total }, avisos }' } */
	/* #swagger.responses[404] = { description: 'Empresa não encontrada ou não liberada ao usuário' } */
	/* #swagger.responses[422] = { description: '{ message, erros: [lista de todos os problemas] }' } */
	impostos.calcular(req, res);
});

router.get('/ibscbs', verificarjwt, (req, res) => {
	// #swagger.tags = ['Fiscal']
	// #swagger.summary = 'CSTs e classificações tributárias para digitar o IBS/CBS do item'
	// #swagger.description = 'Listas da tela de digitação do IBS/CBS: csts (cst, descricao e regular, se vale na tributação regular) e classificacoes vigentes (codigo, cst, descricao e exige_regular). Só leitura, sem permissão própria.'
	impostos.opcoesIbsCbs(req, res);
});

module.exports = router;
