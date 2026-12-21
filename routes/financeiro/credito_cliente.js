var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var credito = require('../../controllers/financeiro/credito_cliente');

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de clientes']
	   #swagger.description = `Extrato dos lançamentos de crédito e débito dos clientes (Financeiro > Créditos de clientes), com o resumo de saldos
	   (anterior ao período, créditos e débitos do período e saldo final) calculado com os mesmos filtros.<br><br>
	   <b>Filtros:</b> texto (histórico, nome, apelido ou CPF/CNPJ do cliente; número também no código, no cliente e no valor), cliente, tipo (C/D),
	   caracteristica (N/E), origem (manual, baixa, nota), data_inicial, data_final, avancado (JSON do filtro avançado), colunas, ordem, offset, limit,
	   somente_total=1 (só a contagem) e sem_resumo=1.<br><br>Exige a permissão 123.01 (403).` */
	credito.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de clientes']
	   #swagger.description = 'Catálogo do filtro avançado da listagem (campos, operadores, opções e filtros prontos).' */
	credito.filtros(req, res);
});

router.get('/cliente/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de clientes']
	   #swagger.description = 'Saldo de crédito do cliente: o gravado no cadastro, o da soma dos lançamentos, a diferença e o liberado. Com id 0 devolve o cliente padrão da empresa (usado no Novo). Exige 123.01.' */
	credito.cliente(req, res);
});

router.post('/recalcular/:cliente', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de clientes']
	   #swagger.description = 'Recalcula o saldo de crédito do cliente pela soma dos lançamentos (como o Recalcular crédito dos clientes do desktop); o liberado não passa do saldo. Exige a permissão 132.01 (403). Registrado no log de auditoria do cliente.' */
	credito.recalcular(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de clientes']
	   #swagger.description = 'Lançamento de crédito com o cliente (saldo), a nota ou as baixas que o geraram ou usaram e se pode ser excluído. Exige 123.01.' */
	credito.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de clientes']
	   #swagger.description = `Novo lançamento manual com a data de hoje. <b>Corpo:</b> cliente, tipo (C crédito / D débito), valor (> 0),
	   historico (até 255 caracteres), caracteristica (N Normal / E Especial). O saldo do cliente é ajustado junto (no débito, o liberado também diminui).
	   antecipacao_pedido (S/N) e orcamento: crédito de antecipação do pedido de venda (só crédito; pedido do mesmo cliente, aprovado e com saldo a
	   faturar, de empresa liberada, senão 422); a partir do início da nota de débito da empresa do pedido, cria a pendência da nota de débito
	   (resposta com pedido e nota_debito { id, prazo }).
	   Exige a permissão 123.02 (403); dados inválidos respondem 422. Registrado no log de auditoria.` */
	credito.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de clientes']
	   #swagger.description = 'Altera só o histórico e a característica (valor, tipo, cliente e data não mudam, como no desktop). Exige a permissão 123.03 (403). Registrado no log de auditoria.' */
	credito.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Créditos de clientes']
	   #swagger.description = `Exclui lançamentos manuais (vários códigos separados por vírgula), tudo ou nada: lançamento gerado ou usado por uma baixa de
	   recebimento ou por uma nota responde 409 com a lista e nenhum é excluído; crédito de antecipação com a nota de débito emitida também responde 409
	   (a pendência não emitida é cancelada junto). O saldo do cliente volta pelo valor de cada lançamento.
	   Exige a permissão 123.04 (403). Registrado no log de auditoria.` */
	credito.delete(req, res);
});

module.exports = router;
