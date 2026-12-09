const banco = require('../../services/enderecamento/banco');
const comum = require('../../services/enderecamento/comum');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { permitido } = require('../../middlewares/permissao_enderecamento');
const filtros = require('./enderecamento_filtros');
const localProduto = require('../../services/enderecamento/local_produto');

/*
 * Compras > Estoque > Endereços (principal.enderecamento). Decisões em docs/enderecamento/decisoes.md.
 * - O endereço pertence a um setor de endereçamento e herda a área e a empresa dele (decisão 3): id_area/id_filial
 *   mandados diferentes do setor → 422. O aplicativo continua mandando os três.
 * - Nome único por empresa, sem diferenciar maiúsculas (decisão 5).
 * - Endereço com produtos ou pedidos de reposição não é excluído (409, tudo ou nada); o caminho é inativar.
 * - Inativo não aparece no leitor de QR Code (`codigo_qr`) nem na separação (decisão 7).
 * - Resposta no formato de sempre: id_filial, id_area e id_setor como objetos (o aplicativo lê assim), mais os campos
 *   planos para a grid (filial_codigo, area_descricao, setor_descricao, setor_estoque_nome, empresa_nome...).
 * - O GET não confere permissão (aplicativo e buscas); gravação com 1039.02/.03/.04.
 * - Renomear, ativar ou inativar endereço com produtos recalcula, na mesma transação, o local do produto
 *   (prod_setor.LOCAL_PRODUTO) desses produtos no setor de estoque da área (decisão 11, services/enderecamento/local_produto.js);
 *   produto que fica sem endereço ativo no setor e tinha o nome deste endereço como local fica com o local vazio.
 * - Etiquetas (decisão 14, etapa 4): POST /enderecamento/etiquetas com 1039.05, pelo configurador de etiquetas
 *   (origem ENDERECO, services/etiquetas); só ativos das empresas liberadas, até 500 por vez.
 */

const PERMISSAO = { novo: '1039.02', alterar: '1039.03', excluir: '1039.04', etiquetas: '1039.05' };
const SETAS = Object.keys(filtros.SETAS);
const LOG = {
	tabela: 'enderecamento',
	entidade: 'Endereço',
	rotulos: { nome: 'Endereço', setor: 'Setor de endereçamento', area: 'Área', empresa: 'Empresa', seta: 'Seta', ativo: 'Situação' },
};
const ORDENACOES = {
	codigo: 'e.codigo', nome: 'e.nome', setor_estoque_nome: 'setor_estoque_nome', empresa_nome: 'empresa_nome', seta: 'e.seta', ativo: 'e.ativo',
	area_descricao: 'area_descricao', setor_descricao: 'setor_descricao', qtd_produtos: 'qtd_produtos', reposicoes_pendentes: 'reposicoes_pendentes',
	exige_qtd_min_max: 'a.exige_qtd_min_max', data_cadastro: 'e.data_cadastro',
};

const PRI = () => banco.PRI();
const PUB = () => banco.PUB();
const FROM = () => `FROM ${PRI()}.enderecamento e
	LEFT JOIN ${PRI()}.enderecamento_area a ON a.codigo = e.id_area
	LEFT JOIN ${PRI()}.enderecamento_setor st ON st.codigo = e.id_setor
	LEFT JOIN ${PRI()}.setores se ON se.CODIGO = a.setor_id
	LEFT JOIN ${PRI()}.empresas emp ON emp.FILIAL = e.id_filial`;
const select = (nomeEmpresa) => `SELECT e.codigo, e.nome, e.seta, e.ativo, e.data_cadastro, e.id_filial filial_id, e.id_area area_id, e.id_setor setor_id,
	a.descricao area_descricao, a.ativo area_ativo, a.exige_qtd_min_max, a.filial_id area_filial_id, a.setor_id setor_estoque_id, TRIM(se.NOME) setor_estoque_nome,
	st.descricao setor_descricao, st.ativo setor_ativo, st.area_id setor_area_id, st.filial_id setor_filial_id,
	emp.RAZAO_SOCIAL empresa_razao_social, emp.NOME_FANTASIA empresa_nome_fantasia, ${comum.sqlNomeEmpresa(nomeEmpresa)} empresa_nome,
	${filtros.SQL.qtd_produtos()} qtd_produtos, ${filtros.SQL.reposicoes_pendentes()} reposicoes_pendentes`;

