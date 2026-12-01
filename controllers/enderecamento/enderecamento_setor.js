const banco = require('../../services/enderecamento/banco');
const comum = require('../../services/enderecamento/comum');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { permitido } = require('../../middlewares/permissao_enderecamento');
const filtros = require('./enderecamento_setor_filtros');

/*
 * Compras > Estoque > Setores de endereçamento (principal.enderecamento_setor). Decisões em docs/enderecamento/decisoes.md.
 * - O setor pertence a uma área e herda a empresa dela (decisão 3): filial_id mandado diferente → 422.
 * - Descrição única por área, sem diferenciar maiúsculas (decisão 5).
 * - Setor com endereços não é excluído (409, tudo ou nada); inativar não inativa os endereços (decisão 7, só avisa).
 * - O GET não confere permissão (aplicativo e buscas); gravação com 1041.02/.03/.04.
 */

const PERMISSAO = { novo: '1041.02', alterar: '1041.03', excluir: '1041.04' };
const LOG = {
	tabela: 'enderecamento_setor',
	entidade: 'Setor de endereçamento',
	rotulos: { descricao: 'Descrição', area: 'Área', empresa: 'Empresa', ativo: 'Situação' },
};
const ORDENACOES = {
	codigo: 'st.codigo', descricao: 'st.descricao', area_descricao: 'area_descricao', setor_estoque_nome: 'setor_estoque_nome',
	empresa_nome: 'empresa_nome', qtd_enderecos: 'qtd_enderecos', ativo: 'st.ativo',
};

const PRI = () => banco.PRI();
const FROM = () => `FROM ${PRI()}.enderecamento_setor st
	LEFT JOIN ${PRI()}.enderecamento_area a ON a.codigo = st.area_id
	LEFT JOIN ${PRI()}.setores se ON se.CODIGO = a.setor_id
	LEFT JOIN ${PRI()}.empresas emp ON emp.FILIAL = st.filial_id`;
const select = (nomeEmpresa) => `SELECT st.codigo, st.descricao, st.area_id, st.filial_id, st.ativo,
	a.descricao area_descricao, a.ativo area_ativo, a.exige_qtd_min_max, a.filial_id area_filial_id, a.setor_id setor_estoque_id, TRIM(se.NOME) setor_estoque_nome,
	emp.RAZAO_SOCIAL empresa_razao_social, emp.NOME_FANTASIA empresa_nome_fantasia, ${comum.sqlNomeEmpresa(nomeEmpresa)} empresa_nome,
	${filtros.SQL.qtd_enderecos()} qtd_enderecos`;

/** Linha no formato de sempre (área e empresa como objetos, que o aplicativo lê) + os campos da grid. */
function formatar(l) {
	const empresa = comum.empresa(l);
	return {
		...l,
		codigo: Number(l.codigo),
		area_id: l.area_id === null ? null : Number(l.area_id),
		filial_id: l.filial_id === null ? null : Number(l.filial_id),
		setor_estoque_id: l.setor_estoque_id === null || l.setor_estoque_id === undefined ? null : Number(l.setor_estoque_id),
		empresa,
		empresa_nome: l.empresa_nome || (l.filial_id ? `Empresa ${l.filial_id}` : ''),
		area: l.area_id && l.area_descricao !== null && l.area_descricao !== undefined ? {
			codigo: Number(l.area_id), descricao: l.area_descricao, ativo: l.area_ativo, exige_qtd_min_max: l.exige_qtd_min_max,
			filial_id: l.area_filial_id === null ? null : Number(l.area_filial_id), setor_id: l.setor_estoque_id === null ? null : Number(l.setor_estoque_id), empresa,
		} : null,
		qtd_enderecos: Number(l.qtd_enderecos) || 0,
	};
}

async function ler(codigo, transaction) {
	const nome = await comum.colunaNomeEmpresa();
	const [l] = await banco.consultar(`${select(nome)} ${FROM()} WHERE st.codigo = :codigo`, { codigo }, transaction);
	return l ? formatar(l) : null;
}

const paraLog = (s) => ({ descricao: s.descricao, area: s.area_id ? `${s.area_id} - ${s.area_descricao || ''}` : '', empresa: s.empresa_nome || '', ativo: s.ativo === 'N' ? 'Inativo' : 'Ativo' });

