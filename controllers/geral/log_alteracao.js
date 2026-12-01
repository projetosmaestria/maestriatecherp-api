const { QueryTypes } = require('sequelize');
const xlog = require('../../databases/sq_xlog');
const helper = require('../../utils/helper.util');

// Cadastros > Colaboradores > Configurar Permissões > 065 - Monitoramento de usuários (LOG)
const PERMISSAO_ACESSAR = '065.01';
const LIMITE_EXPORTACAO = 50000;
const ORDENACOES = { data_hora: 'DATA_HORA', apelido: 'APELIDO', tabela: 'TABELA', acao: 'ACAO', registro_id: 'REGISTRO_ID + 0' };

const CAMPOS = `ID id, DATE_FORMAT(DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora, USUARIO_ID usuario_id, APELIDO apelido,
                ORIGEM origem, IP ip, TABELA tabela, REGISTRO_ID registro_id, ACAO acao, RESUMO resumo, ALTERACOES alteracoes`;

const REGEX_NOTA_ACESSO = /\s*\[(Alteração feita por .+? utilizando a conta de .+?)\]$/;

function comAlteracoes(linha) {
	let alteracoes = [];
	try { alteracoes = JSON.parse(linha.alteracoes || '[]'); } catch (e) { /* registro antigo ou inválido */ }
	const m = String(linha.resumo || '').match(REGEX_NOTA_ACESSO);
	return { ...linha, alteracoes, nota_acesso: m ? m[1] : '' };
}

async function semPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO_ACESSAR, req.userId)) return false;
	res.status(403).json({
		message: 'Você não tem permissão para consultar o log de usuários.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; 065 - Monitoramento de usuários (LOG) &gt; Marcar Acessar</small>'
	});
	return true;
}

// Histórico de um registro (seção "Histórico de alterações" das telas de cadastro): ?tabela=&registro_id=
// Segue a permissão do Log de usuário: quem não pode consultar o log não vê o histórico.
async function historicoDoRegistro(req, res, tabela, registro) {
	if (await semPermissao(req, res)) return;
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
	const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
	const filtro = { tabela, registro };

	const [{ total }] = await xlog.query(
		'SELECT COUNT(*) total FROM log_alteracao WHERE TABELA = :tabela AND REGISTRO_ID = :registro',
		{ replacements: filtro, type: QueryTypes.SELECT }
	);
	const linhas = await xlog.query(
		`SELECT ${CAMPOS} FROM log_alteracao
		  WHERE TABELA = :tabela AND REGISTRO_ID = :registro
		  ORDER BY DATA_HORA DESC, ID DESC
		  LIMIT :limit OFFSET :offset`,
		{ replacements: { ...filtro, limit, offset }, type: QueryTypes.SELECT }
	);
	res.json({ total: Number(total), data: linhas.map(comAlteracoes) });
}

// Texto literal dentro de um LIKE (%, _ e \ deixam de ser curinga)
const literalLike = (texto) => String(texto).replace(/[\\%_]/g, (c) => `\\${c}`);

/*
 * Histórico agrupado de um registro e das partes ligadas a ele (ex.: a operação da produção com as entradas,
 * os apontamentos e as pausas), numa lista só, em ordem de data e com paginação (?offset=&limit=).
 *
 * Não recebe nada da tela: quem chama monta as partes a partir do banco (ex.: GET /apontamento/:cod/historico).
 *   partes: [{ tabela, parte, comCodigo, ids: [códigos do registro], resumos: [trechos do resumo gravado pela auditoria] }]
 * Cada linha devolvida informa `parte` (rótulo da parte de onde veio). Os valores entram só como parâmetros da
 * consulta; a tabela passa pela mesma validação da consulta por registro. Segue a permissão do Log de usuário.
 */
