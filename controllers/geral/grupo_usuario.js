const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const GrupoUsuario = require('../../models/geral/grupo_usuario');
const PermissoesGrupoUsuario = require('../../models/vendas/permissoes_grupo_usuario');
const PermissoesFuncoes = require('../../models/vendas/permissoes_funcoes');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const listagem = require('../../utils/listagem_cadastro');
const filtrosGrupo = require('./grupo_usuario_filtros');
const Permissoes = require('../../models/vendas/permissoes');
const PermissoesLog = require('../../models/vendas/permissoes_log');

// Cadastros > Colaboradores > Configurar Permissões > 407 - Grupos de Usuários
const PERMISSAO_NOVO = '407.02';
const PERMISSAO_ALTERAR = '407.03';
const PERMISSAO_EXCLUIR = '407.04';
const PERMISSAO_PERMISSOES = '407.06';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 407 - Grupos de Usuários';

const PUBLICO = bancoEmpresa.banco('publico');
const ORDENACOES = {
	codigo: 'codigo', descricao: 'descricao', ativo: 'ativo', data_cadastro: 'data_cadastro',
	qtd_permissoes: Sequelize.literal('`qtd_permissoes`'), qtd_colaboradores: Sequelize.literal('`qtd_colaboradores`'),
};
// Quantidades exibidas na listagem
const QTD_PERMISSOES = Sequelize.literal('(SELECT COUNT(*) FROM permissoes_grupo_usuario p WHERE p.GRUPO_USUARIO_ID = grupo_usuario.ID)');
const QTD_COLABORADORES = () => Sequelize.literal(`(SELECT COUNT(*) FROM ${PUBLICO}.cad_vend v WHERE v.GRUPO_USUARIO_ID = grupo_usuario.ID)`);

