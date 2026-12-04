const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/item_lista_servico');

/*
 * Venda e Faturamento > Tributações > Itens da lista de serviços (TForm_ItemListaServico / Tcad_ItemListaServico do
 * desktop): só a parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em
 * services/geral/item_lista_servico.
 *
 *   GET    /item_lista_servico            listagem (380.01)
 *   GET    /item_lista_servico/filtros    catálogo do filtro avançado e o que o banco tem
 *   GET    /item_lista_servico/:id        item completo, com os códigos de tributação e os usos (380.01)
 *   POST   /item_lista_servico            novo (380.02)
 *   PUT    /item_lista_servico/:id        alterar (380.03)
 *   DELETE /item_lista_servico/:ids       excluir, tudo ou nada (380.04)
 */

const PERMISSOES = {
	consultar: ['380.01', 'Consultar', 'consultar os itens da lista de serviços'],
	nova: ['380.02', 'Novo', 'cadastrar itens da lista de serviços'],
	alterar: ['380.03', 'Alterar', 'alterar itens da lista de serviços'],
	excluir: ['380.04', 'Excluir', 'excluir itens da lista de serviços'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Municipais &gt; 380 - Cadastro';
const SEM_TABELA = 'Este banco ainda não tem a lista de serviços. Atualize o MaestriaTech desktop e abra a tela de novo.';

const ROTULOS = { codigo_servico: 'Item da LC 116', descricao: 'Descrição', codigo_servico_municipio: 'Código no município', tributacoes: 'Códigos de tributação do município' };
const LOG = { tabela: 'lista_servicos', entidade: 'Item da lista de serviços', rotulos: ROTULOS };

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

const tabelaAusente = (e) => /lista_servicos/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Itens da lista de serviços: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

/** Item como aparece no log: uma linha por parte. */
function paraLog(r) {
	if (!r) return null;
	return {
		codigo_servico: r.codigo_servico, descricao: r.descricao, codigo_servico_municipio: r.codigo_servico_municipio,
		tributacoes: r.tributacoes.map((x) => `${x.codigo}${x.descricao ? ` - ${x.descricao}` : ''}`).join('; ').slice(0, 2000),
	};
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os itens da lista de serviços');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const e = await servico.estrutura();
		res.json({
			campos: catalogoPublico(servico.catalogo.campos({ tributacao: e.tributacao })), atalhos: servico.catalogo.ATALHOS.filter((a) => e.tributacao || !/tributação/.test(a.nome)),
			tela: {
				municipio: e.municipio, tributacao: e.tributacao, tamanho_descricao: servico.regras.TAMANHO_DESCRICAO,
				tamanho_codigo_municipio: servico.regras.TAMANHO_CODIGO_MUNICIPIO, tamanho_tributacao: servico.regras.TAMANHO_TRIBUTACAO,
			},
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Item da lista de serviços não encontrado.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o item da lista de serviços');
	}
};

async function gravar(req, res, id) {
	if (!await permitido(req, res, id ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(id, req.body || {});
		const nome = `${depois.codigo_servico} - ${depois.descricao}`.slice(0, 200);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: nome });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Item ${depois.codigo_servico} gravado.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar o item da lista de serviços');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidos = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0));
		for (const r of excluidos) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo_servico} - ${r.descricao}`.slice(0, 200) });
		res.json({ message: `${excluidos.length} item(ns) da lista de serviços excluído(s).`, excluidos: excluidos.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir os itens da lista de serviços');
	}
};

module.exports.paraLog = paraLog;