async function historicoAgrupado(req, res, partes) {
	if (await semPermissao(req, res)) return;
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
	const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

	const valores = {};
	const condicoes = [];
	const casos = [];
	(partes || []).forEach((p, i) => {
		if (!p || !/^[a-z0-9_]{1,64}$/i.test(p.tabela || '')) return;
		const ids = [...new Set((p.ids || []).map((v) => String(v).trim()).filter(Boolean))];
		const resumos = [...new Set((p.resumos || []).map((v) => String(v)).filter(Boolean))];
		const ou = [];
		if (ids.length) { ou.push(`REGISTRO_ID IN (:ids${i})`); valores[`ids${i}`] = ids; }
		resumos.forEach((r, j) => { ou.push(`RESUMO LIKE :resumo${i}_${j}`); valores[`resumo${i}_${j}`] = `%${literalLike(r)}%`; });
		if (!ou.length) return;
		valores[`tabela${i}`] = p.tabela;
		valores[`parte${i}`] = String(p.parte || p.tabela);
		condicoes.push(`(TABELA = :tabela${i} AND (${ou.join(' OR ')}))`);
		casos.push(`WHEN :tabela${i} THEN :parte${i}`);
	});
	if (!condicoes.length) return res.json({ total: 0, data: [] });

	const where = `WHERE ${condicoes.join(' OR ')}`;
	const [{ total }] = await xlog.query(`SELECT COUNT(*) total FROM log_alteracao ${where}`, { replacements: valores, type: QueryTypes.SELECT });
	const linhas = await xlog.query(
		`SELECT ${CAMPOS}, CASE TABELA ${casos.join(' ')} END parte FROM log_alteracao ${where}
		  ORDER BY DATA_HORA DESC, ID DESC
		  LIMIT :limit OFFSET :offset`,
		{ replacements: { ...valores, limit, offset }, type: QueryTypes.SELECT }
	);
	// Partes com `comCodigo` mostram o código do registro ao lado do nome (ex.: "Apontamento 812")
	const comCodigo = new Set((partes || []).filter((p) => p && p.comCodigo).map((p) => p.tabela));
	res.json({
		total: Number(total),
		data: linhas.map((l) => ({ ...comAlteracoes(l), parte_codigo: comCodigo.has(l.tabela) ? l.registro_id : '' })),
	});
}

// Log de usuário (Parâmetros > Log de usuário): todas as alterações, com filtros
async function listagemGeral(req, res) {
	if (await semPermissao(req, res)) return;

	const q = req.query;
	const where = [];
	const valores = {};

	if (/^\d{4}-\d{2}-\d{2}$/.test(q.data_inicio || '')) { where.push('DATA_HORA >= :inicio'); valores.inicio = `${q.data_inicio} 00:00:00`; }
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.data_fim || '')) { where.push('DATA_HORA <= :fim'); valores.fim = `${q.data_fim} 23:59:59`; }
	if (parseInt(q.usuario_id, 10) > 0) { where.push('USUARIO_ID = :usuario'); valores.usuario = parseInt(q.usuario_id, 10); }
	if (/^[a-z0-9_]{1,64}$/i.test(q.tabela || '')) { where.push('TABELA = :tabela'); valores.tabela = q.tabela; }
	if (['I', 'A', 'E'].includes(q.acao)) { where.push('ACAO = :acao'); valores.acao = q.acao; }
	const texto = String(q.texto || '').trim();
	if (texto) {
		// Busca no resumo (cadastro, código, nome e campos alterados), no código do registro e nos valores alterados
		where.push('(RESUMO LIKE :texto OR REGISTRO_ID = :textoExato OR ALTERACOES LIKE :texto)');
		valores.texto = `%${texto}%`;
		valores.textoExato = texto;
	}
	const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';

	let order = 'DATA_HORA DESC, ID DESC';
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		if (pedida && ORDENACOES[pedida.campo]) {
			const direcao = String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
			order = `${ORDENACOES[pedida.campo]} ${direcao}, ID ${direcao}`;
		}
	} catch (e) { /* ordem inválida: usa a padrão */ }

	const pedido = parseInt(q.limit, 10);
	const limit = pedido === -1 ? LIMITE_EXPORTACAO : Math.min(Math.max(pedido || 25, 1), 500);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);

	const [{ total }] = await xlog.query(`SELECT COUNT(*) total FROM log_alteracao ${condicao}`, { replacements: valores, type: QueryTypes.SELECT });
	const linhas = await xlog.query(
		`SELECT ${CAMPOS} FROM log_alteracao ${condicao} ORDER BY ${order} LIMIT :limit OFFSET :offset`,
		{ replacements: { ...valores, limit, offset }, type: QueryTypes.SELECT }
	);
	res.json({ total: Number(total), data: linhas.map(comAlteracoes) });
}

module.exports.index = async function (req, res) {
	try {
		const tabela = String(req.query.tabela || '').trim();
		const registro = String(helper.verificarDecodificarPk(req.query.registro_id || '')).trim();

		if (registro) {
			if (!/^[a-z0-9_]{1,64}$/i.test(tabela)) return res.status(400).json({ message: 'Informe a tabela do registro.' });
			return await historicoDoRegistro(req, res, tabela, registro);
		}
		return await listagemGeral(req, res);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// Opções dos filtros da tela de log: cadastros e usuários que já têm registros
module.exports.filtros = async function (req, res) {
	try {
		if (await semPermissao(req, res)) return;
		const tabelas = await xlog.query('SELECT TABELA tabela, COUNT(*) qtd FROM log_alteracao GROUP BY TABELA ORDER BY TABELA', { type: QueryTypes.SELECT });
		const usuarios = await xlog.query(
			'SELECT USUARIO_ID usuario_id, MAX(APELIDO) apelido FROM log_alteracao GROUP BY USUARIO_ID ORDER BY apelido',
			{ type: QueryTypes.SELECT }
		);
		res.json({ tabelas, usuarios });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.historicoAgrupado = historicoAgrupado;
