const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/regra_cfop');

/*
 * Venda e Faturamento > Tributações > Regras de CFOP (TForm_RegrasCFOP / TCad_RegraCFOP do desktop): só a parte HTTP
 * (permissão, leitura da requisição, resposta e log). As regras ficam em services/geral/regra_cfop.
 *
 *   GET    /regra_cfop               listagem (036.01)
 *   GET    /regra_cfop/filtros       catálogo do filtro avançado e as opções da tela
 *   GET    /regra_cfop/busca/:lista  itens para as listas (P, C, G, S, GS) e o fornecedor (F)
 *   GET    /regra_cfop/:id           regra completa, com as transações que a usam (036.01)
 *   POST   /regra_cfop               nova (036.02)
 *   PUT    /regra_cfop/:id           alterar (036.03)
 *   DELETE /regra_cfop/:ids          excluir, tudo ou nada (036.04)
 */

const PERMISSOES = {
	consultar: ['036.01', 'Consultar', 'consultar as regras de CFOP'],
	nova: ['036.02', 'Nova', 'cadastrar regras de CFOP'],
	alterar: ['036.03', 'Alterar', 'alterar regras de CFOP'],
	excluir: ['036.04', 'Excluir', 'excluir regras de CFOP'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Federais &gt; 036 - Regras de aplicação de CFOPs';
const SEM_TABELA = 'Este banco ainda não tem as tabelas das regras de CFOP. Atualize o SAX desktop e abra a tela de novo.';

const ROTULOS = {
	cfop: 'CFOP', descricao: 'Descrição', aplicacao: 'Aplicação', situacao: 'Situação', condicoes: 'Condições', produtos: 'Produtos', servicos: 'Serviços',
};
const LOG = { tabela: 'regras_cfop', entidade: 'Regra de CFOP', rotulos: ROTULOS };
const t = servico.tabelas;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

const tabelaAusente = (e) => /regras_cfop|itens_regra_cfop/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Regras de CFOP: erro ao ${contexto}:`, erro);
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
		cfop: `${t.ENT_SAI[r.ent_sai]} ${r.cfop} (${tx.cfop.gerados.join(', ')})`,
		descricao: r.descricao,
		aplicacao: (r.aplicacao || '').slice(0, 2000),
		situacao: `${r.ativo === 'S' ? 'Ativa' : 'Inativa'}; ${r.inventario === 'S' ? 'considerada' : 'não considerada'} no inventário`,
		condicoes: `${tx.condicoes}; emitente: ${tx.emitente}; destinatário: ${tx.destinatario}`,
		produtos: produtos.slice(0, 2000),
		servicos: s.tipo === 'E' ? `Específica (${t.LISTAS_SERVICO[s.lista].toLowerCase()}): ${itensLog(s.itens)}` : tx.servicos.texto,
	};
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as regras de CFOP');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const opcoes = servico.catalogo.opcoesFiltro();
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({
			campos, atalhos: servico.catalogo.ATALHOS,
			tela: {
				ent_sai: t.ENT_SAI, dominios: t.DOMINIOS, primeiro_digito: t.PRIMEIRO_DIGITO, atividades: t.ATIVIDADES, sim_nao: t.SIM_NAO,
				tipos_produto: t.TIPOS_PRODUTO, aplicacoes_produto: t.APLICACOES_PRODUTO, listas_produto: t.LISTAS_PRODUTO,
				aplicacoes_servico: t.APLICACOES_SERVICO, listas_servico: t.LISTAS_SERVICO, tamanho_descricao: servico.regras.TAMANHO_DESCRICAO,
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
		const r = await servico.ler(codigoDe(req.params.id), null, { filiais: await filiais.permitidas(req) });
		if (!r) return res.status(404).json({ message: 'Regra de CFOP não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a regra de CFOP');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {}, { filiais: await filiais.permitidas(req) });
		const nome = `${depois.codigo} - ${depois.cfop} ${depois.descricao}`;
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: nome });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Regra ${nome} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a regra de CFOP');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0), { filiais: await filiais.permitidas(req) });
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.cfop} ${r.descricao}` });
		res.json({ message: `${excluidas.length} regra(s) de CFOP excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as regras de CFOP');
	}
};

module.exports.paraLog = paraLog;
