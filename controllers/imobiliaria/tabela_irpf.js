const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const tabelas = require('../../services/imobiliaria/tabela_irpf');
const filtrosTabela = require('./tabela_irpf_filtros');

/*
 * Imobiliária > Cadastros > Tabela do imposto de renda - pessoa física: só a parte HTTP (permissão, leitura da
 * requisição, resposta e auditoria). As regras ficam em services/imobiliaria/tabela_irpf.js. A consulta (GET)
 * não é barrada pela permissão: a tabela é a mesma para todas as empresas e serve aos cálculos de outras telas.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Cadastros > 447 - Tabela IR PF
const PERMISSAO = {
	novo: { codigo: '447.02', funcao: 'Novo (447.02)', acao: 'cadastrar' },
	alterar: { codigo: '447.03', funcao: 'Alterar (447.03)', acao: 'alterar' },
	excluir: { codigo: '447.04', funcao: 'Excluir (447.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; Cadastros &gt; 447 - Tabela IR PF';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'tabela_irpf',
	entidade: 'Tabela do imposto de renda - pessoa física',
	rotulos: {
		vigencia_inicial: 'Início da vigência',
		vigencia_final: 'Fim da vigência',
		deducao_dependente: 'Dedução por dependente (R$)',
		faixas: 'Faixas',
	},
};
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const num = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const paraLog = (t) => ({
	vigencia_inicial: dataBr(t.data_vigencia_inicial),
	vigencia_final: dataBr(t.data_vigencia_final),
	deducao_dependente: num(t.deducao_dependente),
	faixas: (t.faixas || []).map((f) => `${f.faixa}: ${num(f.valor_inicial)} a ${num(f.valor_final)}, ${num(f.aliquota)}%, deduzir ${num(f.deducao)}`).join(' | '),
});

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} tabelas do imposto de renda.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof tabelas.ErroTabelaIrpf) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Tabela de IRPF: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /tabela_irpf — listagem (texto, situacao, avancado, somente_total, colunas, com_faixas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await tabelas.listar(req.query, { permitido: await filtrosTabela.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as tabelas do imposto de renda');
	}
};

/** GET /tabela_irpf/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosTabela.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await tabelas.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar a tabela do imposto de renda');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const tabela = await tabelas.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: tabela.codigo, acao: 'I', depois: paraLog(tabela), descricao: tabelas.descrever(tabela) });
		res.status(201).json(tabela);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a tabela do imposto de renda');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await tabelas.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: tabelas.descrever(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a tabela do imposto de renda');
	}
};

/** DELETE /tabela_irpf/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que já valem). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await tabelas.excluir(req.params.id);
		for (const tabela of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: tabela.codigo, acao: 'E', antes: paraLog(tabela), descricao: tabelas.descrever(tabela) });
		}
		res.json({ message: excluidas.length === 1 ? `Tabela ${tabelas.descrever(excluidas[0])} excluída.` : `${excluidas.length} tabelas excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) tabela(s) do imposto de renda');
	}
};
