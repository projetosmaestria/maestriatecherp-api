var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var apontamento = require("../../controllers/geral/projeto_apontamento");

/* GET apontamentos */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as horas apontadas nos projetos — Projetos > Horas > Apontamentos. Exige 1046.01 (só as próprias e as dos projetos de que é responsável) ou 1046.02/.03/.04 (as de todos, nos projetos visíveis).<br><br>
            Devolve <code>{ total, totais: { minutos, lancados, aprovados, rejeitados, faturaveis, custo*, minutos_sem_custo* }, aprovacao, data }</code>; custo/hora e custo só com 1046.04. Cada linha traz <code>pode_alterar</code>, <code>pode_excluir</code>, <code>pode_aprovar</code>, <code>pode_rejeitar</code>, <code>pode_voltar</code> e <code>mes_fechado</code>.` */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 traz todos (até 5.000).' } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{&quot;campo&quot;,&quot;ordem&quot;}].' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras no que foi feito, projeto, tarefa ou colaborador (12= código exato).' } */
        /* #swagger.parameters['colaborador_id'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['projeto_id'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['tarefa_id'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['atividade_id'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Data inicial (AAAA-MM-DD).' } */
        /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Data final (AAAA-MM-DD).' } */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'L lançado, A aprovado, R rejeitado (lista separada por vírgula).' } */
        /* #swagger.parameters['faturavel'] = { in: 'query', type: 'string', description: 'S ou N.' } */
        /* #swagger.parameters['minhas'] = { in: 'query', type: 'string', description: '1 = só as do próprio usuário.' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON; catálogo em GET /projeto_apontamento/filtros). 422 se inválido.' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 devolve só { total, totais }.' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (catálogo em grid_preferencia/projeto_apontamentos).' } */
	apontamento.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado dos apontamentos (campos de custo só com 1046.04) e atalhos.` */
	apontamento.filtros(req, res);
});

router.get('/contexto', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Para as telas: <code>{ eu, aprovacao, limite_minutos_dia, permissoes: { proprias, outros, aprovar, custo, reabrir, relatorios }, meses_fechados, cronometro }</code>.` */
	apontamento.contexto(req, res);
});

router.get('/semana', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Semana de horas (segunda a domingo) de um colaborador: <code>?inicio=AAAA-MM-DD&colaborador_id=</code> (padrão: a semana atual e o próprio usuário; outro colaborador exige 1046.02/.03/.04).<br><br>
            <code>{ inicio, dias, dias_fechados, linhas: [{ chave, projeto_id, atividade_id, tarefa_id, nome_*, dias: { 'AAAA-MM-DD': { total, semana, semana_id, semana_situacao, outros, lancamentos } } }], sugestoes, cronometro, pode_gravar }</code>. A célula edita só o lançamento "da semana" (origem S); os demais aparecem em <code>outros</code>.` */
	apontamento.semana(req, res);
});

router.put('/semana', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava a semana: <code>{ colaborador_id, celulas: [{ projeto_id, atividade_id, tarefa_id, data, minutos }] }</code>. Cada célula define os minutos do lançamento "da semana" daquela linha e dia (0 exclui). Tudo ou nada: 422 com a lista de problemas.` */
	apontamento.gravarSemana(req, res);
});

router.get('/cronometro', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cronômetro do usuário (ou <code>data: null</code>): <code>{ projeto_id, tarefa_id, nome_*, iniciado_em, pausado, segundos, pausas }</code>.` */
	apontamento.cronometro(req, res);
});

router.post('/cronometro', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Inicia o cronômetro: <code>{ tarefa_id }</code> ou <code>{ projeto_id, atividade_id }</code>, mais <code>descricao</code>. Exige 1046.01. 409 se já houver um (um por pessoa).` */
	apontamento.iniciarCronometro(req, res);
});

router.post('/cronometro/parar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Para o cronômetro e lança as horas (origem Cronômetro, no dia em que começou; com início e fim quando não houve pausa): <code>{ descricao, faturavel }</code>.` */
	apontamento.pararCronometro(req, res);
});

router.post('/cronometro/:acao(pausar|retomar)', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Pausa ou retoma o cronômetro do usuário.` */
	apontamento.pausarCronometro(req, res);
});

router.delete('/cronometro', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Descarta o cronômetro do usuário sem lançar horas.` */
	apontamento.descartarCronometro(req, res);
});

router.post('/aprovacao', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Aprova, rejeita ou volta para lançado: <code>{ ids: [..], acao: 'aprovar' | 'rejeitar' | 'voltar', motivo }</code> (motivo obrigatório ao rejeitar; o colaborador recebe o aviso no sino). Exige 1046.03; ninguém aprova as próprias horas (exceto supervisor). Tudo ou nada: 409 com a lista.` */
	apontamento.aprovacao(req, res);
});

router.get('/periodos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Últimos 12 meses (e os fechados) com as horas, a quantidade e se estão fechados.` */
	apontamento.periodos(req, res);
});

router.post('/periodos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Fecha o mês: <code>{ mes: 'AAAA-MM' }</code>. Exige 1046.05. Com a aprovação ligada, 409 se houver horas aguardando aprovação no mês.` */
	apontamento.fecharPeriodo(req, res);
});

router.delete('/periodos/:mes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Reabre o mês (AAAA-MM). Exige 1046.05.` */
	apontamento.fecharPeriodo(req, res);
});

router.get('/tarefa/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Horas da tarefa e das subtarefas: <code>{ horas_previstas, totais, data, pode_lancar }</code>. Sem ver as horas de todos, a lista traz só as próprias (os totais são da tarefa inteira).` */
	apontamento.daTarefa(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Um apontamento. 404 se não for visível para o usuário.` */
	apontamento.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lança horas: <code>{ colaborador_id, tarefa_id | projeto_id + atividade_id, data, inicio + fim (hh:mm) ou minutos/duracao ('1:30', '1,5'), descricao, faturavel }</code>.<br><br>
            Exige 1046.01 (próprias) ou 1046.02 (outra pessoa). Sem data futura nem mês fechado, sem horário sobreposto, sem marco nem tarefa com subtarefas, dentro do limite de horas por dia (parâmetro). Custo/hora vigente copiado. 422 com a lista de problemas.` */
	apontamento.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera um apontamento (mesmo corpo do POST; o que não vem fica como está). Aprovado: 409. Rejeitado corrigido volta para lançado.` */
	apontamento.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Exclui um ou mais apontamentos (códigos separados por vírgula). Tudo ou nada: 409 com a lista dos que impedem (aprovados, mês fechado, de outra pessoa sem 1046.02).` */
	apontamento.delete(req, res);
});

module.exports = router;
