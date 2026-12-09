var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var gerador = require('../../controllers/vendas/comissao_gerador');
var pedidos = require('../../controllers/vendas/comissao_gerador_pedido');

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerador de comissões']
	   #swagger.description = 'Abertura da tela: empresas liberadas ao usuário, parâmetros do cálculo (por faturamento ou parcela, liberação, faixa de valores), avisos e limites. Exige 344.01.' */
	gerador.opcoes(req, res);
});

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerador de comissões']
	   #swagger.description = `Faturamentos que geram comissão (transação com COMISSAO = S; devolução referenciada pela transação da nota de origem),
	   com a comissão gravada hoje em comis_pgto, os vendedores da nota e os totais dos filtrados.<br><br>
	   <b>Filtros:</b> data_inicial e data_final (data de saída/entrada, obrigatórias, no máximo um ano; 422), vendedor (código codificado),
	   filial, texto (número do faturamento, código ou nome do cliente), comissao (com | sem | paga | sem_paga), ordem (JSON [{campo, ordem}]),
	   offset, limit e somente_total=1. Só as empresas liberadas ao usuário. Exige 344.01 (403).` */
	gerador.index(req, res);
});

router.post('/simular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerador de comissões']
	   #swagger.description = `Calcula as comissões sem gravar e devolve, por faturamento e vendedor, o atual × o novo (linhas, base e comissão), a
	   situação (gerada, paga, cancelada, sem_comissao, data_invalida, nao_encontrada, bloqueada) com o motivo e o resumo.<br><br>
	   <b>Corpo:</b> notas (códigos da listagem) ou comissoes (códigos do Gerenciador de comissões: as notas delas) ou filtros (os da listagem:
	   todas as notas filtradas), e vendedor (opcional: só as comissões dele). No máximo 3.000 faturamentos por vez (422); nenhum visível: 404. Exige 344.01.` */
	gerador.simular(req, res);
});

router.post('/gerar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerador de comissões']
	   #swagger.description = `Mesmo corpo do /simular, gravando: cada faturamento numa transação própria (itens em comis_ger, comissões em comis_pgto,
	   créditos do cliente), sem tocar nas comissões já pagas. Até 1.000 faturamentos responde com o resultado; acima disso responde 202 e gera em
	   segundo plano, avisando pelo sino. Registrado no log de auditoria. Exige 344.01 (403).` */
	gerador.gerar(req, res);
});

router.get('/pedidos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerador de comissões']
	   #swagger.description = `Modo Pedidos (comissão sobre o pedido, COMIS_ORC = S): pedidos aprovados, faturados ou baixados (AP, AI, FP, FI, BM)
	   com a comissão dos itens gravada (comis_gerorca), a comissão a pagar das notas do pedido e as notas ligadas.<br><br>
	   <b>Filtros:</b> data_inicial e data_final (data de baixa, obrigatórias, no máximo um ano; 422), vendedor (código codificado, em vend_orca),
	   filial, texto (número do pedido, código ou nome do cliente), comissao (com | sem | paga | sem_paga), ordem (JSON [{campo, ordem}]),
	   offset, limit e somente_total=1. Devolve também quantas devoluções do período entram na geração (COMISSAO_PEDIDO_FATURAMENTO = S).
	   Só as empresas liberadas ao usuário. Exige 344.01 (403).` */
	pedidos.index(req, res);
});

router.post('/pedidos/simular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerador de comissões']
	   #swagger.description = `Calcula sem gravar a comissão dos itens de cada pedido e a passagem para as notas dele e devolve, por pedido e vendedor,
	   a comissão a pagar atual × nova (somada nas notas do pedido), a comissão dos itens do pedido, as notas, a situação (simulada, paga,
	   sem_vendedor, nao_encontrada, bloqueada) com o motivo e os avisos; as devoluções (ou notas sem pedido) vêm em "notas", como no modo Faturamentos.<br><br>
	   <b>Corpo:</b> pedidos (códigos da listagem) ou comissoes (códigos do Gerenciador: os pedidos das notas delas) ou filtros (os da listagem:
	   todos os pedidos filtrados e, com COMISSAO_PEDIDO_FATURAMENTO = S, as devoluções do período), e vendedor (opcional). No máximo 3.000 pedidos
	   por vez (422); nenhum visível: 404. Exige 344.01.` */
	pedidos.simular(req, res);
});

router.post('/pedidos/gerar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerador de comissões']
	   #swagger.description = `Mesmo corpo do /pedidos/simular, gravando: cada pedido numa transação própria (comis_gerorca, vend_orca e, nas notas do
	   pedido, comis_ger, comis_pgto e vend_nf), sem tocar em pedido com comissão já paga. Até 1.000 responde com o resultado; acima disso responde
	   202 e gera em segundo plano, avisando pelo sino. Registrado no log de auditoria. Exige 344.01 (403).` */
	pedidos.gerar(req, res);
});

module.exports = router;