const num = (v) => (v === null || v === undefined ? null : Number(v));

function formatar(l) {
	const { filial_id, area_id, setor_id, ...resto } = l;
	const setorEstoque = num(l.setor_estoque_id);
	return {
		...resto,
		codigo: Number(l.codigo),
		ativo: Number(l.ativo) === 1,
		situacao: Number(l.ativo) === 1 ? 'S' : 'N',
		// Formato de sempre (objetos), lido pelo aplicativo
		id_filial: comum.empresa({ ...l, filial_id }),
		id_area: area_id && l.area_descricao !== null && l.area_descricao !== undefined ? {
			codigo: Number(area_id), descricao: l.area_descricao, ativo: l.area_ativo, exige_qtd_min_max: l.exige_qtd_min_max,
			filial_id: num(l.area_filial_id), setor_id: setorEstoque, setor: setorEstoque ? { codigo: setorEstoque, nome: l.setor_estoque_nome || '' } : null,
		} : null,
		id_setor: setor_id && l.setor_descricao !== null && l.setor_descricao !== undefined ? {
			codigo: Number(setor_id), descricao: l.setor_descricao, ativo: l.setor_ativo, area_id: num(l.setor_area_id), filial_id: num(l.setor_filial_id),
		} : null,
		// Campos planos (tela nova)
		filial_codigo: num(filial_id),
		area_codigo: num(area_id),
		setor_codigo: num(setor_id),
		setor_estoque_id: setorEstoque,
		empresa_nome: l.empresa_nome || (filial_id ? `Empresa ${filial_id}` : ''),
		qtd_produtos: Number(l.qtd_produtos) || 0,
		reposicoes_pendentes: Number(l.reposicoes_pendentes) || 0,
	};
}

async function ler(codigo, transaction) {
	const nome = await comum.colunaNomeEmpresa();
	const [l] = await banco.consultar(`${select(nome)} ${FROM()} WHERE e.codigo = :codigo`, { codigo }, transaction);
	return l ? formatar(l) : null;
}

const paraLog = (e) => ({
	nome: e.nome, setor: e.setor_codigo ? `${e.setor_codigo} - ${e.setor_descricao || ''}` : '', area: e.area_codigo ? `${e.area_codigo} - ${e.area_descricao || ''}` : '',
	empresa: e.empresa_nome || '', seta: e.seta ? filtros.SETAS[e.seta] || e.seta : '', ativo: e.ativo ? 'Ativo' : 'Inativo',
});

/** Condições da listagem a partir da querystring (os nomes antigos continuam valendo). */
function condicoesDaLista(q) {
	const where = ['1 = 1'];
	const repl = {};
	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = comum.like(texto);
		where.push(/^\d{1,9}$/.test(texto) ? '(e.nome LIKE :texto OR e.codigo = :cod)' : 'e.nome LIKE :texto');
		if (/^\d{1,9}$/.test(texto)) repl.cod = Number(texto);
	}
	// Leitor de QR Code: código exato (ou o nome exato, das etiquetas antigas), só endereço ativo
	const qr = String(q.codigo_qr || '').trim();
	if (qr) {
		repl.qr = qr;
		where.push(/^\d{1,9}$/.test(qr) ? '(e.codigo = :qrCodigo OR TRIM(e.nome) = :qr)' : 'TRIM(e.nome) = :qr', 'e.ativo = 1');
		if (/^\d{1,9}$/.test(qr)) repl.qrCodigo = Number(qr);
	}
	if (comum.codigo(q.codigo) > 0) { where.push('e.codigo = :codigo'); repl.codigo = comum.codigo(q.codigo); }
	const filial = comum.codigo(q.id_filial ?? q.filial_id ?? q.filial);
	if (filial > 0) { where.push('e.id_filial = :filial'); repl.filial = filial; }
	const area = comum.codigo(q.id_area ?? q.area_id);
	if (area > 0) { where.push('e.id_area = :area'); repl.area = area; }
	// id_setor = setor de endereçamento; setor_id (nome antigo) = setor de estoque, como antes
	const setor = comum.codigo(q.id_setor);
	if (setor > 0) { where.push('e.id_setor = :setor'); repl.setor = setor; }
	const setorEstoque = comum.codigo(q.setor_estoque_id ?? q.id_setor_estoque ?? q.setor_id);
	if (setorEstoque > 0) { where.push('a.setor_id = :setorEstoque'); repl.setorEstoque = setorEstoque; }
	const ativo = comum.filtroAtivo(q);
	if (ativo) where.push(ativo === 'S' ? 'e.ativo = 1' : 'e.ativo = 0');
	const produto = comum.codigo(q.produto_id);
	if (produto > 0) {
		where.push(`EXISTS (SELECT 1 FROM ${PRI()}.vinculo_prod_enderecamento v WHERE v.enderecamento_id = e.codigo AND v.produto_id = :produto)`);
		repl.produto = produto;
	}
	if (comum.simNao(q.reposicao_pendente) === 'S') where.push(`${filtros.SQL.reposicoes_pendentes()} > 0`);
	if (q.seta && SETAS.includes(String(q.seta).toUpperCase())) { where.push('e.seta = :seta'); repl.seta = String(q.seta).toUpperCase(); }
	return { where, repl };
}

