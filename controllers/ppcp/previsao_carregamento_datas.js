const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const xlog = require('../../databases/sq_xlog');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { mensagem: mensagemPpcp } = require('../../middlewares/permissao_ppcp');
const projetoFiltros = require('../geral/projeto_filtros');

/*
 * PPCP > Previsão de carregamento (1028): edição direta na grid do survey (cabeçalho do pedido) e da data programada
 * (item), com o histórico simplificado de cada uma (prazo original, quantas vezes mudou, por quem, de/para).
 *
 *   PUT /previsao_carregamento/survey            { pedido, data }            1023.03  DATA_SURVEY do projeto do pedido
 *                                                                                      (publico.projeto; data vazia limpa)
 *   PUT /previsao_carregamento/data_programada   { pedido, produto, data }   424.03   PREVISAO de todas as OPs do item
 *                                                                                      (pedido + produto via ped_prod)
 *   GET /previsao_carregamento/historico_datas   ?campo=survey&pedido=  ou  ?campo=programada&pedido=&produto=
 *
 * Log: utils/auditoria (xlog.log_alteracao + tabela `log` do desktop). Survey na tabela 'projeto' com o mesmo rótulo e
 * formato (dd/mm/aaaa) do cadastro de projetos, então o histórico mostra também o que foi mudado em Financeiro >
 * Projetos (obras). Data programada: um registro por OP alterada, tabela 'producoes', campo 'previsao'.
 * Prazo original = o "antes" do primeiro registro de alteração do campo; sem registro, o valor atual.
 *
 * Só pedidos (e OPs) das empresas liberadas para o usuário: os demais respondem 404.
 * O histórico simplificado é da tela (1028.01 na rota) e não depende da 065.01 (Log de usuário).
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction = null) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const consultarLog = (sql, replacements = {}) => xlog.query(sql, { type: QueryTypes.SELECT, replacements });

// Permissões reaproveitadas: alterar projetos (obras) e alterar ordem de produção
const PERMISSAO_SURVEY = '1023.03';
const PERMISSAO_PROGRAMADA = '424.03';
const CAMINHO_PROJETO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1023 - Projetos (obras)';

const CAMPO_PREVISAO = 'previsao';
const ROTULO_PREVISAO = 'Data programada (previsão da OP)';
const CAMPO_SURVEY = 'data_survey';
const ROTULO_SURVEY = 'Survey'; // o mesmo do cadastro de projetos (controllers/geral/projeto.js)
const LOG_OP = { tabela: 'producoes', entidade: 'Ordem de produção', rotulos: { [CAMPO_PREVISAO]: ROTULO_PREVISAO } };
const LOG_PROJETO = { tabela: 'projeto', entidade: 'Projeto (obra)', rotulos: { [CAMPO_SURVEY]: ROTULO_SURVEY } };

const dataIso = (v) => {
	const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' && !Number.isNaN(Date.parse(t)) ? t : null;
};
const dataBr = (v) => { const d = dataIso(v); return d ? d.split('-').reverse().join('/') : ''; };
// Valores do log (dd/mm/aaaa, '' ou '(vazio)') para AAAA-MM-DD
const brParaIso = (v) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || '').trim()); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const inteiro = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const maior = (lista) => lista.filter(Boolean).sort().pop() || null;

function semPermissaoSurvey(res) {
	return res.status(403).json({
		message: `Você não tem permissão para alterar o survey: ele é gravado no projeto (obra) do pedido.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PROJETO} &gt; Marcar Alterar (1023.03)</small>`,
	});
}
const semPermissaoProgramada = (res) => res.status(403).json({ message: mensagemPpcp(PERMISSAO_PROGRAMADA) });

/** Pedido visível na previsão (empresa liberada e com OP) com o projeto; null se não encontrado. */
async function lerPedido(req, pedido) {
	const [linha] = await consultar(`
		SELECT o.CODIGO pedido, COALESCE(NULLIF(NULLIF(TRIM(o.ID_INTERNA), ''), '0'), CAST(o.CODIGO AS CHAR)) pedido_numero, o.FILIAL filial,
			pj.ID_PROJETO projeto_id, NULLIF(TRIM(pj.DESCRICAO), '') projeto
		FROM ${PRI()}.cad_orca o
		LEFT JOIN ${PUB()}.projeto pj ON pj.ID_PROJETO = o.ID_PROJETO AND o.ID_PROJETO > 0
		WHERE o.CODIGO = :pedido AND EXISTS (SELECT 1 FROM ped_prod pp WHERE pp.PEDIDO = o.CODIGO)${await filiais.condicao(req, 'o.FILIAL')}`, { pedido });
	return linha || null;
}

