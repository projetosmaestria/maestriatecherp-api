const { QueryTypes, Op } = require('sequelize');
const dbFinanceiro = require('../../databases/sq_financeiro');
const DreVariavel = require('../../models/financeiro/dre_variavel');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const calculo = require('../../services/financeiro/dre_calculo');
const cmv = require('../../services/financeiro/dre_cmv');
const { CALCULADAS, NOMES_CALCULADAS } = require('../../services/financeiro/dre');
const listagem = require('../../services/financeiro/dre_listagem');
const filtrosVariavel = require('./dre_variavel_filtros');

const { ErroDre } = calculo;

/*
 * Financeiro > Variáveis de DRE. Cada variável é calculada pelo sistema (ORIGEM 'C': cmv, faturamento e frete) ou digitada
 * no DRE Gerencial (ORIGEM 'D', valores gravados por modelo, mês e empresa). A calculada não pode ter o
 * identificador trocado nem ser excluída (o DRE depende dele); o caminho é inativar.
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
	rotulos: { nome: 'Nome da variável', identificador: 'Identificador nas fórmulas', origem: 'Origem do valor', descricao: 'Descrição / finalidade', ativo: 'Cadastro ativo' },
};
const ORIGENS_LOG = { C: 'Calculada pelo sistema', D: 'Digitada no DRE' };
const paraLog = (v) => {
	if (!v) return v;
	const dados = { ...(typeof v.get === 'function' ? v.get({ plain: true }) : v) };
	dados.origem = ORIGENS_LOG[dados.origem] || dados.origem;
	return dados;
};

const escapar = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const codigoDe = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const calculada = (v) => v && v.origem === 'C';

/** Confere os dados enviados; devolve o que gravar ou lança ErroDre('invalido') com a lista completa. */
async function validar(corpo, atual = null) {
	corpo = corpo || {};
	const problemas = [];
	const dados = {};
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
		if (atual && calculada(atual) && dados.identificador !== atual.identificador) {
			problemas.push(`A variável "${atual.nome}" é calculada pelo sistema: o identificador "${atual.identificador}" não pode ser trocado.`);
		}
	}
	if (!atual || corpo.origem !== undefined) {
		dados.origem = corpo.origem === 'C' ? 'C' : 'D';
		const identificador = dados.identificador || (atual && atual.identificador);
		if (atual && calculada(atual) && dados.origem !== 'C') problemas.push(`A variável "${atual.nome}" é calculada pelo sistema e não pode passar a ser digitada.`);
		if (dados.origem === 'C' && !CALCULADAS[identificador]) {
			problemas.push(`O sistema só calcula as variáveis ${Object.keys(CALCULADAS).map((c) => `"${c}"`).join(', ')}; use a origem "Digitada no DRE".`);
		}
	}
	if (corpo.descricao !== undefined || !atual) dados.descricao = corpo.descricao ? String(corpo.descricao).trim() : null;
	if (corpo.ativo !== undefined || !atual) dados.ativo = corpo.ativo === 'N' ? 'N' : 'S';

	if (dados.identificador && !problemas.length) {
		const repetida = await DreVariavel.findOne({ where: { identificador: dados.identificador, ...(atual ? { codigo: { [Op.ne]: atual.codigo } } : {}) } });
		if (repetida) problemas.push(`O identificador "${dados.identificador}" já é usado pela variável "${repetida.nome}" (código ${repetida.codigo}).`);
	}
	if (problemas.length) throw new ErroDre('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** GET /dre_variavel — listagem (texto, ativo, origem, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		const extra = req.query.origem === 'C' || req.query.origem === 'D' ? [{ origem: req.query.origem }] : [];
		res.json(await listagem.listar(DreVariavel, req.query, {
			filtros: filtrosVariavel, textos: ['codigo', 'nome', 'identificador', 'descricao'], ordenacoes: ORDENACOES, extra,
		}));
	} catch (erro) {
		responderErro(res, erro, 'listar as variáveis de DRE');
	}
};

/**
 * GET /dre_variavel/calculaveis — variáveis que o sistema sabe calcular, para a lista do cadastro (origem "Calculada pelo
 * sistema"): identificador, nome sugerido, como é calculada e a variável que já usa o identificador (o identificador é
 * único, então essa opção fica indisponível para outra variável).
 */