/** GET /enderecamento_setor */
module.exports.index = async function (req, res) {
	try {
		const q = req.query || {};
		const where = ['1 = 1'];
		const repl = {};
		const texto = String(q.texto || q.descricao || '').trim();
		if (texto) {
			repl.texto = comum.like(texto);
			where.push(/^\d{1,9}$/.test(texto) ? '(st.descricao LIKE :texto OR st.codigo = :cod)' : 'st.descricao LIKE :texto');
			if (/^\d{1,9}$/.test(texto)) repl.cod = Number(texto);
		}
		if (comum.codigo(q.codigo) > 0) { where.push('st.codigo = :codigo'); repl.codigo = comum.codigo(q.codigo); }
		const area = comum.codigo(q.area_id ?? q.id_area);
		if (area > 0) { where.push('st.area_id = :area'); repl.area = area; }
		const filial = comum.codigo(q.filial_id ?? q.filial ?? q.id_filial);
		if (filial > 0) { where.push('st.filial_id = :filial'); repl.filial = filial; }
		const setorEstoque = comum.codigo(q.setor_estoque_id ?? q.setor_id);
		if (setorEstoque > 0) { where.push('a.setor_id = :setorEstoque'); repl.setorEstoque = setorEstoque; }
		const ativo = comum.filtroAtivo(q);
		if (ativo) { where.push('st.ativo = :ativo'); repl.ativo = ativo; }
		try {
			const avancado = comum.condicaoAvancada(q, filtros.campos(), await filtros.permitido(req));
			if (avancado) where.push(avancado);
		} catch (erro) {
			if (erro instanceof comum.ErroFiltro) return comum.invalido(res, [erro.message]);
			throw erro;
		}
		const condicao = `${where.join(' AND ')}${await filiais.condicao(req, 'st.filial_id')}`;
		const [{ total }] = await banco.consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${condicao}`, repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		const catalogo = filtros.colunas();
		const extras = comum.colunasExtras(catalogo, q.colunas);
		const ordem = comum.ordem(q, ORDENACOES, extras, 'a.descricao ASC, st.descricao ASC');
		const nome = await comum.colunaNomeEmpresa();
		const linhas = await banco.consultar(`${select(nome)}${comum.selectExtras(catalogo, extras)} ${FROM()} WHERE ${condicao} ORDER BY ${ordem}, st.codigo ASC${comum.paginacao(q)}`, repl);
		res.json({ total: Number(total), data: linhas.map(formatar) });
	} catch (erro) {
		comum.falha(res, erro, 'listar os setores de endereçamento');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/** GET /enderecamento_setor/:id — setor de empresa não liberada responde 404. */
module.exports.show = async function (req, res) {
	try {
		const codigo = comum.codigo(req.params.id);
		const setor = codigo > 0 ? await ler(codigo) : null;
		if (!setor || !(await filiais.liberada(req, setor.filial_id))) return comum.naoEncontrado(res, 'Setor de endereçamento não encontrado.');
		res.json(setor);
	} catch (erro) {
		comum.falha(res, erro, 'ler o setor de endereçamento');
	}
};

async function montar(body, atual, req) {
	const problemas = [];
	const descricao = String(body.descricao ?? (atual ? atual.descricao : '')).trim();
	const areaId = body.area_id !== undefined ? comum.codigo(body.area_id) : (atual ? atual.area_id : null);
	const ativo = comum.simNao(body.ativo) || (atual ? atual.ativo : 'S');
	const dados = { descricao, area_id: areaId, filial_id: null, ativo };

	if (!descricao) problemas.push('Informe a descrição do setor');
	else if (descricao.length > 100) problemas.push('A descrição do setor deve ter até 100 caracteres');

	if (!areaId) problemas.push('Informe a área do setor');
	else if (Number.isNaN(areaId)) problemas.push('Área inválida');
	else {
		const [area] = await banco.consultar(`SELECT codigo, descricao, filial_id, ativo FROM ${PRI()}.enderecamento_area WHERE codigo = :areaId`, { areaId });
		const mudou = !atual || atual.area_id !== areaId;
		if (!area) problemas.push(`A área ${areaId} não existe`);
		else {
			dados.filial_id = area.filial_id === null ? null : Number(area.filial_id);
			if (mudou && area.ativo === 'N') problemas.push(`A área ${area.descricao} está inativa`);
			if (!dados.filial_id) problemas.push(`A área ${area.descricao} não tem empresa (confira o setor de estoque da área)`);
			else if (mudou && !(await filiais.liberada(req, dados.filial_id))) problemas.push(`A empresa ${dados.filial_id} da área não está liberada para você (Colaboradores > Liberação de filial)`);
			const informada = comum.codigo(body.filial_id ?? body.filial);
			if (informada !== null && dados.filial_id && informada !== dados.filial_id) {
				problemas.push(`A empresa informada (${Number.isNaN(informada) ? body.filial_id : informada}) não é a da área ${area.descricao} (${dados.filial_id}): a empresa do setor vem da área`);
			}
			if (atual && mudou && atual.qtd_enderecos > 0) problemas.push(`O setor já tem ${atual.qtd_enderecos} endereço(s): a área não pode ser trocada (crie outro setor)`);
		}
	}
	if (descricao && areaId > 0) {
		const [outro] = await banco.consultar(`SELECT codigo FROM ${PRI()}.enderecamento_setor WHERE area_id = :areaId AND UPPER(TRIM(descricao)) = UPPER(:descricao)${atual ? ' AND codigo <> :atual' : ''} LIMIT 1`,
			{ areaId, descricao, atual: atual ? atual.codigo : 0 });
		if (outro) problemas.push(`Já existe um setor "${descricao}" nesta área (código ${outro.codigo})`);
	}
	return { dados, problemas };
}

async function avisos(antes, depois) {
	if (!(antes && antes.ativo === 'S' && depois.ativo === 'N')) return [];
	const [c] = await banco.consultar(`SELECT COUNT(*) qtd FROM ${PRI()}.enderecamento WHERE id_setor = :c AND ativo = 1`, { c: depois.codigo });
	return c && Number(c.qtd) ? [`O setor foi inativado; ${Number(c.qtd)} endereço(s) deste setor continuam ativos.`] : [];
}

/** POST /enderecamento_setor (1041.02) */
module.exports.create = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.novo))) return;
	try {
		const { dados, problemas } = await montar(req.body || {}, null, req);
		if (problemas.length) return comum.invalido(res, problemas);
		const codigo = await banco.inserir(`INSERT INTO ${PRI()}.enderecamento_setor (descricao, area_id, filial_id, ativo) VALUES (:descricao, :area_id, :filial_id, :ativo)`, dados);
		const setor = await ler(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(setor), descricao: setor.descricao });
		res.json({ success: true, data: setor, avisos: [] });
	} catch (erro) {
		comum.falha(res, erro, 'cadastrar o setor de endereçamento');
	}
};

/** PUT /enderecamento_setor/:id (1041.03) */
module.exports.update = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.alterar))) return;
	try {
		const codigo = comum.codigo(req.params.id);
		const atual = codigo > 0 ? await ler(codigo) : null;
		if (!atual || !(await filiais.liberada(req, atual.filial_id))) return comum.naoEncontrado(res, 'Setor de endereçamento não encontrado.');
		const { dados, problemas } = await montar(req.body || {}, atual, req);
		if (problemas.length) return comum.invalido(res, problemas);
		await banco.executar(`UPDATE ${PRI()}.enderecamento_setor SET descricao = :descricao, area_id = :area_id, filial_id = :filial_id, ativo = :ativo WHERE codigo = :codigo`, { ...dados, codigo });
		const depois = await ler(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: depois.descricao });
		res.json({ success: true, data: depois, avisos: await avisos(atual, depois) });
	} catch (erro) {
		comum.falha(res, erro, 'alterar o setor de endereçamento');
	}
};

/** DELETE /enderecamento_setor/:id (lista separada por vírgula; 1041.04) — tudo ou nada. */
module.exports.delete = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.excluir))) return;
	try {
		const setores = [];
		for (const codigo of comum.codigosDaUrl(req.params.id)) {
			const setor = await ler(codigo);
			if (setor && (await filiais.liberada(req, setor.filial_id))) setores.push(setor);
		}
		if (!setores.length) return comum.naoEncontrado(res, 'Setor de endereçamento não encontrado.');
		const bloqueados = setores.filter((s) => s.qtd_enderecos > 0).map((s) => `${s.descricao} (${s.codigo}): ${s.qtd_enderecos} endereço(s)`);
		if (bloqueados.length) {
			return comum.erro(res, 409, `Nenhum setor foi excluído: setor com endereços não pode ser excluído; inative o setor. ${bloqueados.join('; ')}`, { bloqueados });
		}
		await banco.executar(`DELETE FROM ${PRI()}.enderecamento_setor WHERE codigo IN (:codigos)`, { codigos: setores.map((s) => s.codigo) });
		for (const s of setores) await auditoria.registrar(req, { ...LOG, registroId: s.codigo, acao: 'E', antes: paraLog(s), descricao: s.descricao });
		res.json({ success: true, message: `${setores.length} setor(es) excluído(s).` });
	} catch (erro) {
		comum.falha(res, erro, 'excluir o setor de endereçamento');
	}
};

module.exports._interno = { montar, formatar, PERMISSAO };
