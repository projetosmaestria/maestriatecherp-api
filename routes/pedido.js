var express = require('express');
var router = express.Router();
var verificarjwt = require("../middlewares/verificarjwt");

const { Pedido, PedidoItem, PedidoStatus } = require('../models/index');
var db_principal = require('../databases/principal');
var db_publico = require('../databases/publico');

/* GET pedidos. */
router.get('/', function (req, res, next) {

	var query = "SELECT * FROM cad_orca ORDER BY CODIGO DESC LIMIT 10";

	db_principal.query(query, function (error, data) {
		if (error) {
			throw error;
		}
		else {
			var rows = data;
			for (var i = 0; i < rows.length; i++) {
				var row = rows[i];
				
				var query_status = "SELECT * FROM cad_status WHERE CODIGO = '" + row.STATUS + "' LIMIT 1";
				db_publico.query(query_status, function (error, data) {
					if (error) {
						throw error;
					}
					else {
						row.STATUS = data;
					}
				});
			}
			res.json(rows);
		}
	});

});

/* GET pedido */
router.get('/:id', verificarjwt, async (req, res) => {

	const pedido = await Pedido.findByPk(req.params.id, { include: [ PedidoItem ] });
	res.json(pedido);

});

module.exports = router;
