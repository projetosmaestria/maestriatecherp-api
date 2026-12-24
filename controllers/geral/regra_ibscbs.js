const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/regra_ibscbs');
const { aliquotasDaData } = require('../../services/fiscal/datas_reforma');

/*
 * Venda e Faturamento > Tributações > Regras de IBS e CBS (TFrmConsultaRegraIBSCBS / TFrmCadastroRegraIBSCBS do
 * desktop): só a parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em services/geral/regra_ibscbs.
 *
 *   GET    /regra_ibscbs               listagem (716.01)
 *   GET    /regra_ibscbs/filtros       catálogo do filtro avançado e as opções da tela (CSTs e classificações do banco)
 *   GET    /regra_ibscbs/busca/:lista  itens para as listas (P, C, G, N, L, T, S, I, B, A)
 *   GET    /regra_ibscbs/:id           regra completa (716.01)
 *   POST   /regra_ibscbs               nova (716.02)
 *   PUT    /regra_ibscbs/:id           alterar (716.03)
 *   DELETE /regra_ibscbs/:ids          excluir, tudo ou nada (716.04)
 *
 * Empresas (filiais): o usuário vê as regras de todas as empresas e as das empresas liberadas a ele
 * (utils/filiais_usuario.js); a de outra empresa responde 404. O cálculo do imposto não muda.
 */

