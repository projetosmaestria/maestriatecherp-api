const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const viagem = require('../../controllers/financeiro/solicitacao_viagem');

/*
 * Financeiro > Pagamentos > Solicitação de viagem (permissão 201). As rotas fixas vêm antes de /:id.
 */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Solicitação de viagem']
	   #swagger.description = 'O que a tela precisa: hoje, situações, limites, empresas liberadas, despesas de viagem ativas (com o valor padrão), o usuário logado e o que ele pode fazer (201.01 a 201.04).' */
	viagem.opcoes(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Solicitação de viagem']
	   #swagger.description = 'Catálogo do filtro avançado (campos, operadores e filtros prontos).' */
	viagem.filtros(req, res);
});

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Solicitação de viagem']
	   #swagger.description = `Solicitações de viagem (financeiro.cad_solicitacao_viagem) com empresa, solicitante e veículo.<br><br>
	   <b>Quem vê:</b> as próprias (solicitante ou quem cadastrou); todas com 201.01 ou 201.02; sempre só nas empresas liberadas.<br>
	   <b>Filtros:</b> texto (solicitante, destino; número também no código e na empresa), status (AGUARDANDO, APROVADA, REJEITADA; vários separados por vírgula),
	   empresa, solicitante, visao=minhas, saida_de/saida_ate, adiantamento (S|N), veiculo (S|N), avancado, colunas, ordem, offset, limit (limit=-1 exporta), somente_total=1.<br><br>
	   Resumo: quantidade, aguardando, aprovada, rejeitada e valor.` */
	viagem.index(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Solicitação de viagem']
	   #swagger.description = 'Solicitação com as despesas, o tipo de pagamento, a conta e o pagamento gerado na aprovação. 404 se não existe ou não é visível para o usuário.' */
	viagem.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Solicitação de viagem']
	   #swagger.description = `Cadastra { empresa, colaborador, destino, data_saida, hora_saida, data_retorno, hora_retorno, solicita_adiantamento (S|N),
	   solicita_veiculo (S|N), veiculo, plano, centro, observacao, itens: [{ despesa, quantidade, valor_unitario }] }. Nasce "Aguardando"; o valor é a soma das despesas.<br>
	   Outro solicitante exige 201.02; veículo, 201.03 (sem ela o veículo é ignorado); sem 201.01 o valor unitário é o do cadastro da despesa.
	   422 com a lista dos problemas. Exige 201.04.` */
	viagem.create(req, res);
});

router.post('/:id/aprovar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Solicitação de viagem']
	   #swagger.description = `Aprova uma solicitação "Aguardando". Com adiantamento: { tipo_pagamento, conta, plano, centro } (plano e centro vêm da solicitação quando omitidos);
	   gera o título a pagar ao fornecedor do solicitante (o ligado ao colaborador, o de mesmo CPF ou um novo com os dados dele), já pago e conciliado na conta.
	   409 se não está aguardando. Exige 201.01.` */
	viagem.aprovar(req, res);
});

router.post('/:id/rejeitar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Solicitação de viagem']
	   #swagger.description = 'Rejeita uma solicitação &quot;Aguardando&quot; { motivo } (obrigatório). Exige 201.01.' */
	viagem.rejeitar(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Solicitação de viagem']
	   #swagger.description = 'Volta uma solicitação rejeitada para &quot;Aguardando&quot; e apaga o motivo. Exige 201.01.' */
	viagem.estornar(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Solicitação de viagem']
	   #swagger.description = 'Altera uma solicitação &quot;Aguardando&quot; (mesmo corpo do cadastro); 409 nas demais. Exige 201.04.' */
	viagem.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Solicitação de viagem']
	   #swagger.description = 'Exclui solicitações aguardando ou rejeitadas (códigos separados por vírgula, tudo ou nada); aprovadas não. Exige 201.04.' */
	viagem.delete(req, res);
});

module.exports = router;
