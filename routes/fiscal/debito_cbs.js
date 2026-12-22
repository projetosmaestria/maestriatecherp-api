const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const debitos = require('../../controllers/fiscal/debito_cbs');

/* Contábil e Escrita > Relatórios gerenciais > Débitos de CBS. Permissão 1060 (a credencial da Receita é a dos créditos, 1052.06). */

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Débitos de CBS']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos da tela de débitos.' */
	debitos.filtros(req, res);
});
router.get('/estado', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Débitos de CBS']
	   #swagger.description = 'Empresas liberadas e, por raiz de CNPJ, a última busca de débitos na Receita, a busca em andamento, a última falha, as buscas usadas hoje (4 por dia) e se a espera passou de 8 dias. Exige 1060.01.' */
	debitos.estado(req, res);
});
router.get('/buscas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Débitos de CBS']
	   #swagger.description = 'Histórico das buscas de débitos na Receita (limit até 200). Exige 1060.01.' */
	debitos.buscas(req, res);
});
router.post('/sincronizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Débitos de CBS']
	   #swagger.description = 'Lê a CBS do XML autorizado dos documentos que a empresa emitiu no período (NF-e, NFC-e, NFS-e nacional e CT-e), um lote por chamada { de, ate, apos }. Devolve { processadas, restantes, apos }: repita com apos até restantes = 0. Exige 1060.01.' */
	debitos.sincronizar(req, res);
});
router.post('/justificar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Débitos de CBS']
	   #swagger.description = 'Justifica ou desfaz a justificativa da divergência dos documentos { ids, justificar, justificativa (5 a 255 letras, ao justificar) }. A justificativa vale enquanto a situação for a mesma. Exige 1060.03.' */
	debitos.justificar(req, res);
});
router.post('/buscar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Débitos de CBS']
	   #swagger.description = 'Pede à Receita os débitos da CBS da raiz do CNPJ { base } (até 4 por dia, separadas das buscas de créditos). Sem a Apuração assistida da CBS contratada para a raiz, 403 com licenca: false (503 com licenca_indisponivel quando a Xkey não respondeu). Exige 1060.02.' */
	debitos.buscar(req, res);
});
router.post('/buscar/:id/verificar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Débitos de CBS']
	   #swagger.description = 'Confere a busca e, concluída, baixa e grava os débitos (com o histórico das mudanças). Exige 1060.01.' */
	debitos.verificar(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Débitos de CBS']
	   #swagger.description = `Débitos por documento: de/ate (emissão), empresa, situacao (PENDENTES, DIVERGENTES, JUSTIFICADOS ou uma situação), texto, avancado, colunas, ordem, offset,
	   limit (-1 = todos), somente_total=1, somente_resumo=1 (só os totais e os períodos, sem as linhas). Devolve os totais do filtro e o resumo por período de apuração. Só as empresas liberadas ao usuário. Exige 1060.01.` */
	debitos.index(req, res);
});
router.get('/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Débitos de CBS']
	   #swagger.description = 'Arquivo XML autorizado do documento emitido (NF-e, NFC-e, NFS-e nacional ou CT-e), o mesmo que a conferência usa. 404 quando o documento só existe na Receita ou o XML não está no SAX. Exige 1060.01.' */
	debitos.xml(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Débitos de CBS']
	   #swagger.description = 'Prévia do documento: valores, avisos, posição da Receita por período e origem e o histórico das mudanças. Exige 1060.01.' */
	debitos.read(req, res);
});

module.exports = router;
