const banco = require('../../services/enderecamento/banco');
const comum = require('../../services/enderecamento/comum');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { permitido } = require('../../middlewares/permissao_enderecamento');
const filtros = require('./enderecamento_area_filtros');

/*
 * Compras > Estoque > Áreas de endereçamento (principal.enderecamento_area). Decisões em docs/enderecamento/decisoes.md.
 * - A empresa da área é a do setor de estoque escolhido (decisão 3): a tela e o aplicativo podem mandar filial_id,
 *   mas ela precisa ser a do setor (senão 422).
 * - Descrição única por setor de estoque, sem diferenciar maiúsculas (decisão 5).
 * - Exclusão tudo ou nada: área com setores ou endereços não sai (409, decisão 6); o caminho é inativar, que não
 *   inativa os filhos (decisão 7, só avisa).
 * - O GET não confere permissão (aplicativo e buscas de outras telas); gravação com 1040.02/.03/.04.
 */

const PERMISSAO = { novo: '1040.02', alterar: '1040.03', excluir: '1040.04' };
const LOG = {
	tabela: 'enderecamento_area',
	entidade: 'Área de endereçamento',
	rotulos: { descricao: 'Descrição', setor_estoque: 'Setor de estoque', empresa: 'Empresa', exige_qtd_min_max: 'Exige mínimo e máximo', ativo: 'Situação' },
};
const ORDENACOES = {
	codigo: 'a.codigo', descricao: 'a.descricao', setor_nome: 'setor_nome', empresa_nome: 'empresa_nome', exige_qtd_min_max: 'a.exige_qtd_min_max',
	qtd_setores: 'qtd_setores', qtd_enderecos: 'qtd_enderecos', ativo: 'a.ativo',
};

const PRI = () => banco.PRI();
const FROM = () => `FROM ${PRI()}.enderecamento_area a
	LEFT JOIN ${PRI()}.setores se ON se.CODIGO = a.setor_id
	LEFT JOIN ${PRI()}.empresas emp ON emp.FILIAL = a.filial_id`;
const select = (nomeEmpresa) => `SELECT a.codigo, a.descricao, a.exige_qtd_min_max, a.filial_id, a.setor_id, a.ativo,
	TRIM(se.NOME) setor_nome, emp.RAZAO_SOCIAL empresa_razao_social, emp.NOME_FANTASIA empresa_nome_fantasia, ${comum.sqlNomeEmpresa(nomeEmpresa)} empresa_nome,
	${filtros.SQL.qtd_setores()} qtd_setores, ${filtros.SQL.qtd_enderecos()} qtd_enderecos`;

/** Linha no formato de sempre (empresa e setor como objetos, que o aplicativo lê) + os campos da grid. */
function formatar(l) {
	return {
		...l,
		codigo: Number(l.codigo),
		filial_id: l.filial_id === null ? null : Number(l.filial_id),
		setor_id: l.setor_id === null ? null : Number(l.setor_id),
		empresa: comum.empresa(l),
		empresa_nome: l.empresa_nome || (l.filial_id ? `Empresa ${l.filial_id}` : ''),
		setor: l.setor_id ? { codigo: Number(l.setor_id), nome: l.setor_nome || '' } : null,
		qtd_setores: Number(l.qtd_setores) || 0,
		qtd_enderecos: Number(l.qtd_enderecos) || 0,
	};
}

async function ler(codigo, transaction) {
	const nome = await comum.colunaNomeEmpresa();
	const [l] = await banco.consultar(`${select(nome)} ${FROM()} WHERE a.codigo = :codigo`, { codigo }, transaction);
	return l ? formatar(l) : null;
}

const paraLog = (a) => ({
	descricao: a.descricao, setor_estoque: a.setor_id ? `${a.setor_id} - ${a.setor_nome || ''}` : '', empresa: a.empresa_nome || '',
	exige_qtd_min_max: a.exige_qtd_min_max, ativo: a.ativo === 'N' ? 'Inativa' : 'Ativa',
});

