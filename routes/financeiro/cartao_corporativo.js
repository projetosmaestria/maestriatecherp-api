var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var cartoes = require('../../controllers/financeiro/cartao_corporativo');
var compras = require('../../controllers/financeiro/cartao_compra');
var faturas = require('../../controllers/financeiro/cartao_fatura');

/*
 * Financeiro > Cartões corporativos (cartão de crédito da empresa, a pagar): Cartões, Compras e Faturas.
 * Permissão 1035 (01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios, 06 Lançar compras, 07 Fechar e reabrir
 * faturas, 08 Pagar faturas, 09 Conferir fatura, 10 Ver compras de todos os portadores). As rotas de compras e faturas
 * vêm antes de /:id.
 */

// ---------- Compras ----------

router.get('/compras', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = `Compras no cartão corporativo. <b>Filtros:</b> texto (descrição, documento, loja, portador, cartão; número também no código e no valor),
	   cartao, portador (colaborador), data_inicial, data_final, origem (M tela, N nota/título, A arquivo), situacao (aberta, fechada, paga), comprovante (S/N),
	   avancado (JSON do filtro avançado; 422 se inválido), colunas, ordem, offset, limit, somente_total=1.<br>Sem a permissão 1035.10 só as compras em que o usuário
	   é o portador. Empresa: só as liberadas ao usuário. Antes de listar, traz os títulos novos com o tipo de pagamento ligado aos cartões. Exige 1035.01 (403).` */
	compras.index(req, res);
});
router.get('/compras/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Catálogo do filtro avançado das compras (campos, operadores, opções e filtros prontos).' */
	compras.filtros(req, res);
});
router.post('/compras/simular', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Sem gravar: parcelas da compra com a fatura (competência e vencimento) de cada uma e o limite do cartão e do portador, com os avisos. Corpo: cartao, portador, data, valor, parcelas, compra (na alteração). Exige 1035.01.' */
	compras.simular(req, res);
});
router.get('/compras/:id/comprovantes/:anexo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Arquivo do comprovante da compra (PDF ou imagem). Exige 1035.01 e que a compra seja visível ao usuário (404).' */
	compras.comprovante(req, res);
});
router.delete('/compras/:id/comprovantes/:anexo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Remove o comprovante. Exige 1035.06 (403). Registrado no log de auditoria da compra.' */
	compras.removerComprovante(req, res);
});
router.post('/compras/:id/comprovantes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Anexa o comprovante (prestação de contas). Corpo: nome, conteudo (base64). PDF ou imagem até 5 MB (422). Exige 1035.06 (403).' */
	compras.anexar(req, res);
});
router.get('/compras/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Prévia da compra (parcelas com a fatura de cada uma e comprovantes). Exige 1035.01.' */
	compras.resumo(req, res);
});
router.get('/compras/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Compra com as parcelas (item, título do contas a pagar, fatura, situação), os comprovantes e o cartão. Exige 1035.01; fora da empresa liberada ou de outro portador sem 1035.10: 404.' */
	compras.read(req, res);
});
router.post('/compras', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = `Lança a compra: cada parcela vira um título do contas a pagar (fornecedor = loja ou emissor, plano/centro/projeto da compra, vencimento da
	   fatura da parcela, tipo de pagamento do cartão) na fatura certa pelo dia de fechamento. <b>Corpo:</b> cartao, portador, data, fornecedor, descricao, documento, valor,
	   parcelas (1 a 24), plano, centro, projeto, observacao. Acima do limite: aviso na resposta ou 409, conforme o cartão. Dados inválidos: 422 com a lista.
	   Exige 1035.06 (403). Registrado no log de auditoria.` */
	compras.create(req, res);
});
router.put('/compras/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Altera a compra. Valor, data, parcelas e cartão refazem as parcelas só com todas em faturas abertas (409). Compra vinda de nota: só portador, descrição e classificação. Exige 1035.06 (403).' */
	compras.update(req, res);
});
router.delete('/compras/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Exclui compras (códigos separados por vírgula), tudo ou nada: parcela em fatura fechada/paga ou compra vinda de nota responde 409 e nenhuma sai. Os títulos das parcelas saem junto. Exige 1035.04 (403).' */
	compras.delete(req, res);
});

// ---------- Faturas ----------

