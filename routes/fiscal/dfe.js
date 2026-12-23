const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const dfe = require('../../controllers/fiscal/dfe');

/* Vendas > Documentos fiscais recebidos (MD-e e Distribuição DF-e de NF-e e CT-e). Permissão 1043 (033.20/485.01 também consultam). */

router.get('/documentos/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos.' */
	dfe.filtros(req, res);
});
router.get('/documentos/empresas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = 'Empresas liberadas com quem processa, certificado, NSU e se a busca na SEFAZ está permitida agora. Exige 1043.01, 033.20 ou 485.01.' */
	dfe.empresas(req, res);
});
router.get('/documentos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = `NF-e e CT-e recebidos: empresa, tipo (NFE|CTE), de/ate (emissão), manifesto (todas|pendentes|0..4), texto, avancado,
	   colunas, ordem, offset, limit (-1 = todos), somente_total=1. Só as empresas liberadas ao usuário. Exige 1043.01 (033.20 só NF-e; 485.01 só CT-e).` */
	dfe.index(req, res);
});
router.post('/documentos/manifestar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = 'Manifestação { ids, evento: ciencia|confirmacao|desconhecimento|nao_realizada|desacordo, justificativa (15 a 255) }. Exige 1043.03.' */
	dfe.manifestar(req, res);
});
router.post('/documentos/cte/conferir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = `Confere os CT-e recebidos antes de lançar como nota de frete (não grava nada): <code>ids</code> (até 50, de uma empresa) e
	   <code>dados</code> (transacao, cfop). Devolve <code>opcoes</code> (transações tipo H com as séries de terceiros modelo 57 e os CFOPs, planos, centros de custo, tipos de
	   pagamento) e, por documento, valor, CFOP de entrada, fornecedor, <code>erros</code>, <code>avisos</code> e <code>confirmar</code> (frete pago por outra empresa).
	   Exige 1043.04 e 032.01.`
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { ids: [10, 11], dados: { transacao: 12, cfop: '353' } } } */
	dfe.conferirCte(req, res);
});
router.post('/documentos/cte/lancar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = `Lança os CT-e recebidos como nota de entrada de frete, com o contas a pagar quando a transação gera financeiro. Os <code>dados</code> valem para todos;
	   <code>cfop</code> é opcional (sem ele vale a relação de CFOP da transação ou o do CT-e) e <code>confirmados</code> traz os ids em que o frete é pago por outra empresa.
	   Dados com problema respondem 422 e nada é gravado; depois disso cada CT-e é gravado separado, e <code>resultados</code> diz o que aconteceu com cada um. Exige 1043.04 e 032.01.`
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { ids: [10, 11], dados: { transacao: 12, serie: 40, plano: 13, centro_custo: 1, tipo_pagamento: 5, entrada: '2026-12-22', vencimento: '2027-01-10', cfop: '353' }, confirmados: [11] } }
	   #swagger.responses[422] = { description: 'Dados do lançamento com problema (lista em erros).' } */
	dfe.lancarCte(req, res);
});
router.get('/documentos/:id/entrada', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = 'XML completo da NF-e recebida para lançar a nota de entrada (confira em POST /faturamentos/entrada/xml e grave em POST /faturamentos com importacao_xml). Já lançada ou sem o XML completo: 409; cancelada, denegada, desconhecida ou não realizada: 422. Exige 1043.04 e 032.01.' */
	dfe.entrada(req, res);
});
router.get('/documentos/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = 'Prévia: dados, prazos, eventos, itens e conferência (fornecedor e produtos), CT-e e documentos transportados.' */
	dfe.read(req, res);
});
router.get('/documentos/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = 'XML gravado (completo ou, sem ele, o resumo; cabeçalho X-Xml-Completo S/N).' */
	dfe.xml(req, res);
});
router.post('/documentos/:id/xml_completo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = 'Baixa o XML completo da NF-e pela chave (consChNFe). { ciencia: true } registra antes a ciência da operação (exige 1043.03).' */
	dfe.xmlCompleto(req, res);
});
router.get('/documentos/:id/danfe', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = 'DANFE em PDF (NF-e com o XML completo gravado).' */
	dfe.danfe(req, res);
});
router.get('/empresas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = 'Configuração e certificado de todas as empresas liberadas (sem o certificado nem a senha). Exige 1043.06.' */
	dfe.configuracoes(req, res);
});
router.get('/empresas/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos'] */
	dfe.configuracao(req, res);
});
router.put('/empresas/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = '{ processado_por: DESKTOP|WEB, ambiente: 1|2, agendado, consultar_cte, prazos_reduzidos, prazo_conclusiva_dias }. 422 com a lista. Exige 1043.06.' */
	dfe.gravarConfiguracao(req, res);
});
router.post('/empresas/:filial/certificado', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = '{ arquivo: base64 do .pfx/.p12, senha }. Confere senha, validade e CNPJ e grava cifrado. Exige 1043.06.' */
	dfe.enviarCertificado(req, res);
});
router.delete('/empresas/:filial/certificado', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos'] */
	dfe.removerCertificado(req, res);
});
router.post('/empresas/:filial/testar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = 'Testa o certificado e a conexão TLS mútua com os serviços (só o WSDL). Exige 1043.06.' */
	dfe.testar(req, res);
});
router.post('/empresas/:filial/buscar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos']
	   #swagger.description = '&quot;Buscar agora&quot; na SEFAZ { tipo: NFE|CTE|vazio = os dois }, só fora da espera de 1 h e do bloqueio 656. Exige 1043.02.' */
	dfe.buscar(req, res);
});
router.get('/empresas/:filial/log', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Documentos fiscais recebidos'] */
	dfe.log(req, res);
});

module.exports = router;
