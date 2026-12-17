const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const creditos = require('../../controllers/fiscal/credito_ibscbs');

/* Contábil e Escrita > Relatórios gerenciais > Créditos de CBS/IBS. Permissão 1052. */

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Catálogo do filtro avançado e filtros prontos do tributo (tributo=CBS|IBS).' */
	creditos.filtros(req, res);
});
router.get('/estado', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Empresas liberadas e, por raiz de CNPJ, a última busca na Receita, a busca em andamento, as buscas usadas hoje e a última importação do IBS. Exige 1052.01.' */
	creditos.estado(req, res);
});
router.get('/buscas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Histórico das buscas na Receita e dos arquivos importados (limit até 200). Exige 1052.01.' */
	creditos.buscas(req, res);
});
router.post('/sincronizar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Lê o XML das notas novas do período, um lote por chamada { de, ate, apos }. Devolve { processadas, restantes, apos }: repita com apos até restantes = 0. Exige 1052.01.' */
	creditos.sincronizar(req, res);
});
router.post('/reler', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Lê de novo o XML dos documentos { ids }. Exige 1052.01.' */
	creditos.reler(req, res);
});
router.post('/sem_direito', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Marca ou desmarca documentos sem direito a crédito { ids, marcar, motivo (5 a 255 letras, ao marcar) }. Exige 1052.04.' */
	creditos.semDireito(req, res);
});
router.post('/buscar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Pede à Receita os créditos da CBS da raiz do CNPJ { base } (até 4 por dia). Exige 1052.02.' */
	creditos.buscar(req, res);
});
router.post('/buscar/:id/verificar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Confere a busca e, concluída, baixa e grava os créditos. Exige 1052.01.' */
	creditos.verificar(req, res);
});
router.post('/importar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Importa o extrato do IBS do portal do Comitê Gestor { base, nome (.json ou .zip), conteudo (base64, até 30 MB) }. Exige 1052.03.' */
	creditos.importar(req, res);
});
router.get('/configuracoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Credencial da Receita por raiz de CNPJ (sem o segredo). Exige 1052.06.' */
	creditos.configuracoes(req, res);
});
router.put('/configuracoes/:base', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Grava { client_id, client_secret, ambiente: PRODUCAO|PRODUCAO_RESTRITA, agendado }. Sem client_secret, mantém o gravado. Exige 1052.06.' */
	creditos.gravarConfiguracao(req, res);
});
router.delete('/configuracoes/:base/credencial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Remove a credencial e desliga a busca diária. Exige 1052.06.' */
	creditos.removerCredencial(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = `Créditos por documento: tributo (CBS|IBS), de/ate (emissão), empresa, situacao (ou DIVERGENTES), texto, avancado, colunas, ordem, offset,
	   limit (-1 = todos), somente_total=1. Devolve os totais do filtro. Só as empresas liberadas ao usuário. Exige 1052.01.` */
	creditos.index(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Fiscal - Créditos de CBS/IBS']
	   #swagger.description = 'Prévia do documento (tributo=CBS|IBS): valores, avisos, itens do XML, créditos informados pelo fisco e estornos. Exige 1052.01.' */
	creditos.read(req, res);
});

module.exports = router;