// Auditoria (xlog.log_alteracao). Cada permissão vira um campo "Permissão 002.01 ..." com Sim/Não,
// para o log mostrar exatamente o que foi concedido ou retirado.
const LOG = {
	tabela: 'grupo_usuario',
	entidade: 'Grupo de usuários',
	rotulos: { descricao: 'Descrição', ativo: 'Situação' },
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

async function nomesDasPermissoes(codigos) {
	if (!codigos.length) return {};
	const funcoes = await PermissoesFuncoes.findAll({ where: { item_idx: { [Op.in]: codigos } }, raw: true });
	const nomes = {};
	funcoes.forEach((f) => { nomes[f.item_idx] = `${f.item_nome}: ${f.item}`; });
	return nomes;
}

// Registro e permissões no formato do log; as de "comparar" que o grupo não tem ficam como Não
function paraLog(grupo, permissoes, comparar = []) {
	const dados = { descricao: grupo.descricao, ativo: grupo.ativo === 'S' ? 'Ativo' : 'Inativo' };
	comparar.forEach((codigo) => { dados[`permissao_${codigo}`] = 'N'; });
	permissoes.forEach((codigo) => { dados[`permissao_${codigo}`] = 'S'; });
	return dados;
}

async function rotulosDoLog(...listas) {
	const codigos = [...new Set(listas.flat())];
	const nomes = await nomesDasPermissoes(codigos);
	const rotulos = { ...LOG.rotulos };
	codigos.forEach((codigo) => { rotulos[`permissao_${codigo}`] = `Permissão ${codigo}${nomes[codigo] ? ' (' + nomes[codigo] + ')' : ''}`; });
	return rotulos;
}

async function permissoesDoGrupo(codigo, transaction) {
	const linhas = await PermissoesGrupoUsuario.findAll({ where: { grupo_usuario_id: codigo }, attributes: ['operacoes'], raw: true, transaction });
	return linhas.map((p) => String(p.operacoes).trim()).sort();
}

// Monta os dados gravados a partir do corpo; devolve a lista de problemas
async function montarDados(body, criando) {
	const dados = {};
	const problemas = [];

	if (criando || body.descricao !== undefined) {
		dados.descricao = String(body.descricao || '').trim();
		if (!dados.descricao) problemas.push('Informe a descrição');
		else if (dados.descricao.length > 100) problemas.push('A descrição deve ter até 100 caracteres');
	}
	if (body.ativo !== undefined) dados.ativo = body.ativo === 'S' || body.ativo === true ? 'S' : 'N';

	let permissoes;
	if (body.permissoes !== undefined) {
		if (!Array.isArray(body.permissoes)) {
			problemas.push('Permissões inválidas');
		} else {
			permissoes = [...new Set(body.permissoes.map((p) => String(p).trim()).filter(Boolean))].sort();
			const nomes = await nomesDasPermissoes(permissoes);
			const invalidas = permissoes.filter((p) => !nomes[p]);
			if (invalidas.length) problemas.push(`Permissões que não existem no catálogo: ${invalidas.join(', ')}`);
		}
	}
	return { dados, permissoes, problemas };
}

async function descricaoRepetida(descricao, codigoAtual = null) {
	const where = { descricao };
	if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
	return (await GrupoUsuario.count({ where })) > 0;
}

function hoje() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/*
 * GET /grupo_usuario — listagem (texto, ativo, avancado, somente_total, colunas, ordem, offset, limit; limit -1 = todos).
 * Sem `avancado` e sem `colunas` a resposta é a de sempre (a lista também é usada pelas buscas de outras telas).
 */
module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [{ descricao: { [Op.like]: `%${texto}%` } }];
			if (/^\d+$/.test(texto) || helper.verificarDecodificarPk(texto) !== texto) busca.push({ codigo: helper.verificarDecodificarPk(texto) });
			where.push({ [Op.or]: busca });
		}
		// ativo: S/N (o banco grava -1 para ativo e 0 para inativo)
		if (q.ativo === 'S') where.push({ ativo: { [Op.ne]: 0 } });
		if (q.ativo === 'N') where.push({ ativo: 0 });

		// Filtro avançado: só campos do catálogo (grupo_usuario_filtros.js), valores escapados
		try {
			const avancado = await listagem.condicaoAvancada(q, filtrosGrupo, req, (v) => principal.escape(v));
			if (avancado) where.push(avancado);
		} catch (erro) {
			if (listagem.respondeuFiltroInvalido(erro, res)) return;
			throw erro;
		}

		const condicao = { where: { [Op.and]: where } };
		if (q.somente_total === '1') return res.json({ total: await GrupoUsuario.count(condicao) });

		// Colunas escolhidas na grid que não são campos da tabela entram como col_<chave>
		const catalogo = filtrosGrupo.colunas();
		const extras = listagem.colunasExtras(catalogo, q.colunas);
		condicao.attributes = { include: [[QTD_PERMISSOES, 'qtd_permissoes'], [QTD_COLABORADORES(), 'qtd_colaboradores'], ...listagem.atributosExtras(catalogo, extras)] };
		condicao.order = listagem.ordem(q, ORDENACOES, extras, [['descricao', 'ASC'], ['codigo', 'ASC']], ['codigo', 'ASC']);

		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await GrupoUsuario.count({ where: condicao.where });
		const grupos = await GrupoUsuario.findAll(condicao);
		res.json({ total, data: grupos });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /grupo_usuario/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosGrupo.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		const codigo = helper.verificarDecodificarPk(req.params.id);
		const grupo = await GrupoUsuario.findOne({
			where: { codigo },
			attributes: { include: [[QTD_COLABORADORES(), 'qtd_colaboradores']] },
		});
		if (!grupo) return res.status(404).json({ message: 'Grupo de usuários não encontrado.' });

		res.json({ ...grupo.get({ plain: true }), permissoes: await permissoesDoGrupo(codigo) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar grupos de usuários', 'Novo (407.02)');

	try {
		const { dados, permissoes = [], problemas } = await montarDados(req.body || {}, true);
		if (dados.descricao && await descricaoRepetida(dados.descricao)) problemas.push('Já existe um grupo de usuários com esta descrição');
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });
		if (permissoes.length && !await helper.verificarPermissao(PERMISSAO_PERMISSOES, req.userId)) {
			return semPermissao(res, 'definir as permissões de acesso de grupos de usuários', 'Permissões de Acesso (407.06)');
		}

		dados.ativo = dados.ativo || 'S';
		dados.data_cadastro = hoje();
		const grupo = await principal.transaction(async (transaction) => {
			const criado = await GrupoUsuario.create(dados, { transaction });
			const codigo = helper.verificarDecodificarPk(criado.codigo);
			if (permissoes.length) {
				await PermissoesGrupoUsuario.bulkCreate(permissoes.map((operacoes) => ({ operacoes, grupo_usuario_id: codigo })), { transaction });
			}
			await logDesktop(transaction, req, { grupo: Number(codigo), incluidas: permissoes, retiradas: [], data: new Date() });
			return criado;
		});

		await auditoria.registrar(req, {
			...LOG, rotulos: await rotulosDoLog(permissoes), registroId: grupo.codigo, acao: 'I',
			depois: paraLog(grupo, permissoes), descricao: grupo.descricao,
		});
		res.json(grupo);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar grupos de usuários', 'Alterar (407.03)');

	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const grupo = await GrupoUsuario.findOne({ where: { codigo } });
		if (!grupo) return res.status(404).json({ message: `Grupo de usuários ${id} não encontrado.` });

		const { dados, permissoes, problemas } = await montarDados(req.body || {}, false);
		if (dados.descricao && await descricaoRepetida(dados.descricao, codigo)) problemas.push('Já existe um grupo de usuários com esta descrição');
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const permissoesAntes = await permissoesDoGrupo(codigo);
		const incluir = permissoes ? permissoes.filter((p) => !permissoesAntes.includes(p)) : [];
		const remover = permissoes ? permissoesAntes.filter((p) => !permissoes.includes(p)) : [];
		if ((incluir.length || remover.length) && !await helper.verificarPermissao(PERMISSAO_PERMISSOES, req.userId)) {
			return semPermissao(res, 'alterar as permissões de acesso de grupos de usuários', 'Permissões de Acesso (407.06)');
		}

		const antes = paraLog(grupo, permissoesAntes, incluir);
		await principal.transaction(async (transaction) => {
			await grupo.update(dados, { transaction });
			if (remover.length) {
				await PermissoesGrupoUsuario.destroy({ where: { grupo_usuario_id: codigo, operacoes: { [Op.in]: remover } }, transaction });
			}
			if (incluir.length) {
				await PermissoesGrupoUsuario.bulkCreate(incluir.map((operacoes) => ({ operacoes, grupo_usuario_id: codigo })), { transaction });
			}
			await logDesktop(transaction, req, { grupo: Number(codigo), incluidas: incluir, retiradas: remover, data: new Date() });
		});

		const permissoesDepois = permissoes || permissoesAntes;
		await auditoria.registrar(req, {
			...LOG, rotulos: await rotulosDoLog(incluir, remover), registroId: codigo, acao: 'A',
			antes, depois: paraLog(grupo, permissoesDepois, remover), descricao: grupo.descricao,
		});
		res.json({ ...grupo.get({ plain: true }), permissoes: permissoesDepois });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir grupos de usuários', 'Excluir (407.04)');

	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => helper.verificarDecodificarPk(valor));

	try {
		// Grupo com colaboradores não pode ser excluído (cad_vend tem chave estrangeira para o grupo)
		const emUso = await principal.query(
			`SELECT GRUPO_USUARIO_ID grupo, COUNT(*) qtd FROM ${PUBLICO}.cad_vend WHERE GRUPO_USUARIO_ID IN (:codigos) GROUP BY GRUPO_USUARIO_ID`,
			{ replacements: { codigos }, type: QueryTypes.SELECT }
		);
		if (emUso.length) {
			return res.status(409).json({
				message: `Grupo com colaboradores não pode ser excluído; inative-o ou retire os colaboradores do grupo. ${emUso.map((g) => `Grupo ${g.grupo}: ${g.qtd} colaborador(es)`).join('; ')}`
			});
		}

		const excluidos = [];
		for (const codigo of codigos) {
			const grupo = await GrupoUsuario.findOne({ where: { codigo } });
			if (grupo) excluidos.push({ grupo, permissoes: await permissoesDoGrupo(codigo) });
		}

		// As permissões do grupo saem junto (sem chave estrangeira em bancos que ainda não rodaram o script)
		const num = await principal.transaction(async (transaction) => {
			await PermissoesGrupoUsuario.destroy({ where: { grupo_usuario_id: { [Op.in]: codigos } }, transaction });
			return GrupoUsuario.destroy({ where: { codigo: { [Op.in]: codigos } }, transaction });
		});

		for (const { grupo, permissoes } of excluidos) {
			await auditoria.registrar(req, {
				...LOG, rotulos: await rotulosDoLog(permissoes), registroId: grupo.codigo, acao: 'E',
				antes: paraLog(grupo, permissoes), descricao: grupo.descricao,
			});
		}
		if (num > 0) return res.json({ message: `Grupo(s) de usuários ${id} removido(s).` });
		res.status(404).json({ message: `Grupo(s) de usuários ${id} não encontrado(s).` });
	} catch (erro) {
		if (erro && erro.name === 'SequelizeForeignKeyConstraintError') {
			return res.status(409).json({ message: 'Grupo de usuários em uso em outro cadastro do MaestriaTech; inative-o em vez de excluir.' });
		}
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

// Log do desktop (permissoes_log): uma linha por permissão incluída ou retirada, com o grupo (VENDEDOR = 0 para o grupo)
async function logDesktop(transaction, req, { vendedor = 0, grupo, incluidas, retiradas, data }) {
	const linhas = [
		...retiradas.map((p) => ({ vendedor, opcoes: p, opcoes_excluida: p, opcoes_incluida: null })),
		...incluidas.map((p) => ({ vendedor, opcoes: '', opcoes_excluida: null, opcoes_incluida: p })),
	].map((l) => ({ ...l, alterado_pelo_vendedor: Number(req.userId) || 0, data, grupo_usuario_id: grupo }));
	if (linhas.length) await PermissoesLog.bulkCreate(linhas, { transaction });
}

/*
 * PUT /grupo_usuario/:id/permissoes — "Permissões de Acesso" do grupo (menu de contexto do desktop, 407.06).
 * Corpo: { permissoes: ['002.01', ...], atualizar_colaboradores: true|false }.
 * Como no desktop (_Shared/Permissoes.pas): grava as permissões do grupo com o log do desktop e, se pedido, troca as
 * permissões de cada colaborador do grupo pelas do grupo. Atualizar os colaboradores mexe nas permissões de acesso
 * deles: só supervisor ou acesso restrito, a mesma regra de Colaboradores > Permissões de acesso.
 */
module.exports.permissoes = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_PERMISSOES, req.userId)) {
		return semPermissao(res, 'alterar as permissões de acesso de grupos de usuários', 'Permissões de Acesso (407.06)');
	}
	const corpo = req.body || {};
	const atualizarColaboradores = corpo.atualizar_colaboradores === true || corpo.atualizar_colaboradores === 'S';
	if (atualizarColaboradores && !(req.supervisor === 'S' || req.restrito)) {
		return res.status(403).json({ message: 'Somente um supervisor pode atualizar as permissões de acesso dos colaboradores do grupo. Grave só as permissões do grupo ou peça a um supervisor.' });
	}

	try {
		const codigo = helper.verificarDecodificarPk(req.params.id);
		const grupo = await GrupoUsuario.findOne({ where: { codigo } });
		if (!grupo) return res.status(404).json({ message: 'Grupo de usuários não encontrado.' });

		const { permissoes, problemas } = await montarDados({ permissoes: corpo.permissoes }, false);
		if (corpo.permissoes === undefined) problemas.push('Informe a lista de permissões do grupo');
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = await permissoesDoGrupo(codigo);
		const incluir = permissoes.filter((p) => !antes.includes(p));
		const remover = antes.filter((p) => !permissoes.includes(p));
		const data = new Date();
		const colaboradores = [];

		await principal.transaction(async (transaction) => {
			if (remover.length) await PermissoesGrupoUsuario.destroy({ where: { grupo_usuario_id: codigo, operacoes: { [Op.in]: remover } }, transaction });
			if (incluir.length) await PermissoesGrupoUsuario.bulkCreate(incluir.map((operacoes) => ({ operacoes, grupo_usuario_id: codigo })), { transaction });
			await logDesktop(transaction, req, { grupo: Number(codigo), incluidas: incluir, retiradas: remover, data });

			if (!atualizarColaboradores) return;
			const lista = await principal.query(
				`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PUBLICO}.cad_vend WHERE GRUPO_USUARIO_ID = :codigo ORDER BY CODIGO`,
				{ replacements: { codigo: Number(codigo) }, type: QueryTypes.SELECT, transaction }
			);
			for (const c of lista) {
				const atuais = (await Permissoes.findAll({ where: { colaborador: c.codigo }, attributes: ['operacoes'], raw: true, transaction }))
					.map((p) => String(p.operacoes).trim());
				const novas = permissoes.filter((p) => !atuais.includes(p));
				const retiradas = atuais.filter((p) => !permissoes.includes(p));
				if (!novas.length && !retiradas.length) continue;
				if (retiradas.length) await Permissoes.destroy({ where: { colaborador: c.codigo, operacoes: { [Op.in]: retiradas } }, transaction });
				if (novas.length) await Permissoes.bulkCreate(novas.map((operacoes) => ({ colaborador: c.codigo, operacoes })), { transaction });
				await logDesktop(transaction, req, { vendedor: c.codigo, grupo: Number(codigo), incluidas: novas, retiradas, data });
				colaboradores.push({ ...c, novas, retiradas });
			}
		});

		// Auditoria: o grupo (permissão a permissão) e cada colaborador alterado, como em Colaboradores > Permissões
		if (incluir.length || remover.length) {
			await auditoria.registrar(req, {
				...LOG, rotulos: await rotulosDoLog(incluir, remover), registroId: grupo.codigo, acao: 'A',
				antes: paraLog(grupo, antes, incluir), depois: paraLog(grupo, permissoes, remover), descricao: grupo.descricao,
			});
		}
		for (const c of colaboradores) {
			const antesC = {}; const depoisC = {};
			if (c.novas.length) { antesC.permissoes_incluidas = ''; depoisC.permissoes_incluidas = c.novas.join(', '); }
			if (c.retiradas.length) { antesC.permissoes_retiradas = ''; depoisC.permissoes_retiradas = c.retiradas.join(', '); }
			await auditoria.registrar(req, {
				tabela: 'cad_vend', entidade: 'Colaborador', registroId: c.codigo, acao: 'A', antes: antesC, depois: depoisC,
				rotulos: { permissoes_incluidas: 'Permissões incluídas', permissoes_retiradas: 'Permissões retiradas' },
				descricao: `permissões de acesso copiadas do grupo ${grupo.descricao}`,
			});
		}

		res.json({
			permissoes,
			incluidas: incluir.length,
			retiradas: remover.length,
			colaboradores_atualizados: colaboradores.length,
			message: atualizarColaboradores
				? `Permissões do grupo gravadas; ${colaboradores.length} colaborador(es) atualizado(s) com as permissões do grupo.`
				: 'Permissões do grupo gravadas.',
		});
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
