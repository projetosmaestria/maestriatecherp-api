const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const pendencias = require('../../controllers/contabil/contador_pendencia');

/* Pendências entre a empresa e o contador (docs/contador/01_decisoes.md, etapa 6, entrega 2). Permissão 1077. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Pendências das empresas liberadas, no padrão das listagens. Responde <code>{ total, totais: { minha_vez }, data }</code>. Situações: ABERTA (aguarda o outro lado), RESPONDIDA (aguarda quem pediu), CONCLUIDA e CANCELADA. <code>pode</code> diz o que o lado do usuário (empresa ou contador) pode fazer. Permissão 1077.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca no título, na empresa e nas mensagens.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['lado'] = { in: 'query', type: 'string', description: 'Quem pediu: EMPRESA ou CONTADOR.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Uma das situações, PENDENTES (abertas e respondidas) ou MINHA_VEZ (aguardando o lado do usuário).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a contagem.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{ campo, ordem }].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 50, até 1000; -1 = todas.' } */
    pendencias.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Catálogo do filtro avançado das pendências. Permissão 1077.01.` */
    pendencias.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas, situações, o lado do usuário e os limites dos arquivos. Permissão 1077.01.` */
    pendencias.opcoes(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Abre uma pendência e avisa o outro lado no sino (<code>avisados</code> = quantas pessoas; 0 = ninguém com acesso). O prazo é opcional. Até 5 arquivos de 10 MB, 20 MB no total: PDF, imagem, Word, Excel, TXT, XML ou ZIP. Permissão 1077.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, titulo: 'Extrato bancário de novembro', prazo: '2026-12-30', texto: 'Preciso do extrato da conta 1234.', arquivos: [{ nome: 'extrato.pdf', conteudo: 'JVBERi0xLjQK (base64)' }] } } */
    pendencias.store(req, res);
});

router.delete('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui as pendências escolhidas, todas ou nenhuma. Só as abertas pelo lado do usuário e ainda sem resposta; as outras são canceladas (409). Permissão 1077.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [1, 2] } } */
    pendencias.destroy(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Uma pendência, com a conversa e os anexos. Permissão 1077.01.` */
    pendencias.show(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera o título e o prazo. Só o lado que pediu, com a pendência aberta ou respondida (409). Permissão 1077.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { titulo: 'Extrato bancário de novembro', prazo: '2027-01-05' } } */
    pendencias.update(req, res);
});

router.get('/:id/arquivo/:arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Baixa um anexo da pendência. Permissão 1077.01.` */
    pendencias.arquivo(req, res);
});

router.post('/:id/mensagem', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Envia uma mensagem, com texto, arquivos ou os dois. A de quem foi pedido deixa a pendência RESPONDIDA; a de quem pediu devolve para ABERTA. Permissão 1077.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { texto: 'Segue o extrato.', arquivos: [{ nome: 'extrato.pdf', conteudo: 'JVBERi0xLjQK (base64)' }] } } */
    pendencias.responder(req, res);
});

router.post('/:id/concluir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Conclui a pendência. Só o lado que pediu (409). Permissão 1077.02.` */
    pendencias.concluir(req, res);
});

router.post('/:id/reabrir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Reabre a pendência concluída, com a explicação na conversa. Só o lado que pediu (409). Permissão 1077.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { texto: 'Faltou a página 2.' } } */
    pendencias.reabrir(req, res);
});

router.post('/:id/cancelar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Cancela a pendência, com o motivo. Só o lado que pediu (409). Permissão 1077.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { motivo: 'O extrato foi enviado por e-mail' } } */
    pendencias.cancelar(req, res);
});

module.exports = router;
