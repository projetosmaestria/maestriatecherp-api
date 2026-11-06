const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const roteiro = require('../../services/ppcp/roteiro');
const consulta = require('./ordens_producao_consulta');

/*
 * Tag RFID (UID/EPC em hexadecimal) da ordem de produção: producoes.TAG.
 *
 *   GET /ordens_producao/tag/:hex      424.01  OP em que a tag está vinculada ({ vinculada: false } quando livre)
 *   PUT /ordens_producao/:id/tag       424.03  { tag, confirmar_substituicao? } vincula a tag à OP
 *
 * Regra: uma tag pertence a uma única OP, para sempre. Tag já gravada em qualquer OP (mesmo encerrada) não pode ser
 * vinculada a outra (409). Trocar a tag da própria OP exige confirmar_substituicao.
 */
const PUB = () => bancoEmpresa.banco('publico');
const consultarSql = (sql, replacements = {}) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });
const LOG = { tabela: 'producoes', entidade: 'Ordem de produção' };

/** Hexadecimal maiúsculo sem espaços, ":", "-" e "0x" (4 a 64 caracteres) ou null se inválido. */
function normalizar(valor) {
	const t = String(valor === undefined || valor === null ? '' : valor).trim().toUpperCase().replace(/^0X/, '').replace(/[\s:\-]/g, '');
	return /^[0-9A-F]{4,64}$/.test(t) ? t : null;
}

const temTag = () => roteiro.temColuna('producoes', 'TAG');
module.exports.normalizar = normalizar;
module.exports.temTag = temTag;
module.exports.SEM_COLUNA_TAG = 'O banco desta empresa ainda não tem a coluna TAG na tabela de produções.';
const SEM_COLUNA = 'O banco desta empresa ainda não tem a coluna TAG na tabela de produções.';

const SELECT_OP = () => `
	SELECT p.CODIGO id, TRIM(p.COD_PRODUCAO) cod_producao, p.PRODUTO produto, TRIM(pr.DESCRICAO) produto_descricao,
		p.QUANTIDADE quantidade, p.SITUACAO situacao, UPPER(TRIM(p.TAG)) tag
	FROM producoes p LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO`;

/** GET /ordens_producao/tag/:hex */
module.exports.consultar = async function (req, res) {
	try {
		const tag = normalizar(req.params.hex);
		if (!tag) return res.status(422).json({ message: 'Tag inválida: use o código hexadecimal lido (4 a 64 caracteres).' });
		if (!(await temTag())) return res.status(422).json({ message: SEM_COLUNA });
		const ops = await consultarSql(`${SELECT_OP()} WHERE UPPER(TRIM(p.TAG)) = :tag ORDER BY p.CODIGO DESC`, { tag });
		if (!ops.length) return res.json({ tag, vinculada: false });
		res.json({ tag, vinculada: true, producao: ops[0], total: ops.length });
	} catch (erro) {
		console.error('Erro ao consultar a tag RFID:', erro);
		res.status(500).json({ message: 'Erro ao consultar a tag.' });
	}
};

/** PUT /ordens_producao/:id/tag */
module.exports.vincular = async function (req, res) {
	try {
		const id = await consulta.interno.idVisivel(req, res);
		if (id === null) return;
		const tag = normalizar((req.body || {}).tag);
		if (!tag) return res.status(422).json({ message: 'Tag inválida: use o código hexadecimal lido (4 a 64 caracteres).' });
		if (!(await temTag())) return res.status(422).json({ message: SEM_COLUNA });

		const [op] = await consultarSql(`${SELECT_OP()} WHERE p.CODIGO = :id`, { id });
		if (!op) return consulta.interno.naoEncontrada(res, req.params.id);
		if (op.tag === tag) return res.json({ success: true, message: 'A tag já está vinculada a esta ordem de produção.', producao: op });

		const [outra] = await consultarSql(`SELECT p.CODIGO id, TRIM(p.COD_PRODUCAO) cod_producao FROM producoes p WHERE UPPER(TRIM(p.TAG)) = :tag AND p.CODIGO <> :id LIMIT 1`, { tag, id });
		if (outra) {
			return res.status(409).json({
				success: false, codigo: 'TAG_EM_USO',
				message: `A tag ${tag} já está vinculada à ordem de produção ${outra.id}${outra.cod_producao ? ` (cód. ${outra.cod_producao})` : ''} e não pode ser reutilizada.`,
				producao: outra,
			});
		}
		if (op.tag && !(req.body || {}).confirmar_substituicao) {
			return res.status(409).json({
				success: false, codigo: 'OP_COM_TAG',
				message: `A ordem de produção ${id} já tem a tag ${op.tag}. Confirme para substituí-la.`,
				tag_atual: op.tag,
			});
		}

		await dbProducao.query('UPDATE producoes SET TAG = :tag WHERE CODIGO = :id', { replacements: { tag, id } });
		await auditoria.registrar(req, {
			...LOG, registroId: id, acao: 'A',
			antes: { tag: op.tag || '' }, depois: { tag },
			rotulos: { tag: 'Tag RFID' }, descricao: `vínculo da tag RFID ${tag}`,
		});
		res.json({ success: true, message: `Tag ${tag} vinculada à ordem de produção ${id}.`, producao: { ...op, tag } });
	} catch (erro) {
		console.error('Erro ao vincular a tag RFID à ordem de produção:', erro);
		res.status(500).json({ message: 'Erro ao vincular a tag.' });
	}
};