/** OPs do item (pedido + produto via ped_prod) das empresas liberadas, com a previsão atual. */
async function lerOps(req, pedido, produto, transaction = null) {
	return (await consultar(`
		SELECT p.CODIGO op, p.SITUACAO situacao, IF(p.PREVISAO > '1900-01-01', DATE_FORMAT(p.PREVISAO, '%Y-%m-%d'), NULL) previsao
		FROM ped_prod pp
		JOIN producoes p ON p.CODIGO = pp.PRODUCAO
		WHERE pp.PEDIDO = :pedido AND p.PRODUTO = :produto${await filiais.condicao(req, 'p.FILIAL')}
		GROUP BY p.CODIGO, p.SITUACAO, p.PREVISAO
		ORDER BY p.CODIGO`, { pedido, produto }, transaction)).map((o) => ({ op: Number(o.op), situacao: o.situacao, encerrada: o.situacao === 'E', previsao: dataIso(o.previsao) }));
}

async function lerSurvey(projeto) {
	const [linha] = await consultar(`SELECT IF(DATA_SURVEY > '1900-01-01', DATE_FORMAT(DATA_SURVEY, '%Y-%m-%d'), NULL) data_survey FROM ${PUB()}.projeto WHERE ID_PROJETO = :projeto`, { projeto });
	return linha ? dataIso(linha.data_survey) : null;
}

/** Alterações de um campo nos registros (do mais antigo ao mais recente): { data_hora, apelido, registro, de, para }. */
async function alteracoesDoCampo(tabela, registros, campo) {
	if (!registros.length) return [];
	const linhas = await consultarLog(`
		SELECT ID id, DATE_FORMAT(DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora, USUARIO_ID usuario_id, APELIDO apelido, REGISTRO_ID registro, ALTERACOES alteracoes
		FROM log_alteracao
		WHERE TABELA = :tabela AND REGISTRO_ID IN (:registros) AND ACAO = 'A' AND ALTERACOES LIKE :campo
		ORDER BY DATA_HORA, ID
		LIMIT 1000`, { tabela, registros: registros.map(String), campo: `%"campo":"${campo}"%` });
	const lista = [];
	for (const l of linhas) {
		let alteracoes = [];
		try { alteracoes = JSON.parse(l.alteracoes || '[]'); } catch (e) { /* registro inválido */ }
		const a = alteracoes.find((x) => x && x.campo === campo);
		if (!a) continue;
		lista.push({ data_hora: l.data_hora, usuario_id: Number(l.usuario_id) || 0, apelido: l.apelido || '', registro: String(l.registro), de: brParaIso(a.de), para: brParaIso(a.para) });
	}
	return lista;
}

/*
 * Resumo do histórico de um campo: prazo original, quantas vezes mudou e a lista (mais recente primeiro).
 * Um mesmo salvamento grava um registro por OP: alterações com a mesma data/hora, usuário e nova data contam uma vez.
 * atuais: { registro: valor atual }. O original de cada registro é o "antes" do primeiro log (ou o valor atual);
 * o original do item é o maior deles (a data programada é a maior previsão das OPs).
 */
function resumir(alteracoes, atuais) {
	const originais = Object.entries(atuais).map(([registro, atual]) => {
		const primeira = alteracoes.find((a) => a.registro === String(registro));
		return primeira ? primeira.de : atual;
	});
	const grupos = new Map();
	for (const a of alteracoes) {
		const chave = [a.data_hora, a.usuario_id, a.para].join('|');
		if (!grupos.has(chave)) grupos.set(chave, { data_hora: a.data_hora, usuario: a.apelido, de: [], para: a.para, registros: [] });
		grupos.get(chave).de.push(a.de);
		grupos.get(chave).registros.push(a.registro);
	}
	// "De" do salvamento: a maior previsão anterior das OPs (a data programada que o item mostrava)
	const lista = [...grupos.values()].map((g) => ({ ...g, de: maior(g.de) })).reverse();
	return { original: maior(originais), atual: maior(Object.values(atuais)), vezes: lista.length, alteracoes: lista };
}

