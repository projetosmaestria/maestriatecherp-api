const { QueryTypes } = require('sequelize');
const producao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const roteiro = require('../../services/ppcp/roteiro');

/*
 * Impressora de etiquetas da célula de trabalho do usuário logado.
 * A célula vem de cad_vend.CELULA_TRABALHO (publico) e a impressora de celulas_trab.IMPRESSORA_TIPO / IMPRESSORA_ENDERECO
 * (script CELULA_TRABALHO_IMPRESSORA do SAX). Sem as colunas no banco, responde sem impressora.
 */
const PUBLICO = bancoEmpresa.banco('publico');
const PRODUCAO = bancoEmpresa.banco('producao');

/** GET /celula_trabalho/impressora/usuario */
module.exports.doUsuario = async function (req, res) {
	try {
		const temImpressora = (await roteiro.temColuna('celulas_trab', 'IMPRESSORA_TIPO')) && (await roteiro.temColuna('celulas_trab', 'IMPRESSORA_ENDERECO'));
		const [r] = await producao.query(
			`SELECT v.CELULA_TRABALHO celula, TRIM(c.NOME) celula_nome${temImpressora ? ", IF(c.IMPRESSORA_TIPO = 'IP', 'IP', 'LOCAL') impressora_tipo, TRIM(c.IMPRESSORA_ENDERECO) impressora_endereco" : ''}
			 FROM ${PUBLICO}.cad_vend v LEFT JOIN ${PRODUCAO}.celulas_trab c ON c.CODIGO = v.CELULA_TRABALHO
			 WHERE v.CODIGO = :usuario LIMIT 1`,
			{ type: QueryTypes.SELECT, replacements: { usuario: Number(req.userId) || 0 } }
		);
		res.json({
			celula: Number(r && r.celula) || 0,
			celula_nome: (r && r.celula_nome) || '',
			impressora_tipo: (r && r.impressora_tipo) || '',
			impressora_endereco: (r && r.impressora_endereco) || '',
		});
	} catch (erro) {
		console.error('Erro ao buscar a impressora da célula do usuário:', erro);
		res.status(500).json({ message: 'Não foi possível consultar a impressora da célula.' });
	}
};