const PERMISSOES = {
	consultar: ['716.01', 'Consultar', 'consultar as regras de IBS e CBS'],
	nova: ['716.02', 'Nova', 'cadastrar regras de IBS e CBS'],
	alterar: ['716.03', 'Alterar', 'alterar regras de IBS e CBS'],
	excluir: ['716.04', 'Excluir', 'excluir regras de IBS e CBS'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Federais &gt; 716 - Regras IBS/CBS';
const SEM_TABELA = 'Este banco ainda não tem as tabelas das regras de IBS e CBS. Atualize o SAX desktop e abra a tela de novo.';

const ROTULOS = {
	descricao: 'Descrição', documento: 'Documento fiscal', operacao: 'Operação', empresa: 'Empresa', emitente: 'Emitente', destinatario: 'Destinatário',
	origens: 'Origem da mercadoria', destino: 'UFs e cidades', transacoes: 'Transações', produtos: 'Produtos', servicos: 'Serviços', atividades: 'Atividades (CNAE)',
	tributacao: 'Tributação', regular: 'Tributação regular',
};
const LOG = { tabela: 'regra_ibscbs', entidade: 'Regra de IBS e CBS', rotulos: ROTULOS };
const t = servico.tabelas;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

const tabelaAusente = (e) => /regra_ibscbs|ibscbs/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Regras de IBS e CBS: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const num = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const itensLog = (itens) => itens.map((x) => `${x.codigo} - ${x.nome}`).join(', ').slice(0, 2000);
const simNao = (v) => (v === 'S' ? 'sim' : 'não');

/** Regra como aparece no log: uma linha por parte. */
function paraLog(r) {
	if (!r) return null;
	const tx = r.textos;
	const tributo = (rotulo, x) => `${rotulo} ${num(x.aliquota)}%${x.reducao ? ` (redução ${num(x.reducao)}%, efetiva ${num(x.efetiva)}%)` : ''}${x.diferimento ? `, diferimento ${num(x.diferimento)}%` : ''}${x.devolucao === 'S' ? ', devolução' : ''}`;
	const tr = r.tributacao;
	const base = {
		descricao: r.descricao, documento: t.DOCUMENTOS[r.documento], empresa: tx.empresa,
		tributacao: `CST ${tr.cst}; classificação ${tr.classificacao_texto.slice(0, 120)}; ${tributo('IBS estadual', tr.ibs_estadual)}; ${tributo('IBS municipal', tr.ibs_municipal)}; ${tributo('CBS', tr.cbs)}`,
		regular: r.regular.exigida ? `CST ${r.regular.cst}; ${r.regular.classificacao_texto.slice(0, 120)}; IBS UF ${num(r.regular.ibs_estadual)}%, IBS mun. ${num(r.regular.ibs_municipal)}%, CBS ${num(r.regular.cbs)}%` : 'Não exigida',
	};
	if (r.documento === 'CTE') return { ...base, destinatario: tx.destinatario, destino: tx.destino };
	const p = r.produtos;
	let produtos = tx.produtos;
	if (p.tipo === 'E') produtos = `Específica (${t.LISTAS_PRODUTO[p.lista].toLowerCase()}): ${itensLog(p.itens)}`;
	if (p.tipo === 'C') {
		const c = p.condicional;
		const n = c.nomes || {};
		const filtros = [['grupo', 'grupo'], ['subgrupo', 'subgrupo'], ['marca', 'marca'], ['classificacao_fiscal', 'classif. fiscal']]
			.filter(([k]) => c[k]).map(([k, rotulo]) => `${rotulo} ${c[k]}${n[k] ? ` - ${n[k]}` : ''}`);
		produtos = `Condicional: ${filtros.join('; ') || 'todos'}; tipos: ${t.TIPOS_PRODUTO.filter((_, i) => c.tipos[i]).join(', ')}`;
	}
	return {
		...base, operacao: tx.operacao, emitente: tx.emitente, destinatario: tx.destinatario,
		origens: r.origens.length ? r.origens.join(', ') : 'Todas',
		destino: r.localidades.tipo === 'E' ? `${tx.destino}: ${itensLog(r.localidades.itens)}`.slice(0, 2000) : tx.destino,
		transacoes: r.transacoes.tipo === 'E' ? `Específicas: ${itensLog(r.transacoes.itens)}` : tx.transacoes,
		produtos: produtos.slice(0, 2000),
		servicos: r.servicos.tipo === 'C' ? `Específicos: ${itensLog(r.servicos.itens.map((x) => ({ ...x, codigo: `${x.tipo}${x.codigo}` })))}` : tx.servicos,
		atividades: r.atividades.tipo === 'E' ? `Específicas: ${itensLog(r.atividades.itens)}` : tx.atividades,
	};
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql), filiais: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as regras de IBS e CBS');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const liberadas = await filiais.permitidas(req);
		const [empresas, ctx] = await Promise.all([servico.opcoesEmpresas(liberadas).catch(() => []), servico.contexto()]);
		const csts = ctx.listaSituacoes.map((s) => ({ valor: s.cst, texto: `${s.cst} - ${s.descricao}` }));
		const opcoes = servico.catalogo.opcoesFiltro(empresas, csts);
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({
			campos, atalhos: servico.catalogo.ATALHOS, empresas,
			tela: {
				documentos: t.DOCUMENTOS, transacoes: t.TRANSACOES, atividades: t.ATIVIDADES, sim_nao: t.SIM_NAO, ufs: t.UFS,
				regimes_emitente: t.REGIMES_EMITENTE, regimes_destinatario: t.REGIMES_DESTINATARIO, origens: t.ORIGENS, tipos_produto: t.TIPOS_PRODUTO,
				aplicacoes_produto: t.APLICACOES_PRODUTO, listas_produto: t.LISTAS_PRODUTO, aplicacoes_servico: t.APLICACOES_SERVICO, tipos_servico: t.TIPOS_SERVICO,
				aplicacoes_local: t.APLICACOES_LOCAL, aplicacoes_transacao: t.APLICACOES_TRANSACAO, aplicacoes_atividade: t.APLICACOES_ATIVIDADE,
				tributos: t.TRIBUTOS, aliquotas_padrao: aliquotasDaData(), tributacao_regular_exigida: t.TRIBUTACAO_REGULAR_EXIGIDA,
				situacoes: ctx.listaSituacoes, classificacoes: ctx.listaClassificacoes, tipos_item: ctx.tiposItem, documentos: ctx.documentos, servico: ctx.servico,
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
		if (!r) return res.status(404).json({ message: 'Regra de IBS e CBS não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a regra de IBS e CBS');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {}, { filiais: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Regra ${depois.codigo} - ${depois.descricao} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a regra de IBS e CBS');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0), { filiais: await filiais.permitidas(req) });
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidas.length} regra(s) de IBS e CBS excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as regras de IBS e CBS');
	}
};

module.exports.paraLog = paraLog;