/** GET /previsao_carregamento/historico_datas */
module.exports.historico = async function (req, res) {
	try {
		const q = req.query;
		const pedido = inteiro(q.pedido);
		if (!pedido) return res.status(422).json({ message: 'Informe o pedido.' });
		const cab = await lerPedido(req, pedido);
		if (!cab) return res.status(404).json({ message: 'Pedido não encontrado na previsão de carregamento.' });

		if (q.campo === 'survey') {
			if (!cab.projeto_id) return res.json({ campo: 'survey', pedido, projeto_id: null, projeto: null, original: null, atual: null, vezes: 0, alteracoes: [] });
			const atual = (await projetoFiltros.temDatasImplantacao()) ? await lerSurvey(cab.projeto_id) : null;
			const resumo = resumir(await alteracoesDoCampo('projeto', [cab.projeto_id], CAMPO_SURVEY), { [cab.projeto_id]: atual });
			return res.json({ campo: 'survey', pedido, projeto_id: cab.projeto_id, projeto: cab.projeto, ...resumo });
		}

		const produto = inteiro(q.produto);
		if (!produto) return res.status(422).json({ message: 'Informe o produto do item.' });
		const ops = await lerOps(req, pedido, produto);
		const atuais = Object.fromEntries(ops.map((o) => [o.op, o.previsao]));
		const resumo = resumir(await alteracoesDoCampo('producoes', ops.map((o) => o.op), CAMPO_PREVISAO), atuais);
		res.json({ campo: 'programada', pedido, produto, ops, ...resumo });
	} catch (erro) {
		console.error('Erro ao consultar o histórico das datas da previsão de carregamento:', erro);
		res.status(500).json({ message: 'Erro ao consultar o histórico.' });
	}
};

/** PUT /previsao_carregamento/data_programada { pedido, produto, data } */
module.exports.dataProgramada = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_PROGRAMADA, req.userId))) return semPermissaoProgramada(res);
		const b = req.body || {};
		const pedido = inteiro(b.pedido);
		const produto = inteiro(b.produto);
		const data = dataIso(b.data);
		if (!pedido || !produto) return res.status(422).json({ message: 'Informe o pedido e o produto do item.' });
		if (!data) return res.status(422).json({ message: 'Informe uma data programada válida.' });

		const cab = await lerPedido(req, pedido);
		if (!cab) return res.status(404).json({ message: 'Pedido não encontrado na previsão de carregamento.' });
		const ops = await lerOps(req, pedido, produto);
		if (!ops.length) return res.status(422).json({ message: 'Este item ainda não tem ordem de produção: a data programada vem da previsão das OPs do item.' });
		const encerradas = ops.filter((o) => o.encerrada).map((o) => o.op);
		if (encerradas.length) {
			return res.status(422).json({
				message: `${encerradas.length === 1 ? `A OP ${encerradas[0]} está encerrada` : `As OPs ${encerradas.join(', ')} estão encerradas`}: a data programada do item não pode ser alterada.`,
				encerradas,
			});
		}

		const mudar = ops.filter((o) => o.previsao !== data);
		if (mudar.length) {
			// Mantém a hora já gravada na previsão (o desktop grava data e hora)
			await dbProducao.query(`UPDATE producoes SET PREVISAO = TIMESTAMP(:data, IF(PREVISAO > '1900-01-01', TIME(PREVISAO), '00:00:00'))
				WHERE CODIGO IN (:ops) AND SITUACAO <> 'E'`, { replacements: { data, ops: mudar.map((o) => o.op) } });
			for (const o of mudar) {
				await auditoria.registrar(req, {
					...LOG_OP, registroId: o.op, acao: 'A',
					antes: { [CAMPO_PREVISAO]: dataBr(o.previsao) }, depois: { [CAMPO_PREVISAO]: dataBr(data) },
					descricao: `pedido ${cab.pedido_numero}, produto ${produto}`,
				});
			}
		}
		res.json({ pedido, produto, data_programada: data, alteradas: mudar.map((o) => o.op), ops: ops.map((o) => o.op) });
	} catch (erro) {
		console.error('Erro ao alterar a data programada:', erro);
		res.status(500).json({ message: 'Erro ao alterar a data programada.' });
	}
};

