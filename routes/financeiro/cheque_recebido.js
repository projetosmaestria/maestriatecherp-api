const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const cheque = require('../../controllers/financeiro/cheque_recebido');

/*
 * Financeiro > Recebimentos > Cheques recebidos (permissão 103). As rotas fixas vêm antes de /:id.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = `Cheques recebidos (financeiro.cheques) das empresas liberadas ao usuário, com o resumo por situação.<br><br>
	   <b>Filtros:</b> situacoes (C,X,D,P,T,S; padrão C,X), texto (número, conta, emitente, cliente, fornecedor pago, contas; número também no valor,
	   no código e no cliente), historico, alinea, cliente, filial, vencimento_inicial/final, cadastro_inicial/final, baixa_inicial/final,
	   valor_inicial/final, avancado (JSON do filtro avançado), colunas, ordem, offset, limit, somente_total=1, sem_resumo=1.<br><br>Exige a permissão 103.01 (403).` */
	cheque.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Catálogo do filtro avançado (campos, operadores, opções, filtros prontos), situações e alíneas.' */
	cheque.filtros(req, res);
});

router.get('/novo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'O que o cadastro precisa: caixa aberto do usuário (o cheque entra Em caixa), cliente e conta de origem padrão, parâmetro Empresa no cheque e as empresas. Exige 103.01.' */
	cheque.novo(req, res);
});

router.get('/contas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Contas de origem (ativas, liberadas ao usuário, inclusive caixa): texto, limit, offset. Exige 103.01.' */
	cheque.contas(req, res);
});

router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Linhas do relatório com os filtros da listagem (até 5000); detalhado=1 traz os títulos recebidos e pagos com cada cheque. Exige 103.05.' */
	cheque.relatorio(req, res);
});

router.post('/exportar_rgbsys', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = `Exportação no layout RGBsys (desktop: Exportação > Layout RGBsys). Corpo: { codigos: [..] } (os selecionados, sem repetição, até 500) ou
	   { filtros: { ...os parâmetros da listagem } } (até 500), mais conferir=1 para só conferir. Só cheques em carteira, em caixa ou descontados (422 com a lista);
	   cheque fora das empresas liberadas: 404. Com conferir=1 devolve { nome, quantidade, valor, ja_exportados } (exportações anteriores pelo SAX Web, pela auditoria);
	   sem ele devolve o arquivo CHEQUES<ddmmaa>.txt em Windows-1252 com CRLF (cabeçalho = parâmetro da empresa MSG_EXPORTACAO_DUPLICATAS; cheques de várias
	   empresas: o da empresa do login e, em branco, o primeiro não vazio) e grava a auditoria em cada cheque. Exige 103.09.` */
	cheque.exportarRgbsys(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Cheque com o lançamento do depósito, caixa, depósito/desconto, títulos substitutos, o que a situação permite (acoes) e os campos alteráveis. Exige 103.01.' */
	cheque.read(req, res);
});

router.get('/:id/origem_destino', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Títulos recebidos com o cheque (origem), pagamentos feitos com ele, conta do depósito/desconto e títulos substitutos. Exige 103.07.' */
	cheque.origemDestino(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Novo cheque { cliente, banco, agencia, conta, numero, valor, vencimento, emitente, historico, conta_origem, filial }. Com o caixa do usuário aberto entra Em caixa. Recusa repetido (409). Exige 103.02.' */
	cheque.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Altera o cheque (os campos aceitos dependem da situação e da origem: campos_alteraveis). Exige 103.03.' */
	cheque.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Exclui os cheques (códigos separados por vírgula, tudo ou nada): só em carteira ou em caixa, avulsos. Exige 103.04.' */
	cheque.delete(req, res);
});

router.post('/:id/devolver', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Devolução / substituição { data, alinea, estorno: debitar|excluir, plano_estorno, recebimento: { filial, tipo, plano, centro, cliente }, pagamento: { filial, tipo, plano, centro, fornecedor } }. Exige 103.06.' */
	cheque.devolver(req, res);
});

router.post('/:id/desfazer', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Desfaz a substituição: exclui os títulos substitutos ainda não baixados e o cheque volta para a carteira. Exige 103.06.' */
	cheque.desfazer(req, res);
});

router.post('/:id/trocar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Troca o cheque do caixa aberto do usuário por dinheiro do caixa. Exige 103.06.' */
	cheque.trocar(req, res);
});

router.get('/:id/cancelar_desconto', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Valores iniciais do cancelamento do desconto do cheque descontado (desconto efetuado, conta, planos, centro, histórico) e as alíneas. 409 quando o cheque não pode ter o desconto cancelado. Exige 103.08.' */
	cheque.previaCancelamento(req, res);
});

router.post('/:id/cancelar_desconto', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Cancela o desconto do cheque e registra a devolução numa transação { data, conta, plano, juros, plano_juros, fornecedor (quando o desconto não tem), centro, historico, alinea, recebimento: { filial, tipo, plano, centro, cliente } | null, pagamento: { filial, tipo, plano, centro, fornecedor } | null }. O recebimento substituto é obrigatório nas alíneas 12, 13, 14, 20 a 24 e 39. Exige 103.08.' */
	cheque.cancelarDesconto(req, res);
});

router.post('/:id/estornar_cancelamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cheques recebidos']
	   #swagger.description = 'Estorna o cancelamento do desconto { data? }: o cheque volta a Descontado com um crédito novo na conta do desconto, o pagamento dos juros do cancelamento é excluído e a alínea é limpa. 409 com título substituto (desfaça a substituição antes). Exige 103.08.' */
	cheque.estornarCancelamento(req, res);
});

module.exports = router;
