const { QueryTypes, Op } = require('sequelize');
const dbFinanceiro = require('../../databases/sq_financeiro');
const DreVariavel = require('../../models/financeiro/dre_variavel');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const calculo = require('../../services/financeiro/dre_calculo');
const cmv = require('../../services/financeiro/dre_cmv');
const ajustes = require('../../services/financeiro/dre_ajustes');
const { CALCULADAS, NOMES_CALCULADAS } = require('../../services/financeiro/dre');
const listagem = require('../../services/financeiro/dre_listagem');
const filtrosVariavel = require('./dre_variavel_filtros');
const blocoVariavel = require('../../services/financeiro/dre_bloco_variavel');
const dbPrincipal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');

const { ErroDre } = calculo;

/*
 * Financeiro > Variáveis de DRE. Cada variável é calculada pelo sistema (ORIGEM 'C', com o cálculo em CALCULO: cmv,
 * faturamento, frete ou, dos títulos baixados, juros, multas e descontos — sem transações) ou digitada no DRE Gerencial (ORIGEM 'D', valores gravados por modelo, mês e empresa).
 * Desde 26/11/2026 o cálculo é separado do identificador: pode haver várias variáveis do mesmo cálculo, cada uma com
 * as transações marcadas com "Gerar BI" (TRANSACOES_MODO 'B') ou com uma lista própria (TRANSACOES_MODO 'L', tabela
 * dre_variavel_transacao: saídas de venda, prestação, devolução de compra ou outra). A calculada não passa a ser digitada.
 * A consulta não é barrada: o editor de modelos lista as variáveis.
 */

