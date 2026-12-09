var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var cadastros = require('../../controllers/crm/cadastros');

/*
 * CRM e BI > Cadastros do CRM: /crm_midia (197), /crm_campanha (196) e /crm_evento (195).
 * Mesmo conjunto de rotas para os três; as permissões de gravação são conferidas no controller.
 */
module.exports = function (tipo) {
	var router = express.Router();
	var c = cadastros[tipo];

	/* GET listagem (texto, situacao, vigencia, midia, campanha, avancado, colunas, ordem, offset, limit) */
	router.get('/', verificarjwt, c.index);
	/* GET filtros: campos, operadores e filtros prontos do filtro avançado */
	router.get('/filtros', verificarjwt, c.filtros);
	if (tipo === 'evento') {
		/* GET parametros: integração RD Station ativa (campo "Tag RD Station") */
		router.get('/parametros', verificarjwt, cadastros.parametrosEvento);
	}
	router.get('/:id', verificarjwt, c.read);
	router.post('/', verificarjwt, c.create);
	router.put('/:id', verificarjwt, c.update);
	router.delete('/:id', verificarjwt, c.delete);
	return router;
};
