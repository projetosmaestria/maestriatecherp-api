const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const ferias = require('../../controllers/financeiro/ferias');

/*
 * Financeiro > Pagamentos > Férias > Controle de férias (permissão 204). As rotas fixas vêm antes de /:id.
 */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Controle de férias']
	   #swagger.description = 'O que a tela precisa: hoje, departamentos, parâmetros do aviso de vencimento (ATIVAR_ALERTA_FERIAS, PRAZO_DIAS_AVISO_FERIAS), as regras (30 dias, 12 e 23 meses) e o que o usuário pode fazer (204.02 a 204.05 e 1011.01). Exige 204.01.' */
	ferias.opcoes(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Controle de férias']
	   #swagger.description = 'Catálogo do filtro avançado (campos, operadores e filtros prontos). A remuneração só aparece com a 1011.01.' */
	ferias.filtros(req, res);
});

router.get('/colaboradores', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Controle de férias']
	   #swagger.description = `Busca de colaborador do cadastro de férias: texto (nome, apelido, função ou código), codigo, ativo=todos (padrão: só ativos e não desligados), offset, limit (até 50).<br>
	   Cada colaborador vem com função, departamento, contratação, o último período aquisitivo lançado (com os dias já usados) e a sugestão do período a lançar. Exige 204.02 ou 204.03.` */
	ferias.colaboradores(req, res);
});

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Controle de férias']
	   #swagger.description = `Lançamentos de férias (financeiro.folha_ferias) com o colaborador e o departamento.<br><br>
	   <b>Filtros:</b> texto (nome, apelido, função, departamento; número também no código do colaborador e do lançamento), situacao (A|P|T),
	   vencimento (vencidos|a_vencer: data limite nos próximos PRAZO_DIAS_AVISO_FERIAS dias, 30 se zerado), aquisicao_de/aquisicao_ate (fim do período aquisitivo),
	   departamento, colaborador, colaboradores=todos (padrão: só ativos e não desligados, como o desktop), avancado, colunas, ordem, offset, limit, somente_total=1.<br><br>
	   Resumo: quantidade, aberto, parcial, total, vencidos, a_vencer e prazo. Exige 204.01 (403); limit=-1 (exportação) exige 204.05.` */
	ferias.index(req, res);
});

router.get('/:id/aviso', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Controle de férias']
	   #swagger.description = 'Dados do aviso de férias: lançamento, CTPS, CPF, RG, retorno (dia seguinte ao fim do gozo), data para avisar (30 dias antes do início) e salário (só com a 1011.01). 422 sem gozo marcado. Exige 204.05.' */
	ferias.aviso(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Controle de férias']
	   #swagger.description = 'Lançamento de férias com os demais períodos do colaborador e os dias já usados no mesmo período aquisitivo. Exige 204.01.' */
	ferias.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Controle de férias']
	   #swagger.description = `Lança férias { colaborador, aquisicao_inicial, aquisicao_final (vazio = início + 12 meses - 1 dia), ferias_inicial, ferias_final,
	   abono_inicial, abono_final, proximo_periodo (S = criar o próximo período aquisitivo quando este fica completo) }. A data limite (início + 23 meses),
	   os dias e a situação são calculados. 422 com a lista dos problemas; 409 quando cruza com outro lançamento do colaborador. Exige 204.02.` */
	ferias.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Controle de férias']
	   #swagger.description = 'Altera o lançamento (mesmo corpo da inclusão). Exige 204.03.' */
	ferias.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Controle de férias']
	   #swagger.description = 'Exclui os lançamentos (códigos separados por vírgula, tudo ou nada) e recalcula a situação dos períodos aquisitivos afetados. Exige 204.04.' */
	ferias.delete(req, res);
});

module.exports = router;
