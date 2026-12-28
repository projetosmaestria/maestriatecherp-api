var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var sped = require("../../controllers/contabil/sped_contribuicoes");

/* SPED PIS/COFINS (EFD-Contribuições). As rotas fixas vêm antes das de /:id. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Histórico dos arquivos do SPED PIS/COFINS (EFD-Contribuições), um por pessoa jurídica (raiz do CNPJ) e mês, no padrão das listagens. Só aparecem as pessoas jurídicas com todas as empresas liberadas ao usuário. Situação: PROCESSANDO, CONCLUIDA, ERRO ou TRANSMITIDA. Responde <code>{ total, data }</code> (só <code>{ total }</code> com somente_total=1). Permissão 383.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca no nome do arquivo, recibo, período (MM/AAAA), empresa e usuário.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Qualquer empresa da pessoa jurídica.' } */
    /* #swagger.parameters['periodo_inicio'] = { in: 'query', type: 'string', description: 'AAAA-MM.' } */
    /* #swagger.parameters['periodo_fim'] = { in: 'query', type: 'string', description: 'AAAA-MM.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Uma ou mais, separadas por vírgula.' } */
    /* #swagger.parameters['finalidade'] = { in: 'query', type: 'string', description: 'ORIGINAL ou RETIFICADORA.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON) com os campos de /contabil_sped_contribuicoes/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a contagem.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{ campo, ordem }].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 50, até 1000; -1 = todas (exportação).' } */
    sped.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Catálogo do filtro avançado do histórico (campos, comparações, opções das listas e filtros prontos). Permissão 383.01.` */
    sped.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Opções da geração: pessoas jurídicas (pessoas, com as empresas e se todas estão liberadas), mês sugerido, versão do leiaute, contador, sincronização do espelho fiscal por empresa, saldo de créditos anterior, situação dos últimos 24 meses e a sugestão das opções, do último arquivo. Permissão 383.01.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Qualquer empresa da pessoa jurídica.' } */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer' } */
    sped.opcoes(req, res);
});

router.get('/tabelas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Listas fixas dos formulários: tipos de lançamento, naturezas do crédito e do frete, códigos de crédito e de contribuição, motivos de ajuste e outras. Permissão 383.01.` */
    sped.tabelas(req, res);
});

router.post('/validar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Validação prévia: monta o arquivo em memória, sem gravar, e devolve os bloqueios e os avisos agrupados, a apuração do PIS e da COFINS, os créditos em que a natureza pode ser trocada (creditos) e os fretes (fretes) que podem ser marcados para crédito. Regime: NAO_CUMULATIVO, CUMULATIVO ou AMBOS (sem ele, vale o lucro do cadastro); apropriacao: 2 rateio pela receita bruta, 1 direta; naturezas: <code>{ "nota|item": "03" }</code>; fretes: <code>{ "nota": { indNatFrt, cst } }</code>. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2026, mes: 11, finalidade: 'ORIGINAL', opcoes: { regime: 'NAO_CUMULATIVO', apropriacao: '2', naturezas: { '1001|1': '03' }, fretes: { '1002': { indNatFrt: '2', cst: '50' } } } } } */
    sped.validar(req, res);
});

router.post('/gerar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Abre a geração (202 com o id) e monta o arquivo em segundo plano; o sino avisa. Uma geração por pessoa jurídica de cada vez (409). Mês transmitido só aceita RETIFICADORA, que pede o recibo_anterior (41 letras e números, com ou sem a pontuação). O arquivo pronto fecha o saldo de créditos do mês. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2026, mes: 11, finalidade: 'RETIFICADORA', recibo_anterior: 'A1B2C3D4E5F60718293A4B5C6D7E8F90123456789', opcoes: { regime: 'NAO_CUMULATIVO', apropriacao: '2' } } } */
    sped.gerar(req, res);
});

router.get('/cadastros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Contas contábeis por CFOP, naturezas das receitas sem tributação, saldo inicial dos créditos (com pode_mudar, falso depois do primeiro arquivo) e o saldo do último arquivo. Permissão 383.01.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Qualquer empresa da pessoa jurídica.' } */
    sped.cadastros(req, res);
});

router.put('/contas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Substitui a lista de contas contábeis da pessoa jurídica. Tipo RECEITA ou CREDITO; cfop vazio é a conta geral do tipo; conta é o código reduzido de uma conta analítica. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, contas: [{ tipo: 'RECEITA', cfop: '', conta: 50 }, { tipo: 'CREDITO', cfop: '1556', conta: 60 }] } } */
    sped.gravarContas(req, res);
});

