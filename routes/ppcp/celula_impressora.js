const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const { exigir } = require('../../middlewares/permissao_ppcp');
const celulaImpressora = require('../../controllers/ppcp/celula_impressora');

const router = express.Router();

/* GET impressora da célula de trabalho do usuário logado (cad_vend.CELULA_TRABALHO) */
router.get('/usuario', verificarjwt, (req, res) => celulaImpressora.doUsuario(req, res));

/* POST envia a etiqueta da ordem de produção para a impressora da célula do usuário (a API abre a conexão ou põe na fila) */
router.post('/imprimir', verificarjwt, exigir('400.08'), (req, res) => {
    /* #swagger.tags = ['PPCP']
       #swagger.description = 'Imprime a etiqueta da ordem de produção na impressora da célula de trabalho do usuário: envia na hora (impressora IP) ou põe na fila do serviço de impressão (API). modo: op (padrão), albuns, album, arquivos_album ou arquivos_todos; nos modos de álbum, producao_id é obrigatório. copias de 1 a 500, por etiqueta. Exige 400.08.' */
    celulaImpressora.imprimir(req, res);
});

module.exports = router;
