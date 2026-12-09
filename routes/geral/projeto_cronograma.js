var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cronograma = require("../../controllers/geral/projeto_cronograma");

router.get('/:projeto', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cronograma (Gantt) do projeto: tarefas na ordem da árvore com prazos, <code>folga</code> e <code>critica</code> (caminho crítico em dias corridos), <code>base</code> e <code>desvio_dias</code> da linha de base escolhida, <code>pode_alterar</code>; dependências, atividades, linhas de base, feriados e permissões. Exige 1045.01 e o projeto visível.` */
        /* #swagger.parameters['linha_base'] = { in: 'query', type: 'integer', description: 'Número da linha de base para comparar (padrão: a última; 0 = nenhuma).' } */
	cronograma.ler(req, res);
});

router.get('/:projeto/equipe', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Pessoas do projeto com capacidade (jornada − ausências − férias − feriados) e carga planejada por dia (todos os projetos e só este), em minutos. Período padrão: o das tarefas (até 400 dias).` */
        /* #swagger.parameters['inicio'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['fim'] = { in: 'query', type: 'string' } */
	cronograma.equipe(req, res);
});

router.post('/:projeto/simular', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Prévia de mudar o prazo de uma tarefa: <code>{ tarefa_id, inicio, fim }</code> → <code>{ alteracoes: [{ id, titulo, papel: movida|sucessora|mae, inicio_antes, fim_antes, inicio, fim, motivo }], avisos, bloqueadas }</code>. As sucessoras só são empurradas (nunca puxadas para trás).` */
	cronograma.simular(req, res);
});

router.post('/:projeto/aplicar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava a prévia confirmada: <code>{ tarefa_id, inicio, fim, versao, previa }</code>. Tudo ou nada: 403 com as tarefas sem direito, 409 <code>previa</code> quando o cronograma mudou e 409 <code>versao</code> em gravação simultânea.` */
	cronograma.aplicar(req, res);
});

router.post('/:projeto/linha_base', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava a linha de base (foto dos prazos de todas as tarefas): <code>{ descricao }</code>. Exige 1023.07.` */
	cronograma.gravarLinhaBase(req, res);
});

router.delete('/:projeto/linha_base/:numero', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	cronograma.excluirLinhaBase(req, res);
});

module.exports = router;
