const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/regra_contribprev');

/*
 * Venda e Faturamento > Tributações > Regras de contribuição previdenciária (TForm_RegrasContribPrev /
 * TCad_RegraContribPrev do desktop): só a parte HTTP (permissão, leitura da requisição, resposta e log). As regras
 * ficam em services/geral/regra_contribprev.
 *
 *   GET    /regra_contribprev               listagem (378.01)
 *   GET    /regra_contribprev/filtros       catálogo do filtro avançado e as opções da tela
 *   GET    /regra_contribprev/busca/:lista  itens para as listas (P, C, G, Z, S, GS, A) e o fornecedor (F)
 *   GET    /regra_contribprev/:id           regra completa (378.01)
 *   POST   /regra_contribprev               nova (378.02)
 *   PUT    /regra_contribprev/:id           alterar (378.03)
 *   DELETE /regra_contribprev/:ids          excluir, tudo ou nada (378.04)
 */

const PERMISSOES = {
	consultar: ['378.01', 'Consultar', 'consultar as regras de contribuição previdenciária'],
	nova: ['378.02', 'Nova', 'cadastrar regras de contribuição previdenciária'],
	alterar: ['378.03', 'Alterar', 'alterar regras de contribuição previdenciária'],
	excluir: ['378.04', 'Excluir', 'excluir regras de contribuição previdenciária'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Federais &gt; 378 - Regras Contribuição Previdenciária s/Receita Bruta';
const SEM_TABELA = 'Este banco ainda não tem as tabelas das regras de contribuição previdenciária. Atualize o MaestriaTech desktop e abra a tela de novo.';

const ROTULOS = {
	descricao: 'Descrição', aliquota: 'Alíquota', vigencia: 'Vigência', operacao: 'Tipo de transação', emitente: 'Emitente', destinatario: 'Destinatário',
	produtos: 'Produtos', servicos: 'Serviços', atividades: 'Atividades (CNAE)',
};
const LOG = { tabela: 'regras_contribprev', entidade: 'Regra de contribuição previdenciária', rotulos: ROTULOS };
const t = servico.tabelas;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

const tabelaAusente = (e) => /regras_contribprev|itens_regra_contribprev/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Regras de contribuição previdenciária: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const itensLog = (itens) => itens.map((x) => `${x.codigo} - ${x.nome}`).join(', ').slice(0, 2000);

/** Regra como aparece no log: uma linha por parte. */
function paraLog(r) {
	if (!r) return null;
	const tx = r.textos;
	const p = r.produtos;
	let produtos = tx.produtos.texto;
	if (p.tipo === 'E') produtos = `Específica (${t.LISTAS_PRODUTO[p.lista].toLowerCase()}): ${itensLog(p.itens)}`;
	if (p.tipo === 'C') {
		const c = p.condicional;
		const n = c.nomes || {};
		const filtros = [['grupo', 'grupo'], ['subgrupo', 'subgrupo'], ['marca', 'marca'], ['classificacao_fiscal', 'classif. fiscal'], ['fornecedor', 'fornecedor']]
			.filter(([k]) => c[k]).map(([k, rotulo]) => `${rotulo} ${c[k]}${n[k] ? ` - ${n[k]}` : ''}`);
		produtos = `Condicional: ${filtros.join('; ') || 'todos'}; tipos: ${t.TIPOS_PRODUTO.filter((_, i) => c.tipos[i]).join(', ')}`;
	}
	const s = r.servicos;
	return {
		descricao: r.descricao,
		aliquota: tx.aliquota.texto,
		vigencia: tx.vigencia.texto,
		operacao: tx.transacao,
		emitente: tx.emitente,
		destinatario: tx.destinatario,
		produtos: produtos.slice(0, 2000),
		servicos: s.tipo === 'E' ? `Específica (${t.LISTAS_SERVICO[s.lista].toLowerCase()}): ${itensLog(s.itens)}` : tx.servicos.texto,
		atividades: r.atividades.tipo === 'E' ? `Específicas: ${itensLog(r.atividades.itens)}` : tx.atividades.texto,
	};
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as regras de contribuição previdenciária');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const opcoes = servico.catalogo.opcoesFiltro();
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({
			campos, atalhos: servico.catalogo.ATALHOS,
			tela: {
				transacoes: t.TRANSACOES, paises: t.PAISES, regimes: t.REGIMES, pessoas: t.PESSOAS, atividades: t.ATIVIDADES, sim_nao: t.SIM_NAO,
				tipos_produto: t.TIPOS_PRODUTO, aplicacoes_produto: t.APLICACOES_PRODUTO, listas_produto: t.LISTAS_PRODUTO,
				aplicacoes_servico: t.APLICACOES_SERVICO, listas_servico: t.LISTAS_SERVICO, aplicacoes_cnae: t.APLICACOES_CNAE,
				tamanho_descricao: servico.regras.TAMANHO_DESCRICAO,
			},
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.busca = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await servico.buscar(String(req.params.lista || '').toUpperCase(), req.query));
	} catch (erro) {
		responderErro(res, erro, 'buscar os itens da lista');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Regra de contribuição previdenciária não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a regra de contribuição previdenciária');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {});
		const nome = `${depois.codigo} - ${depois.descricao}`;
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: nome });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Regra ${nome} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a regra de contribuição previdenciária');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0));
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidas.length} regra(s) de contribuição previdenciária excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as regras de contribuição previdenciária');
	}
};

module.exports.paraLog = paraLog;
