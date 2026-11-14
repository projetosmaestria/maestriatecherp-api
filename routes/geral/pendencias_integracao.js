const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const pendencias = require('../../controllers/geral/pendencias_integracao');

/* Pendências de integração (fila pendencias_integracao do SAX desktop) */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Pendências de integração das empresas liberadas. Filtros: api (ex.: PROJURIS), empresa, situacao (erro | aguardando), busca (código do título, documento, cliente ou mensagem), avancado (JSON do filtro avançado; 422 se inválido), somente_total=1; offset/limit; ordem (JSON [{campo, ordem}]). Consultar: 433.108, 433.112 ou 1014.01.' */
	pendencias.listar(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Catálogo do filtro avançado da tela (campos, operadores, opções das listas e filtros prontos). O filtro vai na listagem em `avancado` (JSON); `somente_total=1` só conta.' */
	pendencias.filtros(req, res);
});
router.get('/apis', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Integrações que têm pendências (para o filtro da tela), com a quantidade.' */
	pendencias.apis(req, res);
});
router.post('/reprocessar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Envia de novo as pendências escolhidas ({ ids }). Pela web, só as do ProJuris (433.108); as de outras integrações respondem 422.' */
	pendencias.reprocessar(req, res);
});
router.delete('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Exclui as pendências escolhidas ({ ids }), tudo ou nada. Pela web, só as do ProJuris (433.112); com alguma de outra integração, 409 e nenhuma é excluída.' */
	pendencias.excluir(req, res);
});

module.exports = router;
