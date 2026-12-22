const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const cte = require('../../controllers/vendas/consulta_cte');

/* Venda e Faturamento > Vendas > Consulta CTE (permissões 033 - Faturamento - Consultas). Transmitir, consultar na SEFAZ e DACTE pelo SysNF. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Empresas liberadas, séries e transações usadas nos CT-e, situações, o período inicial e o que o usuário pode (excluir: 033.04+033.09; totalizar: 033.22; transmitir e consultar_sefaz: 033.20; dacte: 033.02). Exige 033.01.' */
	cte.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `CT-e emitidos (principal.cad_cte) das empresas liberadas: texto (número, remetente, emitente, destinatário, tomador,
	   transação, chave ou município de envio/fim), empresa, de/ate (data de saída; padrão os últimos 30 dias), transacao (filial-código), serie,
	   cancelamento (todas|canceladas|nao_canceladas), situacoes (A,N,D,R,C; pendentes e transmitidas sempre entram), ordem, offset, limit. Exige 033.01.` */
	cte.index(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Detalhe do CT-e: transmissão, tomador e partes, serviços, documentos, itens da carga, eventos, parcelas, XML guardados, o que impede excluir, usa_sysnf (a empresa emite CT-e pelo SysNF) e pode. Exige 033.01.' */
	cte.detalhe(req, res);
});
router.get('/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'XML guardado do CT-e (xml_cte); tipo=carta baixa o XML da carta de correção. Exige 033.01.' */
	cte.xml(req, res);
});
router.get('/:id/previa_emissao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Confere o CT-e antes de transmitir pelo SysNF, sem enviar: { pronto, pendencias (configuração da empresa, situação e cadastro), erros, configuracao, situacao, usa_sysnf, ambiente, numero, serie, corpo (o que seria enviado ao SysNF) }. Só modal rodoviário; tipos normal, complemento e substituto. Exige 033.01 e 033.20.' */
	cte.previaEmissao(req, res);
});
router.post('/:id/transmitir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Transmite o CT-e pelo SysNF (POST /api/v1/cte/emitir) e grava o resultado em cad_cte e o XML em xml_cte. 200 { situacao: 'A', chave_acesso,
	   protocolo, ambiente, xml_gravado }. Erros { message, erros, situacao, codigo }: 409 já transmitido, em transmissão, pendente, empresa sem CT-e no SysNF
	   (codigo cte_nao_habilitado) ou ambiente divergente; 422 cadastro incompleto ou rejeitado (situacao R) ou denegado (D); 504 sem resposta conclusiva
	   (situacao P: use consultar_sefaz, nunca transmita de novo); 502/503 falha do SysNF. Exige 033.01 e 033.20.` */
	cte.transmitir(req, res);
});
router.post('/:id/consultar_sefaz', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `Consulta a situação do CT-e na SEFAZ pelo SysNF (vale também para o transmitido pelo desktop) e atualiza o cad_cte: autorizado completa
	   os dados e guarda o XML, cancelado marca C, denegado D e "não consta" libera a transmissão que ficou pendente. 200 { situacao, situacao_sefaz, mensagem,
	   atualizado, chave_acesso, protocolo, cstat, motivo, ambiente }. Exige 033.01 e 033.20.` */
	cte.consultarSefaz(req, res);
});
router.get('/:id/dacte', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'DACTE em PDF (inline) pelo SysNF: o do SysNF ou, para o CT-e transmitido pelo desktop ou cancelado, gerado do XML guardado. Não sai para CT-e não transmitido, rejeitado ou em transmissão, nem de série de terceiros ou sem impressão. Exige 033.01 e 033.02.' */
	cte.dacte(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Exclui o CT-e não transmitido ou rejeitado, sem título recebido, com serviços, documentos, itens, XML, eventos, títulos em aberto e parcelas. Exige 033.04 e 033.09.' */
	cte.excluir(req, res);
});

module.exports = router;
