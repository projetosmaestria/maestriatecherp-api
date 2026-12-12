const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const previsto = require('../../controllers/financeiro/previsto_realizado');

/*
 * Financeiro > Previsto x realizado (permissões 169.02 e 170.01). Só leitura.
 */

const FILTROS = `<b>Filtros:</b> visao (cenario | comparar | centros), cenario (visão por cenário), cenarios (2 a 12 códigos separados por vírgula, do mesmo ano),
	ano + filial (0 = cenários de todas as empresas) + centros (1 a 8 centros de custo; visão por centro), regime (competencia | caixa),
	situacao (todos | pagos | abertos; só na competência), de e ate (meses 1 a 12), tipo_conta (A | P | R), todos_itens=S (contas que não totalizam
	no resultado), zeradas=S (contas sem valor), conta_vertical (visão por cenário: conta de referência da análise vertical).`;

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Previsto x realizado']
	   #swagger.description = 'O que a tela precisa: cenários visíveis ao usuário, centros de custo, empresas liberadas, o parâmetro EXIBIR_CONTASRESULTADOCENARIO e as permissões (169.02 e 170.01). Exige uma das duas (403).' */
	previsto.opcoes(req, res);
});

router.get('/detalhes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Previsto x realizado']
	   #swagger.description = `Títulos (competência) ou lançamentos conciliados (caixa) que formam o realizado de uma conta (e das contas abaixo dela) numa coluna
	   (coluna = chave devolvida pelo relatório) e num mês (mes; sem ele, o período inteiro). Os mesmos filtros do relatório, mais conta, coluna, mes, limit e offset.<br><br>${FILTROS}` */
	previsto.detalhes(req, res);
});

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Previsto x realizado']
	   #swagger.description = `Previsto no cenário × realizado (competência: títulos a receber e a pagar, o mesmo cálculo do DRE Gerencial; caixa: lançamentos conciliados com o rateio),
	   por conta do plano financeiro, mês a mês, com diferença e % atingido. Os filtros do realizado são os do cenário (empresa, centro de custo, projeto e atividade).
	   Exige 169.02 (visões cenario e centros) ou 170.01 (comparar).<br><br>${FILTROS}` */
	previsto.index(req, res);
});

module.exports = router;