/** PUT /previsao_carregamento/survey { pedido, data } — data vazia limpa o survey. */
module.exports.survey = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_SURVEY, req.userId))) return semPermissaoSurvey(res);
		const b = req.body || {};
		const pedido = inteiro(b.pedido);
		if (!pedido) return res.status(422).json({ message: 'Informe o pedido.' });
		const limpar = b.data === null || b.data === undefined || String(b.data).trim() === '';
		const data = limpar ? null : dataIso(b.data);
		if (!limpar && !data) return res.status(422).json({ message: 'Informe uma data de survey válida.' });

		const cab = await lerPedido(req, pedido);
		if (!cab) return res.status(404).json({ message: 'Pedido não encontrado na previsão de carregamento.' });
		if (!cab.projeto_id) {
			return res.status(422).json({ message: 'O pedido não tem projeto (obra): vincule um projeto ao pedido para informar o survey. O survey é gravado no cadastro do projeto (Financeiro > Projetos).' });
		}
		if (!(await projetoFiltros.temDatasImplantacao())) {
			return res.status(422).json({ message: 'As datas de visita técnica, survey e projeto ainda não estão disponíveis nesta base; peça ao suporte para atualizar o banco.' });
		}

		const antes = await lerSurvey(cab.projeto_id);
		if (antes !== data) {
			await dbProducao.query(`UPDATE ${PUB()}.projeto SET DATA_SURVEY = :data WHERE ID_PROJETO = :projeto`, { replacements: { data, projeto: cab.projeto_id } });
			await auditoria.registrar(req, {
				...LOG_PROJETO, registroId: cab.projeto_id, acao: 'A',
				antes: { [CAMPO_SURVEY]: dataBr(antes) }, depois: { [CAMPO_SURVEY]: dataBr(data) },
				descricao: `${cab.projeto_id} - ${cab.projeto || ''}`.trim(),
			});
		}
		res.json({ pedido, projeto_id: cab.projeto_id, data_survey: data, alterado: antes !== data });
	} catch (erro) {
		console.error('Erro ao alterar o survey:', erro);
		res.status(500).json({ message: 'Erro ao alterar o survey.' });
	}
};

/*
 * Marca para o ícone de histórico na página (sem N+1): uma consulta ao log com as OPs e os projetos da página.
 * Acrescenta programada_alterada nos itens e survey_alterado nos pedidos. Falha no log não derruba a listagem.
 */
module.exports.marcarAlteradas = async function (pedidos) {
	const ops = [...new Set(pedidos.flatMap((p) => p.itens.flatMap((i) => String(i.ops_lista || '').split(',').map((x) => x.trim()).filter(Boolean))))];
	const projetos = [...new Set(pedidos.map((p) => p.projeto_id).filter(Boolean).map(String))];
	let linhas = [];
	if (ops.length || projetos.length) {
		const partes = [];
		if (ops.length) partes.push(`(TABELA = 'producoes' AND REGISTRO_ID IN (:ops) AND ALTERACOES LIKE '%"campo":"${CAMPO_PREVISAO}"%')`);
		if (projetos.length) partes.push(`(TABELA = 'projeto' AND REGISTRO_ID IN (:projetos) AND ALTERACOES LIKE '%"campo":"${CAMPO_SURVEY}"%')`);
		linhas = await consultarLog(`SELECT DISTINCT TABELA tabela, REGISTRO_ID registro FROM log_alteracao WHERE ACAO = 'A' AND (${partes.join(' OR ')})`,
			{ ops: ops.length ? ops : ['-'], projetos: projetos.length ? projetos : ['-'] }).catch((erro) => {
			console.error('Previsão de carregamento: não foi possível ler o log das datas', erro.message || erro);
			return [];
		});
	}
	const alteradas = new Set(linhas.map((l) => `${l.tabela}:${l.registro}`));
	for (const p of pedidos) {
		p.survey_alterado = Boolean(p.projeto_id) && alteradas.has(`projeto:${p.projeto_id}`);
		for (const i of p.itens) {
			i.programada_alterada = String(i.ops_lista || '').split(',').some((x) => alteradas.has(`producoes:${x.trim()}`));
		}
	}
	return pedidos;
};

module.exports.interno = { resumir, alteracoesDoCampo, PERMISSAO_SURVEY, PERMISSAO_PROGRAMADA, ROTULO_PREVISAO, ROTULO_SURVEY };
