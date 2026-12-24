const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/regra_cofins');

/*
 * Venda e Faturamento > Tributações > Regras de Cofins, PIS/Pasep e CSLL (TForm_RegrasCofins / TCad_RegraCofins do
 * desktop): só a parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em
 * services/geral/regra_cofins.
 *
 *   GET    /regra_cofins               listagem (355.01)
 *   GET    /regra_cofins/filtros       catálogo do filtro avançado e as opções da tela
 *   GET    /regra_cofins/busca/:lista  itens para as listas (P, C, G, Z, S, GS, CF, T, F)
 *   GET    /regra_cofins/:id           regra completa (355.01)
 *   POST   /regra_cofins               nova (355.02)
 *   PUT    /regra_cofins/:id           alterar (355.03)
 *   DELETE /regra_cofins/:ids          excluir, tudo ou nada (355.04)
 */

const PERMISSOES = {
	consultar: ['355.01', 'Consultar', 'consultar as regras de Cofins, PIS/Pasep e CSLL'],
	nova: ['355.02', 'Nova', 'cadastrar regras de Cofins, PIS/Pasep e CSLL'],
	alterar: ['355.03', 'Alterar', 'alterar regras de Cofins, PIS/Pasep e CSLL'],
	excluir: ['355.04', 'Excluir', 'excluir regras de Cofins, PIS/Pasep e CSLL'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Federais &gt; 355 - Regras de tributação do Cofins, PIS/Pasep e CSLL';
const SEM_TABELA = 'Este banco ainda não tem as tabelas das regras de Cofins, PIS/Pasep e CSLL. Atualize o SAX desktop e abra a tela de novo.';

const ROTULOS = {
	descricao: 'Descrição', operacao: 'Transação', emitente: 'Emitente', destinatario: 'Destinatário', destino: 'UFs do destinatário', produtos: 'Produtos',
	servicos: 'Serviços', cfop: 'CFOP', transacoes: 'Transações', pis: 'PIS/Pasep', cofins: 'Cofins', csll: 'CSLL', outros: 'Frete e retenção',
};
const LOG = { tabela: 'regras_cofins', entidade: 'Regra de Cofins, PIS/Pasep e CSLL', rotulos: ROTULOS };
const t = servico.tabelas;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

const tabelaAusente = (e) => /regras_cofins|itens_regra_cofins/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Regras de Cofins: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const num = (v, casas = 2) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const itensLog = (itens) => itens.map((x) => `${x.codigo}${x.filial ? `/${x.filial}` : ''} - ${x.nome}`).join(', ');
const simNao = (v) => (v === 'S' ? 'sim' : 'não');

/** PIS ou Cofins como aparece no log. */
function contribuicaoLog(c) {
	return `${num(c.aliquota)}%; CST ${c.cst}; ICMS na base ${simNao(c.icms_na_base)}; IPI na base ${simNao(c.ipi_na_base)}; II na base ${simNao(c.ii_na_base)}; `
		+ `outras despesas na base ${simNao(c.outras_na_base)}; subtrai ICMS ST ${simNao(c.subtrair_st)}; soma no total ${simNao(c.somar_total)}`
		+ `${c.justificativa ? `; justificativa: ${c.justificativa}` : ''}`;
}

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
		const filtros = [['grupo', 'grupo'], ['subgrupo', 'subgrupo'], ['marca', 'marca'], ['classificacao_fiscal', 'classif. fiscal'], ['fornecedor', 'fornecedor']]
			.filter(([k]) => c[k]).map(([k, rotulo]) => `${rotulo} ${c[k]}${n[k] ? ` - ${n[k]}` : ''}`);
		produtos = `Condicional: ${filtros.join('; ') || 'todos'}; tipos: ${t.TIPOS_PRODUTO.filter((_, i) => c.tipos[i]).join(', ')}`;
	}
	const s = r.servicos;
	const especifica = (parte, texto) => (parte.tipo === 'E' ? `Específica: ${itensLog(parte.itens)}` : texto);
	return {
		descricao: r.descricao, operacao: tx.operacao, emitente: tx.emitente, destinatario: tx.destinatario, destino: tx.destino,
		produtos: produtos.slice(0, 2000),
		servicos: (s.tipo === 'E' ? `Específica (${t.LISTAS_SERVICO[s.lista].rotulo.toLowerCase()}): ${itensLog(s.itens)}` : tx.servicos).slice(0, 2000),
		cfop: especifica(r.cfop, tx.cfop).slice(0, 2000), transacoes: especifica(r.transacoes, tx.transacoes).slice(0, 2000),
		pis: contribuicaoLog(r.pis).slice(0, 2000), cofins: contribuicaoLog(r.cofins).slice(0, 2000),
		csll: `${num(r.csll.aliquota)}%; totaliza PIS/Cofins na CSLL ${simNao(r.totaliza_csll)}${r.csll.justificativa ? `; justificativa: ${r.csll.justificativa}` : ''}`.slice(0, 2000),
		outros: `frete, seguro e outras despesas na base ${simNao(r.frete_base)}; retém ${simNao(r.reter)}${r.reter === 'S' ? ` acima de R$ ${num(r.valor_minimo_retencao)}` : ''}`,
	};
}

module.exports.paraLog = paraLog;

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as regras de Cofins, PIS/Pasep e CSLL');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const opcoes = servico.catalogo.opcoesFiltro();
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		const e = await servico.estrutura().catch(() => ({ uf: true, ausentes: [] }));
		res.json({
			campos, atalhos: servico.catalogo.ATALHOS,
			tela: {
				transacoes: t.TRANSACOES, locais: t.LOCAIS, regimes: t.REGIMES, pessoas: t.PESSOAS, atividades: t.ATIVIDADES, sim_nao: t.SIM_NAO, ufs: t.UFS,
				csts: t.CSTS, aplicacoes_produto: t.APLICACOES_PRODUTO, listas_produto: t.LISTAS_PRODUTO, aplicacoes_servico: t.APLICACOES_SERVICO,
				listas_servico: t.LISTAS_SERVICO, aplicacoes_cfop: t.APLICACOES_CFOP, aplicacoes_transacao: t.APLICACOES_TRANSACAO, tipos_produto: t.TIPOS_PRODUTO,
				// Banco antigo: sem a tabela das UFs ou sem algumas colunas (a tela esconde o que não grava)
				tem_uf: e.uf, ausentes: e.ausentes,
			},
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.busca = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await servico.buscar(String(req.params.lista || '').toUpperCase(), req.query, await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'buscar os itens da lista');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id), null, { filiais: await filiais.permitidas(req) });
		if (!r) return res.status(404).json({ message: 'Regra de Cofins, PIS/Pasep e CSLL não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a regra de Cofins, PIS/Pasep e CSLL');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {}, { filiais: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Regra ${depois.codigo} - ${depois.descricao} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a regra de Cofins, PIS/Pasep e CSLL');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0), { filiais: await filiais.permitidas(req) });
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidas.length} regra(s) de Cofins, PIS/Pasep e CSLL excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as regras de Cofins, PIS/Pasep e CSLL');
	}
};
