var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var credito = require('../../controllers/financeiro/credito_fornecedor');

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de fornecedores']
	   #swagger.description = `Extrato dos lançamentos de crédito e débito dos fornecedores (Financeiro > Fornecedores > Créditos de fornecedores), com o
	   resumo de saldos (anterior ao período, créditos e débitos do período e saldo final) calculado com os mesmos filtros.<br><br>
	   <b>Filtros:</b> texto (histórico, razão social, nome fantasia ou CNPJ/CPF do fornecedor; número também no código, no fornecedor e no valor),
	   fornecedor, tipo (C/D), origem (manual, baixa, nota), valor_inicial, valor_final, data_inicial, data_final, avancado (JSON do filtro avançado),
	   colunas, ordem, offset, limit, somente_total=1 (só a contagem) e sem_resumo=1.<br><br>Exige a permissão 111.01 (403).` */
	credito.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de fornecedores']
	   #swagger.description = 'Catálogo do filtro avançado da listagem (campos, operadores, opções e filtros prontos).' */
	credito.filtros(req, res);
});

router.get('/fornecedor/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de fornecedores']
	   #swagger.description = 'Saldo de crédito do fornecedor: o gravado no cadastro, o da soma dos lançamentos e a diferença. Exige 111.01.' */
	credito.fornecedor(req, res);
});

router.post('/recalcular/:fornecedor', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de fornecedores']
	   #swagger.description = 'Recalcula o saldo de crédito do fornecedor pela soma dos lançamentos (como o Recalcular créditos dos fornecedores do desktop). Exige a permissão 133.01 (403). Registrado no log de auditoria do fornecedor.' */
	credito.recalcular(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de fornecedores']
	   #swagger.description = 'Lançamento de crédito com o fornecedor (saldo), a moeda (lançamentos do desktop em outra moeda), as baixas de pagamento que o geraram ou usaram e se pode ser excluído. Exige 111.01.' */
	credito.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de fornecedores']
	   #swagger.description = `Novo lançamento manual em reais com a data de hoje. <b>Corpo:</b> fornecedor, tipo (C crédito / D débito), valor (> 0),
	   historico (até 255 caracteres). O saldo do fornecedor é ajustado junto. Exige a permissão 111.02 (403); dados inválidos respondem 422.
	   Registrado no log de auditoria.` */
	credito.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de fornecedores']
	   #swagger.description = 'Altera só o histórico (valor, tipo, fornecedor, data e moeda não mudam, como no desktop). Exige a permissão 111.03 (403). Registrado no log de auditoria.' */
	credito.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de fornecedores']
	   #swagger.description = `Exclui lançamentos (vários códigos separados por vírgula), tudo ou nada: lançamento gerado ou usado por uma baixa de
	   pagamento responde 409 com a lista e nenhum é excluído. O saldo do fornecedor volta pelo valor de cada lançamento.
	   Exige a permissão 111.04 (403). Registrado no log de auditoria.` */
	credito.delete(req, res);
});

module.exports = router;
