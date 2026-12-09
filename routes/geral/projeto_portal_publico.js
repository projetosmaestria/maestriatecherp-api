var express = require('express');
var router = express.Router();
var publico = require("../../controllers/geral/projeto_portal_publico");

/* Portal do cliente do projeto, SEM login (fora do verificarjwt). Só atende o front do SAX Web, com a chave
   compartilhada x-chave-front (LINK_PUBLICO_CHAVE_FRONT); limites por IP e por link. Todas as rotas são POST com o
   token do link no corpo JSON. Ver controllers/geral/projeto_portal_publico.js. */

router.use(publico.chaveFront, publico.limitePorIp);

router.post('/conferir', (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.description = `Portal do cliente (sem login, só para o front com <code>x-chave-front</code>): 204 se o link <code>{ token }</code> vale, 404 genérico se não. Não registra acesso.` */
    publico.conferir(req, res);
});
router.post('/abrir', (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.description = `Portal do cliente: empresa, projeto (datas e % concluído), marcos e tarefas visíveis ao cliente, comentários visíveis com os arquivos (chaves opacas). Sem valores, custos, horas nem equipe. Registra o acesso; 404 genérico para link inválido, revogado ou vencido.` */
    publico.abrir(req, res);
});
router.post('/arquivo', (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.description = `Portal do cliente: um arquivo de comentário visível <code>{ token, anexo, miniatura }</code> (binário). Registra o download.` */
    publico.arquivo(req, res);
});
router.post('/arquivo_parte', (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.description = `Portal do cliente: envio de um arquivo em partes de até 1 MB <code>{ token, envio, nome, tamanho, posicao, conteudo (base64) }</code> (a primeira parte vem sem <code>envio</code> e confere tipo e tamanho, até 20 MB). Devolve <code>{ envio, recebido, completo }</code>; o envio vale por 2 horas.` */
    publico.arquivoParte(req, res);
});
router.post('/comentar', (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.description = `Portal do cliente: comentário <code>{ token, tarefa (chave, opcional: sem ela vale para o projeto), texto, arquivos: [envio] }</code> (até 5 arquivos). Avisa no sino o responsável da tarefa e o do projeto.` */
    publico.comentar(req, res);
});
router.post('/aprovar', (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.description = `Portal do cliente: aprova a tarefa em revisão que pede aprovação <code>{ token, tarefa, texto }</code>. Não conclui a tarefa; registra na linha do tempo e avisa os responsáveis. 409 se a tarefa não está aguardando.` */
    publico.aprovar(req, res);
});
router.post('/ajuste', (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.description = `Portal do cliente: pede ajuste <code>{ token, tarefa, motivo }</code> (motivo obrigatório). A tarefa volta para "Em andamento"; registra e avisa os responsáveis.` */
    publico.ajuste(req, res);
});

module.exports = router;
