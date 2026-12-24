var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var relatorios = require("../../controllers/geral/relatorio_personalizado");
var agendamentos = require("../../controllers/geral/relatorio_agendamento");

/* Meus relatórios: gerador de relatórios montado pelo usuário (docs/gerador_relatorios) */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Relatórios personalizados do usuário e os compartilhados (permissão 1071.01). Filtros: <code>texto</code>, <code>fonte</code>, <code>ativo</code> (S/N), <code>dono</code> (meus/outros), <code>avancado</code>, <code>colunas</code>, <code>ordem</code>, <code>offset</code>, <code>limit</code> e <code>somente_total=1</code>. <code>bloqueado</code> traz a permissão que falta na tela de origem dos dados.` */
    relatorios.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem Meus relatórios.` */
    relatorios.filtros(req, res);
});

router.get('/fontes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Assuntos (fontes de dados) disponíveis no gerador de relatórios; <code>bloqueado</code> traz o caminho da permissão que falta ao usuário.` */
    relatorios.fontes(req, res);
});

router.get('/modelos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Modelos prontos do gerador de relatórios, com a <code>definicao</code> para a montagem; <code>bloqueado</code> traz a permissão que falta ao usuário.` */
    relatorios.modelos(req, res);
});

router.get('/fontes/:fonte', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, filtros, datas, períodos, cálculos e limites para montar um relatório do assunto (ex.: contas_receber). Só o que as permissões do usuário liberam; 403 sem a permissão da tela de origem.` */
    relatorios.fonte(req, res);
});

router.post('/executar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera o relatório: <code>{ id, respostas, periodo }</code> (salvo) ou <code>{ definicao }</code> (teste da montagem, com 1071.02 ou 1071.03). <code>modo</code>: tela, previa ou arquivo (tudo, com 1071.05). Os dados seguem as permissões e as empresas liberadas do usuário. 422 com os problemas da definição, 429 com outro relatório em andamento e 503 quando passa do tempo limite.` */
    relatorios.executar(req, res);
});

router.get('/agendamentos/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Opções do envio agendado: empresas com a conta de e-mail que envia, limite de destinatários e <code>rotina_ligada</code> (RELATORIOS_AGENDADO no servidor).` */
    agendamentos.opcoes(req, res);
});

router.get('/agendamentos/:agendamento/envios', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Histórico dos envios do agendamento nos últimos 90 dias, por destinatário (<code>offset</code>, <code>limit</code>). Só de quem agendou ou de supervisor.` */
    agendamentos.envios(req, res);
});

router.post('/agendamentos/:agendamento/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Envia agora aos destinatários, sem mudar o próximo envio (1071.07). Responde 202 e o resultado aparece no histórico; 409 com um envio em andamento.` */
    agendamentos.enviar(req, res);
});

router.put('/agendamentos/:agendamento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o agendamento (1071.07; só quem agendou ou um supervisor). Aceita só <code>{ ativo }</code> para pausar e reativar.` */
    agendamentos.update(req, res);
});

router.delete('/agendamentos/:agendamento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui o agendamento e o histórico dele (1071.07; só quem agendou ou um supervisor).` */
    agendamentos.delete(req, res);
});

router.get('/:id/agendamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Envios agendados do relatório: os do usuário ou, para supervisor, todos.` */
    agendamentos.index(req, res);
});

router.post('/:id/agendamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Agenda o envio do relatório por e-mail (1071.07): <code>{ frequencia: 'DIARIA'|'SEMANAL'|'MENSAL', dias_semana: '1,4', dia_mes, hora: '07:00', formato: 'XLSX'|'CSV'|'PDF', filial, destinatarios: [codigo], assunto, mensagem, enviar_vazio: 'S'|'N', periodo, respostas }</code>. Cada destinatário recebe os dados que as próprias permissões liberam; <code>avisos</code> traz quem não vai receber e por quê.` */
    agendamentos.create(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Relatório com a <code>definicao</code> e as <code>perguntas</code> feitas ao abrir. 404 quando não é do usuário nem compartilhado.` */
    relatorios.read(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Salva um relatório: <code>{ nome, descricao, compartilhado: 'S'|'N', ativo, definicao }</code> (1071.02; para todos, 1071.06). A definição é validada pelo catálogo do assunto (422 com os problemas) e o nome é único por usuário.` */
    relatorios.create(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o relatório (1071.03). Só quem criou ou um supervisor (403).` */
    relatorios.update(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários relatórios (códigos separados por vírgula; 1071.04). Só quem criou ou um supervisor; se algum não puder, nenhum é excluído.` */
    relatorios.delete(req, res);
});

module.exports = router;
