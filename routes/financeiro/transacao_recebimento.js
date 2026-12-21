var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var transacao = require('../../controllers/financeiro/transacao_recebimento');

/* Financeiro > Pagamentos > Transação com recebimentos (encontro de contas). Permissões: 102.08 e 115.07 (baixar
   recebimentos e pagamentos) para a tela; 102.09 e 115.08 (estornar) para o estorno. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transação com recebimentos']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Abre a tela: permissão de estorno (102.09 e 115.08), situações, tipos de data, limite de títulos por lado,
	   onde a efetivação entra (caixa aberto do usuário ou conta) e as contas liberadas ao usuário. Exige 102.08 e 115.07 (403).` */
	transacao.opcoes(req, res);
});

router.get('/titulos/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transação com recebimentos']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Títulos em aberto que podem entrar na transação, em ordem de vencimento. :tipo = R (a receber do cliente:
	   não pagos e fora de inadimplência, caução e cartório) ou P (a pagar do fornecedor: não pagos, desconto diferente do valor e fora
	   de inadimplência); sem os agrupados e os que já estão em outra transação. Com transacao, os já ligados a ela vêm com selecionado = S.
	   Só as empresas liberadas; no pagar, só fornecedores da lista do colaborador (403). Até 300 (mais = true acima disso).` */
	/* #swagger.parameters['pessoa'] = { in: 'query', type: 'integer', required: true, description: 'Cliente (R) ou fornecedor (P)' } */
	/* #swagger.parameters['transacao'] = { in: 'query', type: 'integer', description: 'Transação em alteração' } */
	transacao.titulos(req, res);
});

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transação com recebimentos']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Transações com cliente, fornecedor, totais a receber e a pagar (valor devido dos títulos ligados), diferença
	   (a receber − a pagar), situação (PENDENTE | EFETUADA), destino da baixa (CAIXA | CONTA) e título gerado pela diferença. Sem as
	   transações com título de empresa não liberada ao usuário.` */
	/* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'TODAS (padrão) | PENDENTES | EFETUADAS' } */
	/* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'CADASTRO (padrão) | BAIXA' } */
	/* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
	/* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
	/* #swagger.parameters['cliente'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['fornecedor'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código ou parte da descrição' } */
	/* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'id | descricao | data_cadastro | data_baixa | cliente | fornecedor | total_receber | total_pagar | situacao' } */
	/* #swagger.parameters['direcao'] = { in: 'query', type: 'string', description: 'asc | desc (padrão)' } */
	/* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 50, até 500' } */
	transacao.listar(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transação com recebimentos']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Transação com os títulos a receber e a pagar (empresa, documento, valor devido, vencimento, pagamento e nome). 404 fora das empresas liberadas.` */
	transacao.detalhe(req, res);
});

router.get('/:id/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transação com recebimentos']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Prévia da efetivação, sem gravar: valor compensado (o menor dos dois totais) e, em cada lado, os títulos
	   baixados (em ordem crescente de valor), o parcial (com o restante, que vira um título em aberto) e os que ficam de fora; e onde a
	   baixa entra (caixa aberto do usuário ou conta a escolher). 409 se já foi efetuada.` */
	transacao.previa(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transação com recebimentos']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Inclui uma transação. <b>Corpo:</b> descricao (até 200), data_baixa, cliente, fornecedor, receber [códigos]
	   e pagar [códigos] (pelo menos um de cada lado, até 300; cada título em aberto, do cliente/fornecedor informado e fora de outra
	   transação). 422 com a lista dos problemas. Registrado no log de auditoria.` */
	transacao.incluir(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transação com recebimentos']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Altera uma transação pendente (mesmo corpo da inclusão; os vínculos com os títulos são regravados). 409 se já foi efetuada.` */
	transacao.alterar(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transação com recebimentos']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Exclui uma transação pendente (409 se efetuada: estorne antes). Registrado no log de auditoria.` */
	transacao.excluir(req, res);
});

router.post('/:id/efetuar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transação com recebimentos']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Efetua a transação na data da baixa: em cada lado, os títulos em ordem crescente de valor são baixados até o
	   valor compensado; o que passa vira baixa parcial (o restante fica num título novo em aberto, com vencimento_restante ou o do
	   original) e os que sobram saem da transação. Lança no caixa aberto do usuário (dinheiro) ou, sem caixa, na conta informada
	   (liberada ao usuário), com um COD_BAIXA só. <b>Corpo:</b> conta (sem caixa aberto), vencimento_restante. 409 se já foi efetuada ou um
	   título mudou; 422 sem conta. Registrado no log de auditoria e no log do desktop.` */
	transacao.efetuar(req, res);
});

router.post('/:id/estornar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transação com recebimentos']
	   #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }]
	   #swagger.description = `Estorna a efetivação: desfaz a baixa de cada título (as conferências do estorno comum: lançamento conciliado,
	   caixa encerrado), devolve ao título original o restante da baixa parcial e limpa o COD_BAIXA. 409 se o título gerado pela diferença
	   já foi baixado (estorne-o antes) ou se a transação foi efetuada no desktop com título de diferença à parte. Exige também 102.09 e 115.08.` */
	transacao.estornar(req, res);
});

module.exports = router;
