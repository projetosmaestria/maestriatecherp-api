const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const { periodico: c } = require('../../controllers/editora/cadastro');

/* Editora > Cadastro > Periódico (permissão 403). As rotas fixas vêm antes de /:id. */

router.get('/midias', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periódicos']
	   #swagger.description = 'Mídias da Editora (principal.editora_midias) para o plano de assinatura: texto, offset, limit.' */
	c.midias(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periódicos']
	   #swagger.description = 'Periódicos (principal.editora_periodico) com tipo, periodicidade, editor, publicação, valores e situação. Filtros: texto, situacao (S/N, vazio = todos), avancado, colunas, ordem, offset, limit, somente_total=1. Também usada pelos modais de busca.' */
	c.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periódicos']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e limites dos campos.' */
	c.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periódicos']
	   #swagger.description = 'Periódico com os planos de assinatura, o uso e as últimas edições. Exige 403.01.' */
	c.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periódicos']
	   #swagger.description = 'Novo periódico: nome, tipo_id, periodicidade_id, editor_id, dia_publicacao, data_inicio, data_fim, ativo (S/N), valor_exemplar, permitir_assinaturas (S/N), planos [{ id, tabela_id, periodicidade_id, midia_id, quantidade_edicoes, valor, valor_promocao, validade }] (obrigatório com assinaturas), definir_como_servico (S/N), servico_id, valor_servico. Responde 422 com os campos inválidos. Exige 403.02.' */
	c.gravar(req, res, 0);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periódicos']
	   #swagger.description = 'Altera (mesmo corpo do POST). Exige 403.03.' */
	c.gravar(req, res, Number(req.params.id) || 0);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora - Periódicos']
	   #swagger.description = 'Exclui (códigos separados por vírgula, tudo ou nada). Recusa (409) os em uso, listando o que os usa. Exige 403.04.' */
	c.delete(req, res);
});

module.exports = router;