router.get('/faturas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = `Faturas dos cartões. <b>Filtros:</b> texto (cartão, final, competência MM/AAAA, código), cartao, situacao (aberta, fechada, parcial, paga),
	   vencimento_inicial, vencimento_final, avancado, colunas, ordem, offset, limit, somente_total=1. Empresa: só as liberadas. Exige 1035.01 (403).` */
	faturas.index(req, res);
});
router.get('/faturas/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Catálogo do filtro avançado das faturas.' */
	faturas.filtros(req, res);
});
router.get('/faturas/:id/conferencia', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Conferência da fatura pelo último arquivo importado: conferidas (linha × item), só no arquivo, só no sistema, ignoradas e o resumo. Exige 1035.01.' */
	faturas.conferencia(req, res);
});
router.post('/faturas/:id/conferencia/lancar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Lança na fatura aberta o que veio só no arquivo. Corpo: lancamentos [{ linha, tipo (compra, encargo, tarifa, estorno), encargo (juros, iof, multa), plano, centro, fornecedor, portador, descricao }]. Exige 1035.09 e 1035.07 (403).' */
	faturas.lancarDoArquivo(req, res);
});
router.post('/faturas/:id/conferencia/ignorar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Marca linhas do arquivo como ignoradas (ou volta, com ignorar=false). Corpo: linhas [ids], ignorar. Exige 1035.09 (403).' */
	faturas.ignorar(req, res);
});
router.post('/faturas/:id/conferencia', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Importa o arquivo da fatura do banco (OFX — inclusive CCSTMTRS — ou CSV com data, descrição e valor). Corpo: nome, conteudo (base64), inverter (o banco manda compras negativas). Pagamento da fatura anterior é ignorado sozinho. Exige 1035.09 (403); arquivo ilegível: 422.' */
	faturas.importar(req, res);
});
router.post('/faturas/:id/fechar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = `Fecha a fatura: traz os títulos novos com o tipo de pagamento do cartão, confere comprovantes (cartão com comprovante obrigatório) e títulos
	   (em aberto, fora de agrupamento) e gera o título único da fatura pelo agrupamento de contas a pagar (fornecedor = emissor, vencimento da fatura, rateio por plano).
	   O título entra na alçada pelo gatilho. Pendências: 409 com a lista. Exige 1035.07 (403). Registrado no log de auditoria.` */
	faturas.fechar(req, res);
});
router.post('/faturas/:id/reabrir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Reabre a fatura fechada sem pagamento: desfaz o agrupamento (os itens voltam a ficar em aberto). Com pagamento: 409. Exige 1035.07 (403).' */
	faturas.reabrir(req, res);
});
router.post('/faturas/:id/itens', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Lança na fatura aberta: encargo (juros do rotativo, IOF, multa) ou tarifa/anuidade — título a pagar do emissor com o plano do cartão — ou estorno/crédito (negativo, sem título). Corpo: tipo, encargo, valor, data, descricao, plano, centro, compra. Exige 1035.07 (403).' */
	faturas.lancarItem(req, res);
});
router.delete('/faturas/:id/itens/:item', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Exclui encargo, tarifa ou estorno lançado na fatura aberta (com o título dele). Exige 1035.07 (403).' */
	faturas.excluirItem(req, res);
});
router.post('/faturas/:id/pagar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = `Paga a fatura fechada pelo serviço único de baixa (lançamento de débito na conta + vínculo da baixa). <b>Corpo:</b> conta (padrão: a do cartão),
	   data, valor, historico. Valor menor que o total: pagamento parcial — o título fica com o valor pago e o restante vira um título novo, que entra na fatura
	   seguinte aberta como "saldo anterior" (vencimento dela). Antes do vencimento: antecipado. Título na alçada sem autorização: 409. Exige 1035.08 (403).` */
	faturas.pagar(req, res);
});
router.post('/faturas/:id/estornar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Estorna o pagamento da fatura (lançamento da conta sai; conciliado: 409). No parcial, o saldo levado volta para o título (a fatura seguinte precisa estar aberta: 409). Exige 1035.08 (403).' */
	faturas.estornar(req, res);
});
router.get('/faturas/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Prévia da fatura. Exige 1035.01.' */
	faturas.resumo(req, res);
});
router.get('/faturas/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Fatura com os itens (sem 1035.10, só os do próprio portador), os totais por tipo, o título e o pagamento, a anterior/seguinte e o que pode ser feito. Exige 1035.01.' */
	faturas.read(req, res);
});

// ---------- Cartões ----------

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = `Cartões corporativos com limite, usado, disponível, fatura aberta e portadores. <b>Filtros:</b> texto (descrição, final, bandeira, emissor),
	   filial, ativo (S/N), avancado, colunas, ordem, offset, limit, somente_total=1. Empresa: só as liberadas ao usuário. Exige 1035.01 (403).` */
	cartoes.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Catálogo do filtro avançado dos cartões.' */
	cartoes.filtros(req, res);
});
router.post('/capturar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Traz agora os títulos novos do contas a pagar com o tipo de pagamento ligado aos cartões (nota de entrada pela web ou pelo desktop) como compras, na fatura certa. Corpo: cartao (opcional). Exige 1035.06.' */
	cartoes.capturar(req, res);
});
router.get('/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Prévia do cartão: limite, faturas recentes e as últimas compras. Exige 1035.01.' */
	cartoes.resumo(req, res);
});
router.get('/:id/limite', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Limite do cartão (usado = itens das faturas abertas não pagos + faturas fechadas não pagas) e do portador (?portador=). Exige 1035.01.' */
	cartoes.limite(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Cartão com os portadores e o limite. Exige 1035.01; empresa não liberada: 404.' */
	cartoes.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = `Novo cartão. <b>Corpo:</b> filial, descricao, emissor (fornecedor), final, bandeira, limite, dia_fechamento, dia_vencimento, conta,
	   tipo_pagamento (único entre os cartões), plano_compras, centro_custo, plano_juros, plano_iof, plano_multa, plano_tarifa, comprovante_obrigatorio (S/N),
	   limite_acao (A avisa / B bloqueia), data_inicio, ativo, observacao, portadores [{ colaborador, titular, final, limite, ativo }]. 422 com a lista.
	   Exige 1035.02 (403). Registrado no log de auditoria.` */
	cartoes.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Altera o cartão e os portadores (portador com compras não sai: 409). Exige 1035.03 (403).' */
	cartoes.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões corporativos']
	   #swagger.description = 'Exclui cartões (códigos separados por vírgula), tudo ou nada: com compras ou faturas, 409 e nenhum sai (inative). Exige 1035.04 (403).' */
	cartoes.delete(req, res);
});

module.exports = router;
