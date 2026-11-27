const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const mercos = require('../../controllers/integracao/mercos');

/* Venda e Faturamento > Integração Mercos (permissão 433.11 - Sincronizar Dados Mercos). */

router.get('/produtos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Mercos']
	   #swagger.description = 'Sem consultar=S: as empresas com a Integração Mercos ativa (liberadas ao usuário). Com consultar=S: os produtos da Mercos (todas as páginas)
	   de cada empresa (ou da empresa pedida), com saldo e preço de tabela, ligados ao SAX pelo código Mercos da empresa (produto_mercos_ids), em cadastrados e
	   não cadastrados; com produto (código do SAX), só os códigos Mercos desse produto. Só leitura. Exige 433.11.' */
	mercos.produtos(req, res);
});

module.exports = router;
