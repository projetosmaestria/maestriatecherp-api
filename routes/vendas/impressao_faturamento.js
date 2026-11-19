const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const impressao = require('../../controllers/vendas/impressao_faturamento');

/* Venda e Faturamento > Vendas > Impressão em lote (impressão de faturamentos em lote; TForm_ImpressaoFatur do desktop, permissão 073). */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Impressão em lote']
	   #swagger.description = `Faturamentos das séries de DANFE, DANFSe e impressão personalizada (não cancelados), com os filtros do desktop:
	   modo (filtros, ordem ou expedicao); ordem_fatur=código da ordem de faturamento finalizada; expedicao=código da expedição aberta; empresa, de/ate
	   (emissão, padrão hoje), transacao ("empresa/código"), series (códigos), tipo_transacao (L, C, H, D, O, T, V, P), vendedor; e em todos os modos: cidade/uf com
	   localidade (igual ou diferente), venc_de/venc_ate (1º vencimento), nao_impressos (padrão S), nao_transmitidos=S, ordenar (numero ou cliente),
	   texto, avancado, ordem, offset, limit e somente_total=1. Cada linha diz se o SAX Web imprime a nota (imprime/motivo). Exige 073.01.` */
	impressao.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Impressão em lote']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (empresas liberadas, transações com as séries de cada uma, séries de DANFE/DANFSe/personalizada, tipos de transação e o limite por impressão).' */
	impressao.filtros(req, res);
});
router.post('/pdf', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Impressão em lote']
	   #swagger.description = `PDF com o DANFE de cada NF-e autorizada (a partir do XML guardado) e, com boletos=true, a 2ª via dos boletos de cada
	   nota logo depois dela: body { notas: [códigos], boletos: true|false, marcar: true|false }. Devolve pdf (base64), impressas, falhas (notas que o
	   SAX Web não imprime, com o motivo: impressão personalizada, DANFSe, não transmitida, sem XML...), boletos e marcadas. Com marcar (padrão), as
	   notas impressas ficam como impressas (cad_nf.IMPRESSO) com log. Até 100 notas; 422 quando nenhuma pôde ser impressa. Exige 073.01.` */
	impressao.pdf(req, res);
});

module.exports = router;