// Cadastros > Colaboradores > Configurar Permissões > Financeiro > Movimentação > 1006 - Variáveis de DRE
//   e 149 - Análise financeira > 149.01 Acessar (cálculo do CMV)
const PERMISSAO = {
	novo: { codigo: '1006.02', item: '1006 - Variáveis de DRE', funcao: 'Novo (1006.02)', acao: 'cadastrar variáveis de DRE' },
	alterar: { codigo: '1006.03', item: '1006 - Variáveis de DRE', funcao: 'Alterar (1006.03)', acao: 'alterar variáveis de DRE' },
	excluir: { codigo: '1006.04', item: '1006 - Variáveis de DRE', funcao: 'Excluir (1006.04)', acao: 'excluir variáveis de DRE' },
	dre: { codigo: '149.01', item: '149 - Análise financeira', funcao: 'Acessar (149.01)', acao: 'acessar o DRE Gerencial' },
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação';
const STATUS = { invalido: 422, nao_encontrado: 404, proibido: 403, em_uso: 409 };
const ORDENACOES = ['codigo', 'nome', 'identificador', 'origem', 'descricao', 'data_cadastro', 'ativo'];
const consultar = (sql, replacements) => dbFinanceiro.query(sql, { replacements, type: QueryTypes.SELECT });
const consultarPrincipal = (sql, replacements) => dbPrincipal.query(sql, { replacements, type: QueryTypes.SELECT });
const MODOS = { B: 'Marcadas com Vendas/BI ("Gerar BI")', L: 'Escolhidas na lista' };

async function barrar(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item} &gt; Marcar ${p.funcao}</small>`,
		permissao: p.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroDre) return res.status(STATUS[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Variáveis de DRE: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'dre_variavel',
	entidade: 'Variável de DRE',
	rotulos: {
		nome: 'Nome da variável', identificador: 'Identificador nas fórmulas', origem: 'Origem do valor', calculo: 'Cálculo do sistema',
		transacoes_modo: 'Transações consideradas', transacoes: 'Transações escolhidas', descricao: 'Descrição / finalidade', ativo: 'Cadastro ativo',
	},
};
const ORIGENS_LOG = { C: 'Calculada pelo sistema', D: 'Digitada no DRE' };
/** Registro para o log; `transacoes` = texto das transações escolhidas (ou undefined para não registrar). */
const paraLog = (v, transacoes) => {
	if (!v) return v;
	const dados = { ...(typeof v.get === 'function' ? v.get({ plain: true }) : v) };
	dados.origem = ORIGENS_LOG[dados.origem] || dados.origem;
	dados.calculo = dados.calculo ? NOMES_CALCULADAS[dados.calculo] || dados.calculo : '';
	dados.transacoes_modo = dados.transacoes_modo ? MODOS[dados.transacoes_modo] || dados.transacoes_modo : '';
	if (transacoes !== undefined) dados.transacoes = transacoes;
	return dados;
};

/** Transações gravadas na lista da variável, com nome, tipo e empresa: [{ filial, codigo, nome, tipo, ativa, empresa }]. */
async function transacoesDaVariavel(codigo) {
	const pares = await consultar('SELECT FILIAL filial, TRANSACAO codigo FROM dre_variavel_transacao WHERE VARIAVEL_ID = :codigo ORDER BY FILIAL, TRANSACAO', { codigo });
	if (!pares.length) return [];
	const nomes = await consultarPrincipal(`SELECT T.FILIAL filial, T.CODIGO codigo, TRIM(T.NOME) nome, T.TIPO tipo, IFNULL(T.ATIVA, 'S') ativa,
			TRIM(COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), E.RAZAO_SOCIAL)) empresa
		FROM transacoes T LEFT JOIN empresas E ON E.FILIAL = T.FILIAL
		WHERE (T.FILIAL, T.CODIGO) IN (${pares.map((p) => `(${Number(p.filial) | 0}, ${Number(p.codigo) | 0})`).join(', ')})`, {});
	return pares.map((p) => {
		const t = nomes.find((n) => Number(n.filial) === Number(p.filial) && Number(n.codigo) === Number(p.codigo));
		return { filial: Number(p.filial), codigo: Number(p.codigo), nome: t ? t.nome : `Transação ${p.codigo} (não encontrada)`, tipo: t ? t.tipo : null, ativa: t ? t.ativa : 'N', empresa: t ? t.empresa : '' };
	});
}
const textoTransacoes = (lista) => (lista || []).map((t) => `${t.filial}:${t.codigo} ${t.nome || ''}`.trim()).join('; ');

/** "1:5", { filial, codigo } → { filial, codigo } (inteiros) ou null. */
function parDeTransacao(v) {
	const [f, c] = typeof v === 'object' && v ? [v.filial, v.codigo] : String(v || '').split(':');
	const filial = parseInt(f, 10);
	const codigo = parseInt(c, 10);
	return filial > 0 && codigo > 0 ? { filial, codigo } : null;
}

const escapar = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const codigoDe = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const calculada = (v) => v && v.origem === 'C';

/**
 * Confere os dados enviados; devolve { dados, transacoes } (transacoes: pares a gravar na lista própria, [] para
 * limpar, undefined para manter) ou lança ErroDre('invalido') com a lista completa.
 */
async function validar(corpo, atual = null, req = null) {
	corpo = corpo || {};
	const problemas = [];
	const dados = {};
	let transacoes;
	if (!atual || corpo.nome !== undefined) {
		dados.nome = String(corpo.nome || '').trim();
		if (!dados.nome) problemas.push('Informe o nome da variável.');
		else if (dados.nome.length > 100) problemas.push('O nome deve ter até 100 caracteres.');
	}
	if (!atual || corpo.identificador !== undefined) {
		// Identificador é um código usado nas fórmulas: minúsculas, números e sublinhado
		dados.identificador = String(corpo.identificador || '').trim().toLowerCase();
		if (!dados.identificador) problemas.push('Informe o identificador da variável.');
		else if (!/^[a-z][a-z0-9_]{0,49}$/.test(dados.identificador)) problemas.push('O identificador deve começar com letra e ter só letras sem acento, números e sublinhado (até 50).');
	}
	if (!atual || corpo.origem !== undefined) {
		dados.origem = corpo.origem === 'C' ? 'C' : 'D';
		if (atual && calculada(atual) && dados.origem !== 'C') problemas.push(`A variável "${atual.nome}" é calculada pelo sistema e não pode passar a ser digitada.`);
	}
	const origem = dados.origem || (atual && atual.origem);
	if (origem === 'C') {
		// Cálculo: o escolhido, o gravado ou (variável antiga) o próprio identificador
		const identificador = dados.identificador || (atual && atual.identificador);
		const pedido = corpo.calculo !== undefined ? String(corpo.calculo || '').trim().toLowerCase() : (atual && atual.calculo) || (CALCULADAS[identificador] ? identificador : '');
		if (!CALCULADAS[pedido]) problemas.push(`Escolha o cálculo da variável: ${Object.keys(CALCULADAS).map((c) => `"${NOMES_CALCULADAS[c] || c}"`).join(', ')}.`);
		else dados.calculo = pedido;
		const modo = corpo.transacoes_modo !== undefined ? corpo.transacoes_modo : (atual && atual.transacoes_modo) || 'B';
		// Juros, multas e descontos vêm dos títulos: não têm transações de venda
		dados.transacoes_modo = ajustes.ehAjuste(pedido) ? null : modo === 'L' ? 'L' : 'B';
		if (dados.transacoes_modo === 'L' && (corpo.transacoes !== undefined || !atual || (atual && atual.transacoes_modo !== 'L'))) {
			transacoes = await validarTransacoes(corpo.transacoes, atual, req, problemas);
		} else if (dados.transacoes_modo !== 'L') transacoes = [];
	} else {
		dados.calculo = null;
		dados.transacoes_modo = null;
		transacoes = [];
	}
	if (corpo.descricao !== undefined || !atual) dados.descricao = corpo.descricao ? String(corpo.descricao).trim() : null;
	if (corpo.ativo !== undefined || !atual) dados.ativo = corpo.ativo === 'N' ? 'N' : 'S';

	if (dados.identificador && !problemas.length) {
		const repetida = await DreVariavel.findOne({ where: { identificador: dados.identificador, ...(atual ? { codigo: { [Op.ne]: atual.codigo } } : {}) } });
		if (repetida) problemas.push(`O identificador "${dados.identificador}" já é usado pela variável "${repetida.nome}" (código ${repetida.codigo}).`);
	}
	if (problemas.length) throw new ErroDre('invalido', problemas.join(' '), { erros: problemas });
	return { dados, transacoes };
}

/**
 * Lista própria da variável: pelo menos uma transação, cada uma existente e de saída de venda, prestação, devolução (de
 * compra) ou outra, ou de devolução de venda (entrada).
 * Só as empresas liberadas ao usuário podem ser escolhidas; as já gravadas de empresas não liberadas ficam.
 */
async function validarTransacoes(lista, atual, req, problemas) {
	const pedidos = [];
	const invalidos = [];
	(Array.isArray(lista) ? lista : String(lista || '').split(',').filter(Boolean)).forEach((v) => {
		const par = parDeTransacao(v);
		if (!par) invalidos.push(String(typeof v === 'object' ? JSON.stringify(v) : v));
		else if (!pedidos.some((p) => p.filial === par.filial && p.codigo === par.codigo)) pedidos.push(par);
	});
	if (invalidos.length) problemas.push(`Transações em formato inválido: ${invalidos.join(', ')}.`);
	const liberadas = req ? await filiais.permitidas(req) : null;
	const naoLiberadas = liberadas === null ? [] : pedidos.filter((p) => !liberadas.includes(p.filial));
	// As já gravadas de empresas não liberadas continuam (o usuário não as vê para tirar)
	const mantidas = atual && liberadas !== null
		? (await consultar('SELECT FILIAL filial, TRANSACAO codigo FROM dre_variavel_transacao WHERE VARIAVEL_ID = :codigo', { codigo: atual.codigo }))
			.map((t) => ({ filial: Number(t.filial), codigo: Number(t.codigo) })).filter((t) => !liberadas.includes(t.filial))
		: [];
	const novasProibidas = naoLiberadas.filter((p) => !mantidas.some((m) => m.filial === p.filial && m.codigo === p.codigo));
	if (novasProibidas.length) problemas.push(`Empresa(s) não liberada(s) para você: ${[...new Set(novasProibidas.map((p) => p.filial))].join(', ')}. Peça a liberação em Colaboradores &gt; Liberação de filial.`);
	const aConferir = pedidos.filter((p) => liberadas === null || liberadas.includes(p.filial));
	if (aConferir.length) {
		const achadas = await consultarPrincipal(`SELECT FILIAL filial, CODIGO codigo, TRIM(NOME) nome, TIPO tipo, ENT_SAI ent_sai FROM transacoes
			WHERE (FILIAL, CODIGO) IN (${aConferir.map((p) => `(${p.filial}, ${p.codigo})`).join(', ')})`, {});
		const ruins = [];
		aConferir.forEach((p) => {
			const t = achadas.find((a) => Number(a.filial) === p.filial && Number(a.codigo) === p.codigo);
			if (!t) ruins.push(`${p.codigo} (empresa ${p.filial}): não existe`);
			else if (!cmv.podeEntrarNaLista(t)) ruins.push(`${p.codigo} - ${t.nome} (empresa ${p.filial}): só valem transações de saída de venda, prestação, devolução de compra ou outra e as de devolução de venda`);
		});
		if (ruins.length) problemas.push(`Transações que não podem entrar na variável: ${ruins.join('; ')}.`);
	}
	const finais = [...aConferir, ...mantidas.filter((m) => !aConferir.some((p) => p.filial === m.filial && p.codigo === m.codigo))];
	if (!finais.length) problemas.push('Escolha ao menos uma transação na lista (ou use as transações marcadas com Vendas/BI).');
	return finais;
}

/** Regrava a lista própria da variável (dentro da transação do banco). */
async function gravarTransacoes(codigo, transacoes, t) {
	if (transacoes === undefined) return;
	await dbFinanceiro.query('DELETE FROM dre_variavel_transacao WHERE VARIAVEL_ID = :codigo', { replacements: { codigo }, transaction: t });
	if (!transacoes.length) return;
	await dbFinanceiro.query(`INSERT INTO dre_variavel_transacao (VARIAVEL_ID, FILIAL, TRANSACAO) VALUES ${transacoes.map(() => '(?, ?, ?)').join(', ')}`,
		{ replacements: [].concat(...transacoes.map((x) => [codigo, x.filial, x.codigo])), transaction: t });
}

/** GET /dre_variavel — listagem (texto, ativo, origem, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		await blocoVariavel.temTabela();
		const extra = req.query.origem === 'C' || req.query.origem === 'D' ? [{ origem: req.query.origem }] : [];
		res.json(await listagem.listar(DreVariavel, req.query, {
			filtros: filtrosVariavel, textos: ['codigo', 'nome', 'identificador', 'descricao'], ordenacoes: ORDENACOES, extra,
		}));
	} catch (erro) {
		responderErro(res, erro, 'listar as variáveis de DRE');
	}
};

/**
 * GET /dre_variavel/calculaveis — o que o sistema sabe calcular (lista "Cálculo" do cadastro, origem "Calculada pelo
 * sistema"): cálculo, nome sugerido, como é calculado e as variáveis que já usam esse cálculo.
 */
module.exports.calculaveis = async function (req, res) {
	try {
		const ids = Object.keys(CALCULADAS);
		const usadas = await DreVariavel.findAll({ where: { origem: 'C' }, attributes: ['codigo', 'nome', 'identificador', 'calculo', 'transacoes_modo'], order: [['nome', 'ASC']] });
		res.json(ids.map((c) => ({
			calculo: c,
			// Mesmo nome do campo de antes (a tela antiga lia o identificador)
			identificador: c,
			nome: NOMES_CALCULADAS[c] || c,
			como_calcula: CALCULADAS[c],
			// false: calculada pelos títulos (juros, multas, descontos); a tela esconde as transações
			usa_transacoes: !ajustes.ehAjuste(c),
			variaveis: usadas.filter((v) => String(v.calculo || v.identificador).toLowerCase() === c)
				.map((v) => ({ codigo: v.codigo, nome: v.nome, identificador: v.identificador, transacoes_modo: v.transacoes_modo })),
		})));
	} catch (erro) {
		responderErro(res, erro, 'listar as variáveis calculadas pelo sistema');
	}
};

/**
 * GET /dre_variavel/transacoes — opções da lista própria da variável calculada: transações de saída de venda,
 * prestação, devolução de compra ou outra e as de devolução de venda (entrada) das empresas liberadas ao usuário (com
 * ou sem "Gerar BI", ativas e inativas).
 */
module.exports.transacoesParaEscolha = async function (req, res) {
	try {
		const lista = await cmv.transacoesParaEscolha(await filiais.permitidas(req));
		res.json(lista.map((t) => ({
			valor: `${t.filial}:${t.codigo}`, filial: Number(t.filial), codigo: Number(t.codigo), nome: t.nome, empresa: t.empresa,
			tipo: t.tipo, ent_sai: t.ent_sai === 'E' ? 'E' : 'S', tipo_nome: cmv.nomeDoTipo(t), ativa: t.ativa === 'N' ? 'N' : 'S', gerar_bi: t.gerar_bi === 'S' ? 'S' : 'N',
		})));
	} catch (erro) {
		responderErro(res, erro, 'listar as transações');
	}
};

/** GET /dre_variavel/filtros — catálogo do filtro avançado. */
module.exports.filtros = async (req, res) => {
	await blocoVariavel.temTabela();
	return filtrosVariavel.catalogo(req, res);
};

module.exports.read = async function (req, res) {
	try {
		const codigo = codigoDe(req.params.id);
		const variavel = await DreVariavel.findOne({ where: { codigo } });
		if (!variavel) throw new ErroDre('nao_encontrado', `Variável de DRE ${req.params.id} não encontrada.`);
		await blocoVariavel.temTabela();
		const [uso] = await consultar(`SELECT COUNT(DISTINCT b.DRE_MODELO_ID) modelos,
			GROUP_CONCAT(DISTINCT m.NOME ORDER BY m.NOME SEPARATOR ', ') nomes,
			(SELECT COUNT(*) FROM dre_variavel_valor x WHERE x.VARIAVEL_ID = :codigo) valores
			FROM dre_modelo_bloco b JOIN dre_modelo m ON m.CODIGO = b.DRE_MODELO_ID JOIN ${blocoVariavel.sqlUso()} u ON u.BLOCO_ID = b.CODIGO WHERE u.VARIAVEL_ID = :codigo`, { codigo }).catch(() => [{}]);
		const dados = variavel.get({ plain: true });
		res.json({
			...dados,
			calculada_pelo_sistema: calculada(dados),
			calculo: calculada(dados) ? dados.calculo || (CALCULADAS[dados.identificador] ? dados.identificador : null) : null,
			como_calcula: calculada(dados) ? CALCULADAS[dados.calculo || dados.identificador] || '' : '',
			transacoes: calculada(dados) && dados.transacoes_modo === 'L' ? await transacoesDaVariavel(codigo) : [],
			modelos: Number(uso && uso.modelos) || 0,
			nomes_modelos: (uso && uso.nomes) || '',
			valores_digitados: Number(uso && uso.valores) || 0,
			calculaveis: Object.keys(CALCULADAS),
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar a variável de DRE');
	}
};

module.exports.create = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.novo)) return;
	try {
		const { dados, transacoes } = await validar(req.body, null, req);
		const variavel = await dbFinanceiro.transaction(async (t) => {
			const nova = await DreVariavel.create({ ...dados, data_cadastro: new Date() }, { transaction: t });
			await gravarTransacoes(nova.codigo, transacoes, t);
			return nova;
		});
		const depois = calculada(variavel) && variavel.transacoes_modo === 'L' ? textoTransacoes(await transacoesDaVariavel(variavel.codigo)) : '';
		await auditoria.registrar(req, { ...LOG, registroId: variavel.codigo, acao: 'I', depois: paraLog(variavel, depois), descricao: variavel.nome });
		res.status(201).json(variavel);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a variável de DRE');
	}
};

module.exports.update = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.alterar)) return;
	try {
		const codigo = codigoDe(req.params.id);
		const variavel = await DreVariavel.findOne({ where: { codigo } });
		if (!variavel) throw new ErroDre('nao_encontrado', `Variável de DRE ${req.params.id} não encontrada.`);
		const antes = paraLog(variavel, textoTransacoes(await transacoesDaVariavel(codigo)));
		const { dados, transacoes } = await validar(req.body, variavel.get({ plain: true }), req);
		await dbFinanceiro.transaction(async (t) => {
			await variavel.update(dados, { transaction: t });
			await gravarTransacoes(codigo, transacoes, t);
		});
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: paraLog(variavel, textoTransacoes(await transacoesDaVariavel(codigo))), descricao: variavel.nome });
		res.json({ message: `Variável de DRE ${codigo} atualizada.`, data: variavel });
	} catch (erro) {
		responderErro(res, erro, 'alterar a variável de DRE');
	}
};

/**
 * Motivos que impedem excluir as variáveis (vazio = pode excluir todas): usada em modelos ou com valores digitados
 * no DRE. Desde 26/11/2026 a calculada pelo sistema pode sair quando não está em uso (o cálculo não depende mais dela).
 */
async function impedimentos(variaveis) {
	const ids = variaveis.map((v) => Number(v.codigo));
	if (!ids.length) return [];
	await blocoVariavel.temTabela();
	const [modelos, valores] = await Promise.all([
		consultar(`SELECT u.VARIAVEL_ID variavel, COUNT(DISTINCT b.DRE_MODELO_ID) qtd, GROUP_CONCAT(DISTINCT m.NOME ORDER BY m.NOME SEPARATOR ', ') nomes
			FROM dre_modelo_bloco b JOIN dre_modelo m ON m.CODIGO = b.DRE_MODELO_ID JOIN ${blocoVariavel.sqlUso()} u ON u.BLOCO_ID = b.CODIGO WHERE u.VARIAVEL_ID IN (:ids) GROUP BY u.VARIAVEL_ID`, { ids }),
		consultar('SELECT VARIAVEL_ID variavel, COUNT(*) qtd FROM dre_variavel_valor WHERE VARIAVEL_ID IN (:ids) GROUP BY VARIAVEL_ID', { ids }).catch(() => []),
	]);
	const lista = [];
	variaveis.forEach((v) => {
		const motivos = [];
		const m = modelos.find((x) => Number(x.variavel) === Number(v.codigo));
		if (m) motivos.push(`usada em ${m.qtd} modelo(s) de DRE: ${m.nomes}`);
		const d = valores.find((x) => Number(x.variavel) === Number(v.codigo));
		if (d) motivos.push(`tem ${d.qtd} valor(es) digitado(s) no DRE`);
		if (motivos.length) lista.push({ codigo: Number(v.codigo), nome: v.nome, motivos });
	});
	return lista;
}

/** DELETE /dre_variavel/:id — um ou vários códigos, tudo ou nada (409 com as que impedem e o motivo). */
module.exports.delete = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.excluir)) return;
	try {
		const codigos = [...new Set(String(req.params.id || '').split(',').map(codigoDe).filter((c) => c > 0))];
		if (!codigos.length) throw new ErroDre('invalido', 'Escolha ao menos uma variável.');
		const variaveis = await DreVariavel.findAll({ where: { codigo: { [Op.in]: codigos } } });
		const faltando = codigos.filter((c) => !variaveis.some((v) => Number(v.codigo) === c));
		if (faltando.length) throw new ErroDre('nao_encontrado', `Nenhuma variável foi excluída: não encontrada(s) ${faltando.join(', ')}.`);
		const bloqueios = await impedimentos(variaveis.map((v) => v.get({ plain: true })));
		if (bloqueios.length) {
			return res.status(409).json({
				message: `Nenhuma variável foi excluída. Estas não podem sair (desmarque-as e exclua as demais, ou inative-as):<ul class="text-left mb-0">${bloqueios.map((b) => `<li><b>${b.codigo} - ${escapar(b.nome)}</b>: ${b.motivos.join('; ')}</li>`).join('')}</ul>`,
				em_uso: bloqueios,
			});
		}
		await DreVariavel.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const v of variaveis) await auditoria.registrar(req, { ...LOG, registroId: v.codigo, acao: 'E', antes: paraLog(v), descricao: v.nome });
		res.json({ message: codigos.length === 1 ? `Variável "${variaveis[0].nome}" excluída.` : `${codigos.length} variáveis de DRE excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) variável(is) de DRE');
	}
};

/**
 * GET /dre_variavel/cmv — CMV do período (de/ate ou mes/ano), da empresa escolhida (se liberada) ou das liberadas,
 * pelas transações escolhidas (só as com "Gerar BI"; padrão: todas as de saída com a marca), com custo médio ou último
 * custo. Devolve também o faturamento (produtos e serviços) e o frete das mesmas notas (variáveis calculadas "faturamento" e "frete").
 */
module.exports.calcularCmv = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.dre)) return;
	try {
		const filtros = calculo.lerFiltros(req.query);
		const resultado = await cmv.calcular(req, filtros);
		res.json({ success: true, identificador: 'cmv', valor: resultado.total, faturamento: resultado.totais.faturamento, faturamento_produtos: resultado.totais.faturamento_produtos, faturamento_servicos: resultado.totais.faturamento_servicos, frete: resultado.totais.frete, custo: filtros.custo, periodos: resultado.periodos, transacoes: resultado.transacoes, de: filtros.de, ate: filtros.ate });
	} catch (erro) {
		responderErro(res, erro, 'calcular o CMV');
	}
};

module.exports.impedimentos = impedimentos;
