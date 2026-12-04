const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/regra_desconto');

/*
 * Venda e Faturamento > Cadastros > Regras de desconto (TFrmConsultaRegraDesconto / TFrmCadastroRegraDesconto do
 * desktop): só a parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em
 * services/vendas/regra_desconto.
 *
 *   GET    /regra_desconto               listagem (487.01)
 *   GET    /regra_desconto/filtros       catálogo do filtro avançado e as listas/opções para a tela
 *   GET    /regra_desconto/busca/:lista  itens para as listas (P, C, G, M, S ou empresas; ?texto=)
 *   GET    /regra_desconto/:id           regra completa (487.01)
 *   POST   /regra_desconto               nova (487.02)
 *   PUT    /regra_desconto/:id           alterar (487.03)
 *   DELETE /regra_desconto/:ids          excluir, tudo ou nada (487.04)
 *
 * Empresas (filiais): o usuário vê as regras de todas as empresas e as de empresas específicas com ao menos uma empresa
 * liberada a ele (Colaboradores > Liberação de filial); as demais respondem 404. Na listagem, na prévia e no formulário
 * aparecem só as empresas liberadas (das outras, a quantidade); ao gravar, ele só inclui empresas liberadas e as outras
 * continuam na regra; a regra que também vale para empresa não liberada não é excluída por ele.
 */

const PERMISSOES = {
	consultar: ['487.01', 'Consultar', 'consultar as regras de desconto'],
	nova: ['487.02', 'Nova', 'cadastrar regras de desconto'],
	alterar: ['487.03', 'Alterar', 'alterar regras de desconto'],
	excluir: ['487.04', 'Excluir', 'excluir regras de desconto'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 487 - Regras de desconto';

const ROTULOS = {
	descricao: 'Descrição', desconto: 'Desconto', quantidade: 'Quantidade de produtos', aplicar: 'Aplicar em', validade: 'Validade',
	produtos: 'Produtos', empresas: 'Empresas',
};
const LOG = { tabela: 'regras_desconto', entidade: 'Regra de desconto', rotulos: ROTULOS };
const { APLICACOES, LISTAS, TIPOS_PRODUTO } = servico.regras;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	// Bancos que ainda não receberam as tabelas das regras de desconto (atualização do SAX desktop)
	if (/regras?_desconto|empresas_regra_desconto/.test(String(erro && erro.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(erro && (erro.message + (erro.original ? erro.original.code : ''))))) {
		const message = 'Este banco ainda não tem as tabelas das regras de desconto. Atualize o MaestriaTech desktop e abra a tela de novo.';
		return res.status(422).json({ message, erros: [message] });
	}
	console.error(`Regras de desconto: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

/** Regra como aparece no log: uma linha por parte ("Específica (produtos): 12 - PARAFUSO, 15 - PORCA"). */
function paraLog(r) {
	if (!r) return null;
	const p = r.produtos;
	let produtos = APLICACOES[p.tipo] || p.tipo;
	if (p.tipo === 'E') produtos += ` (${LISTAS[p.lista].rotulo.toLowerCase()}): ${p.itens.map((x) => `${x.codigo}${x.aux ? `/${x.aux}` : ''} - ${x.nome}`).join(', ')}`;
	if (p.tipo === 'C') {
		const c = p.condicional;
		const n = c.nomes || {};
		const filtros = [['grupo', 'grupo'], ['subgrupo', 'subgrupo'], ['marca', 'marca'], ['classificacao_fiscal', 'classif. fiscal'], ['fornecedor', 'fornecedor']]
			.filter(([k]) => c[k]).map(([k, rotulo]) => `${rotulo} ${c[k]}${n[k] ? ` - ${n[k]}` : ''}`);
		const tipos = TIPOS_PRODUTO.filter((_, i) => c.tipos[i]);
		produtos += `: ${filtros.join('; ') || 'todos os grupos, marcas e fornecedores'}; tipos: ${tipos.join(', ')}`;
	}
	return {
		descricao: r.descricao, desconto: r.texto_desconto, quantidade: r.texto_quantidade, aplicar: r.texto_aplicar,
		validade: r.situacao_validade.data ? `Definida: ${r.situacao_validade.data.split('-').reverse().join('/')}` : 'Indefinida',
		produtos: produtos.slice(0, 2000),
		empresas: r.empresas.tipo === 'ESPECIFICO' ? `Específicas: ${r.empresas.itens.map((x) => `${x.codigo} - ${x.nome}`).join(', ')}` : 'Todas',
	};
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql), filiais: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as regras de desconto');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const opcoes = servico.catalogo.opcoes(await servico.opcoesEmpresas(await filiais.permitidas(req)).catch(() => []));
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos, atalhos: servico.catalogo.ATALHOS, aplicacoes: APLICACOES, listas: LISTAS, tipos_produto: TIPOS_PRODUTO });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.busca = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await servico.buscar(req.params.lista, req.query, await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'buscar os itens da lista');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id), null, { filiais: await filiais.permitidas(req) });
		if (!r) return res.status(404).json({ message: 'Regra de desconto não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a regra de desconto');
	}
};

async function gravar(req, res, id) {
	if (!await permitido(req, res, id ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(id, req.body || {}, { filiais: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Regra ${depois.codigo} - ${depois.descricao} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a regra de desconto');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0), { filiais: await filiais.permitidas(req) });
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidas.length} regra(s) de desconto excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as regras de desconto');
	}
};
