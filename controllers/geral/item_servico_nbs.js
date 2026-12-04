const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/item_servico_nbs');

/*
 * Venda e Faturamento > Tributações > Itens da NBS (TForm_ItemListaServicoNBS / Tcad_ItemListaServicoNBS do desktop):
 * só a parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em services/geral/item_servico_nbs.
 * A permissão é a mesma dos itens da lista de serviços (380), como no desktop.
 *
 *   GET    /item_servico_nbs            listagem (380.01)
 *   GET    /item_servico_nbs/filtros    catálogo do filtro avançado e os tamanhos do banco
 *   GET    /item_servico_nbs/:id        item completo, com o caminho na hierarquia e os usos (380.01)
 *   POST   /item_servico_nbs            novo (380.02)
 *   PUT    /item_servico_nbs/:id        alterar a descrição (380.03)
 *   DELETE /item_servico_nbs/:ids       excluir, tudo ou nada (380.04)
 */

const PERMISSOES = {
	consultar: ['380.01', 'Consultar', 'consultar os itens da NBS'],
	nova: ['380.02', 'Novo', 'cadastrar itens da NBS'],
	alterar: ['380.03', 'Alterar', 'alterar itens da NBS'],
	excluir: ['380.04', 'Excluir', 'excluir itens da NBS'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Municipais &gt; 380 - Cadastro';
const SEM_TABELA = 'Este banco ainda não tem a tabela da NBS. Atualize o MaestriaTech desktop e abra a tela de novo.';

const ROTULOS = { codigo_servico_nbs: 'Código NBS', descricao: 'Descrição' };
const LOG = { tabela: 'lista_servicos_nbs', entidade: 'Item da NBS', rotulos: ROTULOS };

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

const tabelaAusente = (e) => /lista_servicos_nbs/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Itens da NBS: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const nomeDe = (r) => `${r.codigo_servico_nbs} - ${r.descricao}`.slice(0, 200);

/** Item como aparece no log. */
const paraLog = (r) => (r ? { codigo_servico_nbs: r.codigo_servico_nbs, descricao: r.descricao } : null);

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os itens da NBS');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const e = await servico.estrutura();
		const opcoes = servico.catalogo.opcoesFiltro();
		res.json({
			campos: catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)),
			atalhos: servico.catalogo.ATALHOS,
			tela: { tamanho_descricao: e.tamanhoDescricao, tamanho_codigo: e.tamanhoCodigo, niveis: servico.regras.NIVEIS, digitos_item: servico.regras.DIGITOS_ITEM },
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Item da NBS não encontrado.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.id) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o item da NBS');
	}
};

async function gravar(req, res, id) {
	if (!await permitido(req, res, id ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(id, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: depois.id, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: nomeDe(depois) });
		res.status(antes ? 200 : 201).json({ codigo: depois.id, historico_id: helper.verificarCodificarPk(depois.id), message: `Item NBS ${depois.codigo_servico_nbs} gravado.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar o item da NBS');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidos = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0));
		for (const r of excluidos) await auditoria.registrar(req, { ...LOG, registroId: r.id, acao: 'E', antes: paraLog(r), descricao: nomeDe(r) });
		res.json({ message: `${excluidos.length} item(ns) da NBS excluído(s).`, excluidos: excluidos.map((r) => r.id) });
	} catch (erro) {
		responderErro(res, erro, 'excluir os itens da NBS');
	}
};

module.exports.paraLog = paraLog;