module.exports.calculaveis = async function (req, res) {
	try {
		const ids = Object.keys(CALCULADAS);
		const usadas = await DreVariavel.findAll({ where: { identificador: ids }, attributes: ['codigo', 'nome', 'identificador', 'origem'] });
		const porId = new Map(usadas.map((v) => [String(v.identificador).toLowerCase(), v]));
		res.json(ids.map((identificador) => {
			const v = porId.get(identificador);
			return {
				identificador,
				nome: NOMES_CALCULADAS[identificador] || identificador,
				como_calcula: CALCULADAS[identificador],
				usada_por: v ? { codigo: v.codigo, nome: v.nome, origem: v.origem } : null,
			};
		}));
	} catch (erro) {
		responderErro(res, erro, 'listar as variáveis calculadas pelo sistema');
	}
};

/** GET /dre_variavel/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosVariavel.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		const codigo = codigoDe(req.params.id);
		const variavel = await DreVariavel.findOne({ where: { codigo } });
		if (!variavel) throw new ErroDre('nao_encontrado', `Variável de DRE ${req.params.id} não encontrada.`);
		const [uso] = await consultar(`SELECT COUNT(DISTINCT b.DRE_MODELO_ID) modelos,
			GROUP_CONCAT(DISTINCT m.NOME ORDER BY m.NOME SEPARATOR ', ') nomes,
			(SELECT COUNT(*) FROM dre_variavel_valor x WHERE x.VARIAVEL_ID = :codigo) valores
			FROM dre_modelo_bloco b JOIN dre_modelo m ON m.CODIGO = b.DRE_MODELO_ID WHERE b.VARIAVEL_ID = :codigo`, { codigo }).catch(() => [{}]);
		const dados = variavel.get({ plain: true });
		res.json({
			...dados,
			calculada_pelo_sistema: calculada(dados),
			como_calcula: calculada(dados) ? CALCULADAS[dados.identificador] || '' : '',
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
		const dados = await validar(req.body);
		const variavel = await DreVariavel.create({ ...dados, data_cadastro: new Date() });
		await auditoria.registrar(req, { ...LOG, registroId: variavel.codigo, acao: 'I', depois: paraLog(variavel), descricao: variavel.nome });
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
		const antes = paraLog(variavel);
		const dados = await validar(req.body, variavel.get({ plain: true }));
		await variavel.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: paraLog(variavel), descricao: variavel.nome });
		res.json({ message: `Variável de DRE ${codigo} atualizada.`, data: variavel });
	} catch (erro) {
		responderErro(res, erro, 'alterar a variável de DRE');
	}
};

/**
 * Motivos que impedem excluir as variáveis (vazio = pode excluir todas): calculada pelo sistema, usada em modelos
 * ou com valores digitados no DRE.
 */
async function impedimentos(variaveis) {
	const ids = variaveis.map((v) => Number(v.codigo));
	if (!ids.length) return [];
	const [modelos, valores] = await Promise.all([
		consultar(`SELECT b.VARIAVEL_ID variavel, COUNT(DISTINCT b.DRE_MODELO_ID) qtd, GROUP_CONCAT(DISTINCT m.NOME ORDER BY m.NOME SEPARATOR ', ') nomes
			FROM dre_modelo_bloco b JOIN dre_modelo m ON m.CODIGO = b.DRE_MODELO_ID WHERE b.VARIAVEL_ID IN (:ids) GROUP BY b.VARIAVEL_ID`, { ids }),
		consultar('SELECT VARIAVEL_ID variavel, COUNT(*) qtd FROM dre_variavel_valor WHERE VARIAVEL_ID IN (:ids) GROUP BY VARIAVEL_ID', { ids }).catch(() => []),
	]);
	const lista = [];
	variaveis.forEach((v) => {
		const motivos = [];
		if (calculada(v)) motivos.push('é calculada pelo sistema');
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
 * custo. Devolve também o faturamento e o frete das mesmas notas (variáveis calculadas "faturamento" e "frete").
 */
module.exports.calcularCmv = async function (req, res) {
	if (await barrar(req, res, PERMISSAO.dre)) return;
	try {
		const filtros = calculo.lerFiltros(req.query);
		const resultado = await cmv.calcular(req, filtros);
		res.json({ success: true, identificador: 'cmv', valor: resultado.total, faturamento: resultado.totais.faturamento, frete: resultado.totais.frete, custo: filtros.custo, periodos: resultado.periodos, transacoes: resultado.transacoes, de: filtros.de, ate: filtros.ate });
	} catch (erro) {
		responderErro(res, erro, 'calcular o CMV');
	}
};

module.exports.impedimentos = impedimentos;
