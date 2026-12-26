const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const documentos = require('../../controllers/contabil/contador_documento');

/* Documentos trocados com o contador (docs/contador/01_decisoes.md, etapa 6, entrega 3). Permissão 1077. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Documentos das empresas liberadas, no padrão das listagens. Responde <code>{ total, totais: { a_vencer, vencidos }, data }</code>. Os de folha de pagamento só entram com a 1077.06. Permissão 1077.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca no título, na observação, na empresa e no nome dos arquivos.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['categoria'] = { in: 'query', type: 'string', description: 'CONTRATO_SOCIAL, CERTIDAO, ALVARA_LICENCA, PROCURACAO, CONTRATO, EXTRATO_BANCARIO, BALANCO_RELATORIO, FOLHA_PAGAMENTO ou OUTRO.' } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', description: 'AAAA-MM.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Validade: SEM_VALIDADE, VIGENTE, A_VENCER (até 30 dias) ou VENCIDO.' } */
    /* #swagger.parameters['lado'] = { in: 'query', type: 'string', description: 'Quem enviou: EMPRESA ou CONTADOR.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a contagem.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{ campo, ordem }].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 50, até 1000; -1 = todos.' } */
    documentos.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Catálogo do filtro avançado dos documentos. Permissão 1077.01.` */
    documentos.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas, categorias, se o usuário vê os documentos de folha e os limites dos arquivos. Permissão 1077.01.` */
    documentos.opcoes(req, res);
});

router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Envia um documento e avisa o outro lado no sino (<code>avisados</code> = quantas pessoas; 0 = ninguém com acesso). Mês, validade e observação são opcionais; na folha de pagamento, o mês é obrigatório. Até 5 arquivos de 10 MB, 20 MB no total: PDF, imagem, Word, Excel, TXT, XML ou ZIP. Permissão 1077.04 e, na folha, também a 1077.06.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, categoria: 'CERTIDAO', titulo: 'Certidão negativa federal', mes: '2026-12', validade: '2027-06-20', observacao: '', arquivos: [{ nome: 'certidao.pdf', conteudo: 'JVBERi0xLjQK (base64)' }] } } */
    documentos.store(req, res);
});

router.delete('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui os documentos escolhidos e os arquivos deles, todos ou nenhum. Só os enviados pelo lado do usuário, empresa ou contador (409). Permissão 1077.05.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [1, 2] } } */
    documentos.destroy(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Um documento, com a lista dos arquivos. Permissão 1077.01.` */
    documentos.show(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera os dados do documento, menos a empresa. Com <code>arquivos</code>, os novos substituem os anteriores. Só o lado que enviou (409). Permissão 1077.04.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { categoria: 'CERTIDAO', titulo: 'Certidão negativa federal', mes: '2026-12', validade: '2027-12-20', observacao: 'Renovada' } } */
    documentos.update(req, res);
});

router.get('/:id/arquivo/:arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Baixa um arquivo do documento. Permissão 1077.01.` */
    documentos.arquivo(req, res);
});

module.exports = router;