/** GET /enderecamento */
module.exports.index = async function (req, res) {
	try {
		const q = req.query || {};
		const { where, repl } = condicoesDaLista(q);
		try {
			const avancado = comum.condicaoAvancada(q, filtros.campos(), await filtros.permitido(req));
			if (avancado) where.push(avancado);
		} catch (erro) {
			if (erro instanceof comum.ErroFiltro) return comum.invalido(res, [erro.message]);
			throw erro;
		}
		const condicao = `${where.join(' AND ')}${await filiais.condicao(req, 'e.id_filial')}`;
		const [{ total }] = await banco.consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${condicao}`, repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		const catalogo = filtros.colunas();
		const extras = comum.colunasExtras(catalogo, q.colunas);
		const ordem = comum.ordem(q, ORDENACOES, extras, 'e.nome ASC');
		const nome = await comum.colunaNomeEmpresa();
		const linhas = await banco.consultar(`${select(nome)}${comum.selectExtras(catalogo, extras)} ${FROM()} WHERE ${condicao} ORDER BY ${ordem}, e.codigo ASC${comum.paginacao(q)}`, repl);
		res.json({ total: Number(total), data: linhas.map(formatar) });
	} catch (erro) {
		comum.falha(res, erro, 'listar os endereços');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/** GET /enderecamento/:id — endereço de empresa não liberada responde 404. */
module.exports.show = async function (req, res) {
	try {
		const codigo = comum.codigo(req.params.id);
		const endereco = codigo > 0 ? await ler(codigo) : null;
		if (!endereco || !(await filiais.liberada(req, endereco.filial_codigo))) return comum.naoEncontrado(res, 'Endereço não encontrado.');
		res.json(endereco);
	} catch (erro) {
		comum.falha(res, erro, 'ler o endereço');
	}
};

/** ativo: true/1/'S'/'A' → 1; false/0/'N'/'I' → 0. */
function ativoDe(valor, padrao) {
	if (valor === true) return 1;
	if (valor === false) return 0;
	const sn = comum.simNao(valor);
	return sn ? (sn === 'S' ? 1 : 0) : padrao;
}

async function montar(body, atual, req) {
	const problemas = [];
	const nome = String(body.nome ?? (atual ? atual.nome : '')).trim();
	const setorId = body.id_setor !== undefined ? comum.codigo(body.id_setor) : (atual ? atual.setor_codigo : null);
	const seta = body.seta === undefined ? (atual ? atual.seta : null) : (body.seta === null || body.seta === '' ? null : String(body.seta).trim().toUpperCase());
	const dados = { nome, id_setor: setorId, id_area: null, id_filial: null, seta, ativo: ativoDe(body.ativo, atual ? (atual.ativo ? 1 : 0) : 1) };

	if (!nome) problemas.push('Informe o nome do endereço');
	else if (nome.length > 100) problemas.push('O nome do endereço deve ter até 100 caracteres');
	if (seta !== null && !SETAS.includes(seta)) problemas.push(`Seta inválida (use ${SETAS.join(', ')} ou deixe em branco)`);

	if (!setorId) problemas.push('Informe o setor de endereçamento');
	else if (Number.isNaN(setorId)) problemas.push('Setor de endereçamento inválido');
	else {
		const [setor] = await banco.consultar(`SELECT st.codigo, st.descricao, st.ativo, st.area_id, a.descricao area_descricao, a.ativo area_ativo, a.filial_id,
			a.setor_id setor_estoque_id, COALESCE(a.exige_qtd_min_max, 'N') exige
			FROM ${PRI()}.enderecamento_setor st LEFT JOIN ${PRI()}.enderecamento_area a ON a.codigo = st.area_id WHERE st.codigo = :setorId`, { setorId });
		const mudou = !atual || atual.setor_codigo !== setorId;
		if (!setor) problemas.push(`O setor de endereçamento ${setorId} não existe`);
		else if (!setor.area_id || setor.area_descricao === null || setor.area_descricao === undefined) problemas.push(`O setor ${setor.descricao} não tem área (confira o cadastro do setor)`);
		else {
			dados.id_area = Number(setor.area_id);
			dados.id_filial = setor.filial_id === null ? null : Number(setor.filial_id);
			if (mudou && setor.ativo === 'N') problemas.push(`O setor de endereçamento ${setor.descricao} está inativo`);
			if (mudou && setor.area_ativo === 'N') problemas.push(`A área ${setor.area_descricao} está inativa`);
			if (!dados.id_filial) problemas.push(`A área ${setor.area_descricao} não tem empresa (confira o setor de estoque da área)`);
			else if (mudou && !(await filiais.liberada(req, dados.id_filial))) problemas.push(`A empresa ${dados.id_filial} da área não está liberada para você (Colaboradores > Liberação de filial)`);
			// A área e a empresa vêm do setor: o que a tela/aplicativo mandar precisa bater
			const area = comum.codigo(body.id_area);
			if (area !== null && area !== dados.id_area) problemas.push(`A área informada (${Number.isNaN(area) ? body.id_area : area}) não é a do setor ${setor.descricao} (área ${setor.area_descricao}): escolha um setor desta área`);
			const filial = comum.codigo(body.id_filial);
			if (filial !== null && dados.id_filial && filial !== dados.id_filial) problemas.push(`A empresa informada (${Number.isNaN(filial) ? body.id_filial : filial}) não é a da área ${setor.area_descricao} (${dados.id_filial})`);
			// Com produtos, muda de área só dentro do mesmo setor de estoque e da mesma empresa (ex.: Pega → Excedente):
			// a escolha do endereço e o local do produto são por setor de estoque e não mudam. Área que exige mínimo e
			// máximo: todos os produtos do endereço precisam ter os dois preenchidos.
			if (atual && atual.area_codigo !== dados.id_area && atual.qtd_produtos > 0) {
				const setorEstoque = setor.setor_estoque_id === null ? null : Number(setor.setor_estoque_id);
				if (!setorEstoque || setorEstoque !== atual.setor_estoque_id || dados.id_filial !== atual.filial_codigo) {
					problemas.push(`O endereço tem ${atual.qtd_produtos} produto(s) vinculado(s): só pode mudar para uma área do mesmo setor de estoque e da mesma empresa (retire os produtos ou crie outro endereço)`);
				} else if (setor.exige === 'S') {
					const sem = await banco.consultar(`SELECT v.produto_id, p.DESCRICAO descricao FROM ${PRI()}.vinculo_prod_enderecamento v
						LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = v.produto_id
						WHERE v.enderecamento_id = :codigo AND NOT (v.qtd_minima > 0 AND v.qtd_maxima > 0) ORDER BY p.DESCRICAO, v.produto_id`, { codigo: atual.codigo });
					for (const l of sem) {
						problemas.push(`Produto ${l.produto_id}${l.descricao ? ` - ${String(l.descricao).trim()}` : ''}: a área ${String(setor.area_descricao).trim()} exige quantidade mínima e máxima (preencha nos produtos do endereço antes de mudar de área)`);
					}
				}
			}
		}
	}
	if (nome && dados.id_filial) {
		const [outro] = await banco.consultar(`SELECT codigo FROM ${PRI()}.enderecamento WHERE id_filial = :filial AND UPPER(TRIM(nome)) = UPPER(:nome)${atual ? ' AND codigo <> :atual' : ''} LIMIT 1`,
			{ filial: dados.id_filial, nome, atual: atual ? atual.codigo : 0 });
		if (outro) problemas.push(`Já existe o endereço "${nome}" nesta empresa (código ${outro.codigo})`);
	}
	return { dados, problemas };
}

/** POST /enderecamento (1039.02) */
module.exports.create = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.novo))) return;
	try {
		const { dados, problemas } = await montar(req.body || {}, null, req);
		if (problemas.length) return comum.invalido(res, problemas);
		const codigo = await banco.inserir(`INSERT INTO ${PRI()}.enderecamento (id_filial, nome, id_area, id_setor, seta, ativo, data_cadastro)
			VALUES (:id_filial, :nome, :id_area, :id_setor, :seta, :ativo, NOW())`, dados);
		const endereco = await ler(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(endereco), descricao: endereco.nome });
		res.json({ success: true, data: endereco });
	} catch (erro) {
		if (erro && erro.original && erro.original.code === 'ER_DUP_ENTRY') return comum.invalido(res, ['Já existe um endereço com este nome nesta empresa']);
		comum.falha(res, erro, 'cadastrar o endereço');
	}
};

/** PUT /enderecamento/:id (1039.03) */
module.exports.update = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.alterar))) return;
	try {
		const codigo = comum.codigo(req.params.id);
		const atual = codigo > 0 ? await ler(codigo) : null;
		if (!atual || !(await filiais.liberada(req, atual.filial_codigo))) return comum.naoEncontrado(res, 'Endereço não encontrado.');
		const { dados, problemas } = await montar(req.body || {}, atual, req);
		if (problemas.length) return comum.invalido(res, problemas);
		const recalcularLocal = atual.qtd_produtos > 0 && atual.setor_estoque_id && (dados.nome !== String(atual.nome || '').trim() || dados.ativo !== (atual.ativo ? 1 : 0));
		await banco.transacao(async (t) => {
			await banco.executar(`UPDATE ${PRI()}.enderecamento SET id_filial = :id_filial, nome = :nome, id_area = :id_area, id_setor = :id_setor, seta = :seta, ativo = :ativo
				WHERE codigo = :codigo`, { ...dados, codigo }, t);
			if (recalcularLocal) {
				const produtos = (await banco.consultar(`SELECT produto_id FROM ${PRI()}.vinculo_prod_enderecamento WHERE enderecamento_id = :codigo`, { codigo }, t)).map((l) => Number(l.produto_id));
				// Nome antigo e novo: inativado (ou renomeado e inativado), o local que era este endereço fica vazio
				await localProduto.atualizarPeloEndereco({ setor: atual.setor_estoque_id, produtos, usuario: req.userId, saiu: [atual.nome, dados.nome] }, { transaction: t });
			}
		});
		const depois = await ler(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: paraLog(depois), descricao: depois.nome });
		res.json({ success: true, data: depois });
	} catch (erro) {
		if (erro && erro.original && erro.original.code === 'ER_DUP_ENTRY') return comum.invalido(res, ['Já existe um endereço com este nome nesta empresa']);
		comum.falha(res, erro, 'alterar o endereço');
	}
};

/** DELETE /enderecamento/:id (lista separada por vírgula; 1039.04) — tudo ou nada. */
module.exports.delete = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.excluir))) return;
	try {
		const enderecos = [];
		for (const codigo of comum.codigosDaUrl(req.params.id)) {
			const e = await ler(codigo);
			if (e && (await filiais.liberada(req, e.filial_codigo))) enderecos.push(e);
		}
		if (!enderecos.length) return comum.naoEncontrado(res, 'Endereço não encontrado.');
		// Pedidos de reposição (inclusive os finalizados: são o histórico do endereço) também impedem
		const reposicoes = {};
		for (const l of await banco.consultar(`SELECT enderecamento_id e, COUNT(*) qtd FROM ${PRI()}.vinculo_prod_ender_requisicao WHERE enderecamento_id IN (:c) GROUP BY enderecamento_id`,
			{ c: enderecos.map((e) => e.codigo) })) reposicoes[Number(l.e)] = Number(l.qtd);
		const bloqueados = enderecos.filter((e) => e.qtd_produtos > 0 || reposicoes[e.codigo])
			.map((e) => `${e.nome} (${e.codigo}): ${[e.qtd_produtos ? `${e.qtd_produtos} produto(s) vinculado(s)` : '', reposicoes[e.codigo] ? `${reposicoes[e.codigo]} pedido(s) de reposição` : ''].filter(Boolean).join(', ')}`);
		if (bloqueados.length) {
			return comum.erro(res, 409, `Nenhum endereço foi excluído: endereço com produtos ou pedidos de reposição não pode ser excluído; inative o endereço. ${bloqueados.join('; ')}`, { bloqueados });
		}
		await banco.executar(`DELETE FROM ${PRI()}.enderecamento WHERE codigo IN (:codigos)`, { codigos: enderecos.map((e) => e.codigo) });
		for (const e of enderecos) await auditoria.registrar(req, { ...LOG, registroId: e.codigo, acao: 'E', antes: paraLog(e), descricao: e.nome });
		res.json({ success: true, message: `${enderecos.length} endereço(s) excluído(s).` });
	} catch (erro) {
		comum.falha(res, erro, 'excluir o endereço');
	}
};

// ------------------------------------------------------------------ etiquetas (decisão 14)
const LIMITE_ETIQUETAS = 500;
// Ordem da grid aceita na impressão pelos filtros (só colunas da consulta, sem as contagens)
const ORDEM_ETIQUETAS = {
	codigo: 'e.codigo', nome: 'e.nome', seta: 'e.seta', ativo: 'e.ativo', data_cadastro: 'e.data_cadastro',
	area_descricao: 'a.descricao', setor_descricao: 'st.descricao', setor_estoque_nome: 'se.NOME', empresa_nome: 'e.id_filial',
};
const plural = (n, um, varios) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;

/** Códigos a imprimir: os selecionados (na ordem do nome) ou os ativos dos filtros da listagem. */
async function codigosParaEtiquetas(req, corpo) {
	const avisos = [];
	const lista = Array.isArray(corpo.codigos) ? corpo.codigos : String(corpo.codigos ?? '').split(',');
	const selecionados = [...new Set(lista.map((v) => comum.codigo(v)).filter((v) => v > 0))];
	if (selecionados.length) {
		if (selecionados.length > LIMITE_ETIQUETAS) return { problema: `Selecione no máximo ${LIMITE_ETIQUETAS} endereços por vez (${selecionados.length} selecionados)` };
		// Os que não aparecem (outra empresa ou excluídos) vão no fim: a geração responde 404 com eles
		const ordenados = (await banco.consultar(`SELECT e.codigo FROM ${PRI()}.enderecamento e WHERE e.codigo IN (:codigos)${await filiais.condicao(req, 'e.id_filial')}
			ORDER BY e.nome, e.codigo`, { codigos: selecionados })).map((l) => Number(l.codigo));
		return { codigos: [...ordenados, ...selecionados.filter((c) => !ordenados.includes(c))], avisos };
	}
	// Sem seleção: os filtros da listagem (inclusive o avançado); inativos ficam de fora com aviso
	const q = corpo.filtros && typeof corpo.filtros === 'object' ? corpo.filtros : {};
	const { where, repl } = condicoesDaLista(q);
	const avancado = comum.condicaoAvancada(q, filtros.campos(), await filtros.permitido(req));
	if (avancado) where.push(avancado);
	const condicao = `${where.join(' AND ')}${await filiais.condicao(req, 'e.id_filial')}`;
	const [c = {}] = await banco.consultar(`SELECT COALESCE(SUM(e.ativo = 1), 0) ativos, COALESCE(SUM(e.ativo <> 1), 0) inativos ${FROM()} WHERE ${condicao}`, repl);
	const ativos = Number(c.ativos) || 0;
	const inativos = Number(c.inativos) || 0;
	if (!ativos) {
		return { problema: inativos ? `Nenhum endereço ativo nos filtros aplicados (${plural(inativos, 'inativo', 'inativos')}): endereço inativo não tem etiqueta` : 'Nenhum endereço nos filtros aplicados' };
	}
	if (ativos > LIMITE_ETIQUETAS) {
		return { problema: `Os filtros trazem ${plural(ativos, 'endereço ativo', 'endereços ativos')}: imprima no máximo ${LIMITE_ETIQUETAS} por vez (filtre por área ou setor, ou marque os endereços na grid)` };
	}
	const ordem = comum.ordem(q, ORDEM_ETIQUETAS, [], 'e.nome ASC');
	const codigos = (await banco.consultar(`SELECT e.codigo ${FROM()} WHERE ${condicao} AND e.ativo = 1 ORDER BY ${ordem}, e.codigo ASC LIMIT ${LIMITE_ETIQUETAS}`, repl)).map((l) => Number(l.codigo));
	if (inativos) avisos.push(`${plural(inativos, 'endereço inativo dos filtros não foi impresso', 'endereços inativos dos filtros não foram impressos')}.`);
	return { codigos, avisos };
}

/**
 * POST /enderecamento/etiquetas (1039.05) — etiquetas dos endereços pelo configurador de etiquetas (origem ENDERECO).
 * corpo: { modelo_id (sem ele: o modelo padrão de endereço), codigos: [..] ou '1,2' (marcados na grid) ou, sem eles,
 * filtros: { ...os da listagem, avancado, ordem }, copias, posicao_inicial, extras: { texto1..3 }, simular }.
 * Só endereços das empresas liberadas (outra empresa: 404) e ativos (os inativos ficam de fora, com aviso; todos
 * inativos: 422). Até 500 por vez. Resposta: o PDF com os cabeçalhos X-Etiquetas-* (como /etiquetas/gerar) ou, com
 * simular, { total, paginas, enderecos, avisos, modelo }. Cada emissão fica no histórico das etiquetas (etiqueta_emissao).
 */
module.exports.etiquetas = async function (req, res) {
	if (!(await permitido(req, res, PERMISSAO.etiquetas))) return;
	try {
		const corpo = req.body || {};
		const escolha = await codigosParaEtiquetas(req, corpo);
		if (escolha.problema) return comum.invalido(res, [escolha.problema]);
		if (!escolha.codigos.length) return comum.invalido(res, ['Escolha ao menos um endereço']);
		// Carregados aqui (o módulo de etiquetas usa os bancos público e xlog e o PDF)
		const geracao = require('../../services/etiquetas/geracao');
		const { enviarPdf, apelido } = require('../geral/etiquetas')._internos;
		const r = await geracao.gerar(req, {
			modelo_id: corpo.modelo_id, origem: 'ENDERECO', registros: escolha.codigos.map((id) => ({ id })), copias: corpo.copias,
			posicao_inicial: corpo.posicao_inicial, extras: corpo.extras, simular: corpo.simular,
		}, { usuario: await apelido(req) });
		const avisos = [...escolha.avisos, ...(r.avisos || [])];
		if (r.simulado) {
			return res.json({ total: r.total, paginas: r.paginas, enderecos: Object.keys(r.por_documento || {}).length, avisos, modelo: { id: r.modelo.id, nome: r.modelo.nome } });
		}
		enviarPdf(res, { ...r, avisos }, `etiquetas-enderecos-${r.geracao}.pdf`);
	} catch (erro) {
		if (erro instanceof comum.ErroFiltro) return comum.invalido(res, [erro.message]);
		if (erro && erro.status) return comum.erro(res, erro.status, erro.message, erro.faltam ? { faltam: erro.faltam } : {});
		comum.falha(res, erro, 'gerar as etiquetas dos endereços');
	}
};

module.exports._interno = { montar, formatar, ler, PERMISSAO, LIMITE_ETIQUETAS };
