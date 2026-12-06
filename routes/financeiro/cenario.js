const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const cenario = require('../../controllers/financeiro/cenario');

/*
 * Financeiro > Cenários (permissão 168). As rotas fixas vêm antes de /:id.
 */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = `Cenários de previsão (principal.cenarios) das empresas liberadas ao usuário (o cenário de todas as empresas aparece para todos).<br><br>
	   <b>Filtros:</b> texto (descrição, empresa, centro de custo, projeto; número também no código e no ano), ano, filial (0 = todas as empresas), centro,
	   teto (S|N), avancado (JSON do filtro avançado), colunas, ordem, offset, limit, somente_total=1.<br><br>Exige a permissão 168.01 (403).` */
	cenario.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = 'Catálogo do filtro avançado (campos, operadores e filtros prontos). Os campos de projeto só aparecem com o módulo de projetos.' */
	cenario.filtros(req, res);
});

router.get('/novo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = 'O que o cadastro precisa: ano atual, empresas liberadas, empresa do login, centros de custo, parâmetros (EXIGIR_EMPRESA, EXIBIR_CONTASRESULTADOCENARIO, ATIVAR_TETO_GASTOS) e se o módulo de projetos está contratado. Exige 168.01.' */
	cenario.novo(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = 'Resumo para a prévia: dados do cenário, totais por mês (receita, despesa, resultado), contas preenchidas e as cinco maiores receitas e despesas. Exige 168.01.' */
	cenario.resumo(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = 'Cenário com a previsão mensal de cada conta do plano financeiro (sintéticas com a soma das analíticas) e os totais. Exige 168.01.' */
	cenario.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = 'Novo cenário { nome, ano, filial, centro, projeto, atividade, teto_gastos (S|N), duplicar_de }: cria a previsão zerada das contas ativas e de resultado do plano, ou copia a do cenário duplicar_de. 422 com a lista dos problemas. Exige 168.02.' */
	cenario.create(req, res);
});

router.put('/:id/previsao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = 'Lança a previsão { valores: [{ conta, meses: [12 valores] }] } das contas analíticas; as sintéticas são recalculadas. Exige 168.03.' */
	cenario.previsao(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = 'Altera os dados do cenário (mesmo corpo do novo, sem duplicar_de). Exige 168.03.' */
	cenario.update(req, res);
});

router.post('/:id/atualizar_contas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = 'Inclui na previsão as contas ativas e de resultado do plano financeiro que o cenário ainda não tem. Exige 168.03.' */
	cenario.atualizarContas(req, res);
});

router.delete('/:id/conta/:conta', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = 'Tira a conta do cenário e recalcula as sintéticas. Exige 168.03.' */
	cenario.removerConta(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cenários']
	   #swagger.description = 'Exclui os cenários (códigos separados por vírgula, tudo ou nada) com a previsão. Exige 168.04.' */
	cenario.delete(req, res);
});

module.exports = router;
