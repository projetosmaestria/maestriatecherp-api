const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const precode = require('../../controllers/integracao/precode');

/* Integração Precode (433.01; exportar: 009.01; importar: 009.02 e, para grade, 300.02). */

router.get('/transportadoras', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Empresas com a integração ativa e, da escolhida (empresa), as transportadoras da Precode (GET /erp/transportadora) com o fornecedor ligado. Exige 433.01.' */
	precode.transportadoras(req, res);
});
router.put('/transportadoras', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Grava os vínculos { empresa, vinculos: [{ precode, fornecedor }] } (fornecedor 0 desliga), numa transação. Exige 433.01.' */
	precode.gravarTransportadoras(req, res);
});
router.get('/meios_pagamento/tipos_recebimento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Tipos de recebimento da empresa (financeiro.tip_rece). Exige 433.01.' */
	precode.tiposRecebimento(req, res);
});
router.get('/meios_pagamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Meios de pagamento da Precode (lista fixa) com o tipo de recebimento ligado na empresa. Exige 433.01.' */
	precode.meiosPagamento(req, res);
});
router.put('/meios_pagamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Grava os vínculos { empresa, vinculos: [{ meio, tipo }] } (tipo 0 desliga), numa transação. Exige 433.01.' */
	precode.gravarMeiosPagamento(req, res);
});
router.get('/produtos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Com consultar=S: produtos da Precode (lista, saldo e preço) da empresa (ou de todas), ou de um produto do SAX (produto), separados em cadastrados e não cadastrados no SAX. Exige 433.01.' */
	precode.produtos(req, res);
});
router.get('/exportacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Planilha de produtos (colunas do desktop, com as características): grupo, subgrupo, marca, categoria, grade, ativos=S, destacados=S, de/ate (recadastro). Exige 009.01.' */
	precode.exportacao(req, res);
});
router.get('/importacao/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Empresas que importam produtos e grades da Precode. Exige 009.02.' */
	precode.importacaoOpcoes(req, res);
});
router.get('/importacao/consulta', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Consulta o produto na Precode (v3) pelo SKU (tipo=sku) ou pelo código agrupador (tipo=agrupador) e mostra o que será cadastrado, com os problemas que impedem. Exige 009.02.' */
	precode.importacaoConsulta(req, res);
});
router.post('/importacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Cadastra o produto (009.02) ou a grade (300.02) da Precode com vínculos, custo e fotos: { empresa, codigo, tipo, confirmacoes }. 409 com confirmar quando o cadastro pede confirmação. Exige 009.02.' */
	precode.importar(req, res);
});
router.get('/etiquetas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Etiqueta de expedição da Precode de cada faturamento (notas, separadas por vírgula, até 50): se já está guardada, o formato da transportadora (PADRAO ou TERMICA) e, em <code>pendencia</code>, o que impede de buscá-la. Exige 433.01.'
	   #swagger.parameters['notas'] = { in: 'query', type: 'string', required: true, description: 'Códigos dos faturamentos, separados por vírgula' } */
	precode.etiquetas(req, res);
});
router.post('/etiquetas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Imprime as etiquetas de expedição da Precode: usa a guardada no pedido ou busca na Precode e guarda. <code>tipo</code> pdf devolve um PDF único em base64; zpl devolve o texto das etiquetas térmicas. As notas que ficaram de fora voltam em <code>falhas</code> com o motivo. Exige 433.01.'
	   #swagger.parameters['body'] = { in: 'body', schema: { notas: [1, 2], tipo: 'pdf' } } */
	precode.imprimirEtiquetas(req, res);
});
router.get('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Configuração Precode do produto ou da grade (<code>tipo</code>) em cada empresa com a integração ativa: integrar, ativo no painel, saldo calculado ou fixo, estoque enviado, prazo adicional, tipo de estoque, códigos na Precode, centros de distribuição e, na grade, o código agrupador. Exige 433.01.' */
	precode.vinculos(req, res);
});
router.put('/vinculos/:tipo/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Grava a configuração Precode nas empresas enviadas (campo ausente mantém o valor). Mudar o ativo no painel gera a pendência de situação para o SAX desktop enviar. Na grade, <code>aplicar_produtos</code> S leva a configuração aos produtos dela. Exige 433.01. 422 com a lista dos problemas.'
	   #swagger.parameters['body'] = { in: 'body', schema: { aplicar_produtos: 'N', empresas: [{ empresa: 1, integrar: 'S', ativo: 'S', saldo: 'CALCULADO', saldo_fixo: 0, sincronizar: 'ESTOQUE_ATUAL', prazo_adicional: 0, tipo_estoque: 'AUTOMATICO', agrupador: '', codigos: ['SKU-1'], centros: [1] }] } } */
	precode.gravarVinculos(req, res);
});
router.post('/vinculos/produto/:id/estoque', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Gera as pendências de estoque do produto na empresa, uma por setor da Precode, para o SAX desktop enviar. Exige 433.01. 409 quando não há o que enviar.'
	   #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1 } } */
	precode.enviarEstoque(req, res);
});

module.exports = router;