/** GET /enderecamento_area */
module.exports.index = async function (req, res) {
	try {
		const q = req.query || {};
		const where = ['1 = 1'];
		const repl = {};
		const texto = String(q.texto || q.descricao || '').trim();
		if (texto) {
			repl.texto = comum.like(texto);
			where.push(/^\d{1,9}$/.test(texto) ? '(a.descricao LIKE :texto OR a.codigo = :cod)' : 'a.descricao LIKE :texto');
			if (/^\d{1,9}$/.test(texto)) repl.cod = Number(texto);
		}
		if (comum.codigo(q.codigo) > 0) { where.push('a.codigo = :codigo'); repl.codigo = comum.codigo(q.codigo); }
		const filial = comum.codigo(q.filial_id ?? q.filial ?? q.id_filial);
		if (filial > 0) { where.push('a.filial_id = :filial'); repl.filial = filial; }
		const setor = comum.codigo(q.setor_id ?? q.setor_estoque_id);
		if (setor > 0) { where.push('a.setor_id = :setor'); repl.setor = setor; }
		const ativo = comum.filtroAtivo(q);
		if (ativo) { where.push('a.ativo = :ativo'); repl.ativo = ativo; }
		const exige = comum.simNao(q.exige_qtd_min_max);
		if (exige) { where.push('a.exige_qtd_min_max = :exige'); repl.exige = exige; }
		try {
			const avancado = comum.condicaoAvancada(q, filtros.campos(), await filtros.permitido(req));
			if (avancado) where.push(avancado);
		} catch (erro) {
			if (erro instanceof comum.ErroFiltro) return comum.invalido(res, [erro.message]);
			throw erro;
		}
		const condicao = `${where.join(' AND ')}${await filiais.condicao(req, 'a.filial_id')}`;
		const [{ total }] = await banco.consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${condicao}`, repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		const catalogo = filtros.colunas();
		const extras = comum.colunasExtras(catalogo, q.colunas);
		const ordem = comum.ordem(q, ORDENACOES, extras, 'a.descricao ASC');
		const nome = await comum.colunaNomeEmpresa();
		const linhas = await banco.consultar(`${select(nome)}${comum.selectExtras(catalogo, extras)} ${FROM()} WHERE ${condicao} ORDER BY ${ordem}, a.codigo ASC${comum.paginacao(q)}`, repl);
		res.json({ total: Number(total), data: linhas.map(formatar) });
	} catch (erro) {
		comum.falha(res, erro, 'listar as áreas de endereçamento');
	}
};

/** GET /enderecamento_area/filtros */
module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/** GET /enderecamento_area/:id — área de empresa não liberada responde 404, como se não existisse. */
module.exports.show = async function (req, res) {
	try {
		const codigo = comum.codigo(req.params.id);
		const area = codigo > 0 ? await ler(codigo) : null;
		if (!area || !(await filiais.liberada(req, area.filial_id))) return comum.naoEncontrado(res, 'Área de endereçamento não encontrada.');
		res.json(area);
	} catch (erro) {
		comum.falha(res, erro, 'ler a área de endereçamento');
	}
};

/** Valida e monta os dados. atual = área gravada (alteração) ou null (inclusão). */
async function montar(body, atual, req) {
	const problemas = [];
	const descricao = String(body.descricao ?? (atual ? atual.descricao : '')).trim();
	const setorId = body.setor_id !== undefined ? comum.codigo(body.setor_id) : (atual ? atual.setor_id : null);
	const exige = comum.simNao(body.exige_qtd_min_max) || (atual ? atual.exige_qtd_min_max : 'N');
	const ativo = comum.simNao(body.ativo) || (atual ? atual.ativo : 'S');
	const dados = { descricao, setor_id: setorId, filial_id: null, exige_qtd_min_max: exige, ativo };

	if (!descricao) problemas.push('Informe a descrição da área');
	else if (descricao.length > 100) problemas.push('A descrição da área deve ter até 100 caracteres');

	if (!setorId) problemas.push('Informe o setor de estoque da área');
	else if (Number.isNaN(setorId)) problemas.push('Setor de estoque inválido');
	else {
		const [setor] = await banco.consultar(`SELECT CODIGO codigo, FILIAL filial, COALESCE(ATIVO, 'S') ativo, TRIM(NOME) nome FROM ${PRI()}.setores WHERE CODIGO = :setorId`, { setorId });
		const mudou = !atual || atual.setor_id !== setorId;
		if (!setor) problemas.push(`O setor de estoque ${setorId} não existe`);
		else {
			dados.filial_id = Number(setor.filial) || null;
			if (mudou && setor.ativo === 'N') problemas.push(`O setor de estoque ${setor.nome} está inativo`);
			if (!dados.filial_id) problemas.push(`O setor de estoque ${setor.nome} não tem empresa`);
			else if (mudou && !(await filiais.liberada(req, dados.filial_id))) problemas.push(`A empresa ${dados.filial_id} do setor de estoque não está liberada para você (Colaboradores > Liberação de filial)`);
			// A empresa vem do setor de estoque: o que a tela/aplicativo mandar precisa bater
			const informada = comum.codigo(body.filial_id ?? body.filial);
			if (informada !== null && dados.filial_id && informada !== dados.filial_id) {
				problemas.push(`A empresa informada (${Number.isNaN(informada) ? body.filial_id : informada}) não é a do setor de estoque ${setor.nome} (${dados.filial_id}): a empresa da área vem do setor de estoque`);
			}
			if (atual && mudou && atual.qtd_enderecos > 0) {
				problemas.push(`A área já tem ${atual.qtd_enderecos} endereço(s): o setor de estoque não pode ser trocado (crie outra área)`);
			}
		}
	}
	if (descricao && setorId > 0) {
		const [outra] = await banco.consultar(`SELECT codigo FROM ${PRI()}.enderecamento_area WHERE setor_id = :setorId AND UPPER(TRIM(descricao)) = UPPER(:descricao)${atual ? ' AND codigo <> :atual' : ''} LIMIT 1`,
			{ setorId, descricao, atual: atual ? atual.codigo : 0 });
		if (outra) problemas.push(`Já existe uma área "${descricao}" neste setor de estoque (código ${outra.codigo})`);
	}
	return { dados, problemas };
}

/** Avisos que não impedem a gravação (decisão 7: inativar a área não inativa os filhos). */
async function avisos(antes, depois) {
	const lista = [];
	if (antes && antes.ativo === 'S' && depois.ativo === 'N') {
		const [c] = await banco.consultar(`SELECT (SELECT COUNT(*) FROM ${PRI()}.enderecamento_setor WHERE area_id = :c AND ativo = 'S') setores,
			(SELECT COUNT(*) FROM ${PRI()}.enderecamento WHERE id_area = :c AND ativo = 1) enderecos`, { c: depois.codigo });
		if (c && (Number(c.setores) || Number(c.enderecos))) lista.push(`A área foi inativada; ${Number(c.setores)} setor(es) e ${Number(c.enderecos)} endereço(s) desta área continuam ativos.`);
	}
	if (depois.exige_qtd_min_max === 'S' && (!antes || antes.exige_qtd_min_max !== 'S')) {
		const [c] = await banco.consultar(`SELECT COUNT(*) qtd FROM ${PRI()}.vinculo_prod_enderecamento v JOIN ${PRI()}.enderecamento e ON e.codigo = v.enderecamento_id
			WHERE e.id_area = :c AND (v.qtd_minima <= 0 OR v.qtd_maxima <= 0)`, { c: depois.codigo });
		if (c && Number(c.qtd)) lista.push(`${Number(c.qtd)} produto(s) nos endereços desta área estão sem mínimo e máximo; eles serão pedidos quando o produto for alterado.`);
	}
	return lista;
}

/** POST /enderecamento_area (1040.02) */
module.exports.create = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.novo))) return;
	try {
		const { dados, problemas } = await montar(req.body || {}, null, req);
		if (problemas.length) return comum.invalido(res, problemas);
		const codigo = await banco.inserir(`INSERT INTO ${PRI()}.enderecamento_area (descricao, exige_qtd_min_max, filial_id, setor_id, ativo)
			VALUES (:descricao, :exige_qtd_min_max, :filial_id, :setor_id, :ativo)`, dados);
		const area = await ler(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(area), descricao: area.descricao });
		res.json({ success: true, data: area, avisos: await avisos(null, area) });
	} catch (erro) {
		comum.falha(res, erro, 'cadastrar a área de endereçamento');
	}
};

/** PUT /enderecamento_area/:id (1040.03) */
module.exports.update = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.alterar))) return;
	try {
		const codigo = comum.codigo(req.params.id);
		const atual = codigo > 0 ? await ler(codigo) : null;
		if (!atual || !(await filiais.liberada(req, atual.filial_id))) return comum.naoEncontrado(res, 'Área de endereçamento não encontrada.');
		const { dados, problemas } = await montar(req.body || {}, atual, req);
		if (problemas.length) return comum.invalido(res, problemas);
		await banco.transacao(async (t) => {
			await banco.executar(`UPDATE ${PRI()}.enderecamento_area SET descricao = :descricao, exige_qtd_min_max = :exige_qtd_min_max, filial_id = :filial_id,
				setor_id = :setor_id, ativo = :ativo WHERE codigo = :codigo`, { ...dados, codigo }, t);
			// Setor de estoque trocado (só sem endereços): os setores de endereçamento acompanham a empresa da área
			if (dados.filial_id !== atual.filial_id) {
				await banco.executar(`UPDATE ${PRI()}.enderecamento_setor SET filial_id = :filial_id WHERE area_id = :codigo`, { filial_id: dados.filial_id, codigo }, t);
			}
		});
		const depois = await ler(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: depois.descricao });
		res.json({ success: true, data: depois, avisos: await avisos(atual, depois) });
	} catch (erro) {
		comum.falha(res, erro, 'alterar a área de endereçamento');
	}
};

/** DELETE /enderecamento_area/:id (lista separada por vírgula; 1040.04) — tudo ou nada. */
module.exports.delete = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.excluir))) return;
	try {
		const areas = [];
		for (const codigo of comum.codigosDaUrl(req.params.id)) {
			const area = await ler(codigo);
			if (area && (await filiais.liberada(req, area.filial_id))) areas.push(area);
		}
		if (!areas.length) return comum.naoEncontrado(res, 'Área de endereçamento não encontrada.');
		const bloqueados = areas.filter((a) => a.qtd_setores > 0 || a.qtd_enderecos > 0)
			.map((a) => `${a.descricao} (${a.codigo}): ${[a.qtd_setores ? `${a.qtd_setores} setor(es) de endereçamento` : '', a.qtd_enderecos ? `${a.qtd_enderecos} endereço(s)` : ''].filter(Boolean).join(', ')}`);
		if (bloqueados.length) {
			return comum.erro(res, 409, `Nenhuma área foi excluída: área com setores ou endereços não pode ser excluída; inative a área. ${bloqueados.join('; ')}`, { bloqueados });
		}
		await banco.executar(`DELETE FROM ${PRI()}.enderecamento_area WHERE codigo IN (:codigos)`, { codigos: areas.map((a) => a.codigo) });
		for (const a of areas) await auditoria.registrar(req, { ...LOG, registroId: a.codigo, acao: 'E', antes: paraLog(a), descricao: a.descricao });
		res.json({ success: true, message: `${areas.length} área(s) excluída(s).` });
	} catch (erro) {
		comum.falha(res, erro, 'excluir a área de endereçamento');
	}
};

module.exports._interno = { montar, formatar, PERMISSAO };
