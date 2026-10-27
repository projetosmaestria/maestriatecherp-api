const { QueryTypes } = require('sequelize');
const xlog = require('../../databases/sq_xlog');
const helper = require('../../utils/helper.util');

// Histórico de alterações de um registro, do mais recente para o mais antigo
module.exports.index = async function (req, res) {
	try {
		const tabela = String(req.query.tabela || '').trim();
		const registro = String(helper.verificarDecodificarPk(req.query.registro_id || '')).trim();
		if (!/^[a-z0-9_]{1,64}$/i.test(tabela) || !registro) {
			return res.status(400).json({ message: 'Informe a tabela e o registro.' });
		}

		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const filtro = { tabela, registro };

		const [{ total }] = await xlog.query(
			'SELECT COUNT(*) total FROM log_alteracao WHERE TABELA = :tabela AND REGISTRO_ID = :registro',
			{ replacements: filtro, type: QueryTypes.SELECT }
		);
		const linhas = await xlog.query(
			`SELECT ID id, DATE_FORMAT(DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora, USUARIO_ID usuario_id, APELIDO apelido,
			        ORIGEM origem, IP ip, ACAO acao, RESUMO resumo, ALTERACOES alteracoes
			   FROM log_alteracao
			  WHERE TABELA = :tabela AND REGISTRO_ID = :registro
			  ORDER BY DATA_HORA DESC, ID DESC
			  LIMIT :limit OFFSET :offset`,
			{ replacements: { ...filtro, limit, offset }, type: QueryTypes.SELECT }
		);

		res.json({
			total: Number(total),
			data: linhas.map((l) => {
				let alteracoes = [];
				try { alteracoes = JSON.parse(l.alteracoes || '[]'); } catch (e) { /* registro antigo ou inválido */ }
				return { ...l, alteracoes };
			}),
		});
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
