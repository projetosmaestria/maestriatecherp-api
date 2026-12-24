const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/regra_ipi');

/*
 * Venda e Faturamento > Tributações > Regras de IPI e II (TForm_RegrasIPIeII / TCad_RegraIPIeII do desktop): só a
 * parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em services/geral/regra_ipi.
 *
 *   GET    /regra_ipi               listagem (357.01)
 *   GET    /regra_ipi/filtros       catálogo do filtro avançado e as opções da tela
 *   GET    /regra_ipi/busca/:lista  itens para as listas (P, C, G, O, L, T)
 *   GET    /regra_ipi/:id           regra completa (357.01)
 *   POST   /regra_ipi               nova (357.02)
 *   PUT    /regra_ipi/:id           alterar (357.03)
 *   DELETE /regra_ipi/:ids          excluir, tudo ou nada (357.04)
 *
 * Empresas (filiais): o usuário vê as regras de todas as empresas e as das empresas liberadas a ele
 * (utils/filiais_usuario.js); a de outra empresa responde 404. O cálculo do imposto não muda.
 */

const PERMISSOES = {
	consultar: ['357.01', 'Consultar', 'consultar as regras de IPI e II'],
	nova: ['357.02', 'Nova', 'cadastrar regras de IPI e II'],
	alterar: ['357.03', 'Alterar', 'alterar regras de IPI e II'],
	excluir: ['357.04', 'Excluir', 'excluir regras de IPI e II'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Federais &gt; 357 - Regras de tributação do IPI e II';
const SEM_TABELA = 'Este banco ainda não tem as tabelas das regras de IPI e II. Atualize o SAX desktop e abra a tela de novo.';

const ROTULOS = {
	descricao: 'Descrição', operacao: 'Operação', empresa: 'Empresa', emitente: 'Emitente', destinatario: 'Destinatário', destino: 'UFs e cidades',
	transacoes: 'Transações', produtos: 'Produtos', ipi: 'IPI', livro: 'Livro fiscal', dados_adicionais: 'Dados adicionais', ii: 'II',
};
const LOG = { tabela: 'regras_ipi_ii', entidade: 'Regra de IPI e II', rotulos: ROTULOS };
const t = servico.tabelas;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

const tabelaAusente = (e) => /regras_ipi_ii|itens_regra_ipi_ii/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Regras de IPI: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const num = (v, casas = 2) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const itensLog = (itens) => itens.map((x) => `${x.codigo}${x.filial ? `/${x.filial}` : ''} - ${x.nome}`).join(', ');

/** Regra como aparece no log: uma linha por parte. */
function paraLog(r) {
	if (!r) return null;
	const tx = r.textos;
	const p = r.produtos;
	let produtos = tx.produtos;
	if (p.tipo === 'E') produtos = `Específica (${t.LISTAS_PRODUTO[p.lista].rotulo.toLowerCase()}): ${itensLog(p.itens)}`;
	if (p.tipo === 'C') {
		const c = p.condicional;
		const n = c.nomes || {};
		const filtros = [['grupo', 'grupo'], ['subgrupo', 'subgrupo'], ['marca', 'marca'], ['classificacao_fiscal', 'classif. fiscal']]
			.filter(([k]) => c[k]).map(([k, rotulo]) => `${rotulo} ${c[k]}${n[k] ? ` - ${n[k]}` : ''}`);
		if (c.origem >= 0) filtros.push(`origem ${c.origem}`);
		produtos = `Condicional: ${filtros.join('; ') || 'todos'}; tipos: ${t.TIPOS_PRODUTO.filter((_, i) => c.tipos[i]).join(', ')}`;
	}
	const ipi = r.ipi;
	return {
		descricao: r.descricao, operacao: tx.operacao, empresa: tx.empresa, emitente: tx.emitente, destinatario: tx.destinatario,
		destino: r.localidades.tipo === 'E' ? `${tx.destino}: ${itensLog(r.localidades.itens)}`.slice(0, 2000) : tx.destino,
		transacoes: r.transacoes.tipo === 'E' ? `Específicas: ${itensLog(r.transacoes.itens)}`.slice(0, 2000) : tx.transacoes,
		produtos: produtos.slice(0, 2000),
		ipi: `CST ${ipi.cst}; ${tx.ipi}; frete na base ${ipi.frete_base === 'S' ? 'sim' : 'não'}; subtrai desconto ${ipi.subtrai_desconto === 'S' ? 'sim' : 'não'}`,
		livro: `${t.LIVROS[ipi.livro_fiscal] || ipi.livro_fiscal}; credita ${ipi.creditar === 'S' ? 'sim' : 'não'}`,
		dados_adicionais: `enquadramento ${ipi.enquadramento}${ipi.classe_enquadramento ? `; classe ${ipi.classe_enquadramento}` : ''}${ipi.selo ? `; selo ${ipi.selo} (${ipi.qtde_selos})` : ''}${ipi.justificativa ? `; justificativa: ${ipi.justificativa}` : ''}`.slice(0, 2000),
		ii: r.dominio === 'N' ? 'Não se aplica (nacional)' : `TEC ${num(r.ii.tec)}%; incide no total dos produtos ${r.ii.incide_total_produtos === 'S' ? 'sim' : 'não'}`,
	};
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql), filiais: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as regras de IPI e II');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const empresas = await servico.opcoesEmpresas(await filiais.permitidas(req)).catch(() => []);
		const opcoes = servico.catalogo.opcoesFiltro(empresas);
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({
			campos, atalhos: servico.catalogo.ATALHOS, empresas,
			tela: {
				entrada_saida: t.ENTRADA_SAIDA, dominios: t.DOMINIOS, transacoes: t.TRANSACOES, regimes: t.REGIMES, atividades: t.ATIVIDADES, sim_nao: t.SIM_NAO,
				ufs: t.UFS, csts: t.CSTS, csts_com_valor: t.CSTS_COM_VALOR, csts_valor_obrigatorio: t.CSTS_VALOR_OBRIGATORIO, tributacoes: t.TRIBUTACOES,
				livros: t.LIVROS, livros_com_credito: t.LIVROS_COM_CREDITO, aplicacoes_produto: t.APLICACOES_PRODUTO, listas_produto: t.LISTAS_PRODUTO,
				aplicacoes_local: t.APLICACOES_LOCAL, aplicacoes_transacao: t.APLICACOES_TRANSACAO, origens: t.ORIGENS, tipos_produto: t.TIPOS_PRODUTO,
				enquadramentos: t.ENQUADRAMENTOS, selos: t.SELOS,
			},
		});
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
		if (!r) return res.status(404).json({ message: 'Regra de IPI e II não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a regra de IPI e II');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {}, { filiais: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Regra ${depois.codigo} - ${depois.descricao} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a regra de IPI e II');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0), { filiais: await filiais.permitidas(req) });
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidas.length} regra(s) de IPI e II excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as regras de IPI e II');
	}
};