router.put('/naturezas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Substitui a lista de naturezas das receitas sem tributação (CST 04, 06, 07, 08 e 09), por CST e NCM inteiro ou só o começo (vazio = todos). Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, naturezas: [{ cst: '06', ncm: '3004', natureza: '110', descricao: 'Medicamentos' }] } } */
    sped.gravarNaturezas(req, res);
});

router.put('/saldo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Grava o saldo inicial dos créditos, por mês de origem, tributo e código do crédito: o que sobrou até o mês anterior ao primeiro arquivo do SAX Web. 409 depois do primeiro arquivo. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, mes: '2026-10', linhas: [{ origem: '2026-08', tributo: 'PIS', codigo: '101', apurado: 1000, descontado: 200, ressarcido: 0, compensado: 0, outros: 0 }] } } */
    sped.gravarSaldo(req, res);
});

router.get('/lancamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lançamentos digitados do SPED PIS/COFINS (outras receitas e créditos, depreciação, imobilizado, retenções, deduções, ajustes e uso de crédito), no padrão das listagens. Responde <code>{ total, totais, data }</code>. Permissão 383.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca na descrição, documento, CNPJ e cliente ou fornecedor.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'OUTRA_OPERACAO, DEPRECIACAO, AQUISICAO_IMOBILIZADO, RETENCAO, DEDUCAO, AJUSTE_CREDITO, AJUSTE_CONTRIBUICAO ou USO_CREDITO.' } */
    /* #swagger.parameters['mes_inicial'] = { in: 'query', type: 'string', description: 'AAAA-MM.' } */
    /* #swagger.parameters['mes_final'] = { in: 'query', type: 'string', description: 'AAAA-MM.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a contagem.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{ campo, ordem }].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 50, até 1000; -1 = todas.' } */
    sped.lancamentos(req, res);
});

router.get('/lancamentos/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Catálogo do filtro avançado dos lançamentos. Permissão 383.01.` */
    sped.lancamentosFiltros(req, res);
});

router.get('/lancamentos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Um lançamento digitado. Permissão 383.01.` */
    sped.lancamento(req, res);
});

router.post('/lancamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inclui um lançamento. Os campos exigidos dependem do tipo (422 com a lista do que falta). Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, tipo: 'RETENCAO', competencia: '2026-11', descricao: 'Retenção da nota 55', cnpj: '11222333000181', natureza_retencao: 'EMPRESA_PRIVADA', valor: 1000, valor_pis: 6.5, valor_cofins: 30 } } */
    sped.incluirLancamento(req, res);
});

router.put('/lancamentos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera um lançamento (o tipo não muda). Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, competencia: '2026-11', descricao: 'Retenção da nota 55', cnpj: '11222333000181', natureza_retencao: 'EMPRESA_PRIVADA', valor: 1000, valor_pis: 6.5, valor_cofins: 30 } } */
    sped.alterarLancamento(req, res);
});

router.delete('/lancamentos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui os lançamentos escolhidos, todos ou nenhum. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [1, 2] } } */
    sped.excluirLancamentos(req, res);
});

router.delete('/lancamentos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui um lançamento. Permissão 383.01.` */
    sped.excluirLancamentos(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Uma geração, com a apuração, os avisos, o motivo do erro e, em regerar, o primeiro mês seguinte que precisa ser gerado de novo. Permissão 383.01.` */
    sped.show(req, res);
});

router.get('/:id/arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Baixa o arquivo (TXT em ISO-8859-1). 409 sem arquivo e 410 se ele não está mais no servidor. Permissão 383.01.` */
    sped.arquivo(req, res);
});

router.put('/:id/transmitida', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Marca o arquivo concluído como transmitido, com a data e o recibo. Pede também a permissão 383.03. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data: '2026-12-15', recibo: 'A1B2C3D4E5F60718293A4B5C6D7E8F90123456789' } } */
    sped.transmitida(req, res);
});

router.put('/:id/recibo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Anexa o arquivo do recibo de entrega do SPED PIS/COFINS (PDF, .rec, TXT, JPG ou PNG, até 5 MB) ou troca o que existe. Só em arquivo já marcado como transmitido (409). Permissões 383.01 e 383.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { nome: 'recibo.pdf', conteudo: 'JVBERi0xLjQK (base64)' } } */
    sped.gravarRecibo(req, res);
});

router.get('/:id/recibo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Baixa o arquivo do recibo de entrega do SPED PIS/COFINS. 404 sem recibo anexado. Permissão 383.01.` */
    sped.recibo(req, res);
});

router.delete('/:id/recibo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Remove o arquivo do recibo de entrega do SPED PIS/COFINS; o número do recibo continua gravado. Permissões 383.01 e 383.03.` */
    sped.removerRecibo(req, res);
});

module.exports = router;
