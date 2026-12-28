const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const filiais = require('../../utils/filiais_usuario');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/regra_comissao');

/*
 * Venda e Faturamento > Cadastros > Regras de comissão (TForm_RegrasComis / TCad_RegraComis do desktop): só a parte
 * HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em services/vendas/regra_comissao.
 *
 *   GET    /regra_comissao             listagem (360.01)
 *   GET    /regra_comissao/filtros     catálogo do filtro avançado e as dimensões/opções para a tela
 *   GET    /regra_comissao/busca/:dim  itens para as listas de aplicação (?lista=&texto=)
 *   GET    /regra_comissao/:id         regra completa (360.01)
 *   POST   /regra_comissao             nova (360.02)
 *   PUT    /regra_comissao/:id         alterar (360.03)
 *   DELETE /regra_comissao/:ids        excluir, tudo ou nada (360.04)
 * Cada usuário vê as regras das empresas liberadas a ele (services/geral/regras_filiais.js).
 */

const PERMISSOES = {
	consultar: ['360.01', 'Consultar', 'consultar as regras de comissão'],
	nova: ['360.02', 'Nova', 'cadastrar regras de comissão'],
	alterar: ['360.03', 'Alterar', 'alterar regras de comissão'],
	excluir: ['360.04', 'Excluir', 'excluir regras de comissão'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 360 - Regras de aplicação de comissão';

const ROTULOS = {
	descricao: 'Descrição', comissao: 'Comissão (%)', tipo_percentual: 'Tipo do percentual', calculo: 'Cálculo', faixas: 'Faixas de valor', condicoes: 'Condições',
	...Object.fromEntries(servico.regras.DIMENSOES.map((d) => [d.chave, d.rotulo])),
};
const LOG = { tabela: 'regras_comis', entidade: 'Regra de comissão', rotulos: ROTULOS };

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
	console.error(`Regras de comissão: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const num = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const APLIC = servico.regras.APLICACOES;

/** Regra como aparece no log: uma linha por dimensão ("Específica: 12 - FULANO, 15 - BELTRANO"). */
function paraLog(r) {
	if (!r) return null;
	const sn = (v) => (v === 'S' ? 'sim' : 'não');
	const dims = Object.fromEntries(servico.regras.DIMENSOES.map((d) => {
		const a = r.aplicacao[d.chave];
		const lista = d.sub && a.tipo === 'E' ? ` (${d.listas[a.lista].rotulo.toLowerCase()})` : '';
		const itens = a.itens.length ? `: ${a.itens.map((x) => `${x.codigo} - ${x.nome}`).join(', ')}` : '';
		return [d.chave, `${APLIC[a.tipo] || a.tipo}${lista}${itens}`.slice(0, 2000)];
	}));
	return {
		descricao: r.descricao, comissao: r.comissao, tipo_percentual: r.tipo_percentual === 'V' ? 'Variável' : 'Fixo',
		calculo: `incidência ${num(r.incidencia)}%; LBV ${r.usar_lbv === 'S' ? num(r.lbv_base) : 'não'}; teto ${sn(r.limitar_teto)}; venda ${r.venda_compartilhada === 'C' ? `compartilhada (${r.base_compartilhada === 'R' ? 'replicar' : 'dividir'} a base)` : 'geral'}; indicação ${sn(r.indicacao)}; crédito ao cliente ${sn(r.gerar_credito)}; descontar ICMS ${sn(r.descontar_icms_base)}`,
		faixas: r.faixa_valor === 'S' ? r.faixas.map((f) => `até ${num(f.ate)}: ${num(f.percentual)}%`).join('; ') : '',
		condicoes: r.texto_condicoes.join('; '), ...dims,
	};
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql), filiais: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as regras de comissão');
	}
};

module.exports.filtros = function (req, res) {
	try {
		const opcoes = servico.catalogo.opcoes();
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		const dimensoes = servico.regras.DIMENSOES.map((d) => ({ chave: d.chave, rotulo: d.rotulo, aplicacoes: d.aplicacoes, listas: d.listas, padrao_lista: d.padraoLista || '' }));
		res.json({ campos, atalhos: servico.catalogo.ATALHOS, dimensoes, opcoes: servico.regras.OPCOES, aplicacoes: APLIC });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.busca = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await servico.buscar(req.params.dimensao, req.query.lista, req.query, await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'buscar os itens da lista');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id), null, { filiais: await filiais.permitidas(req) });
		if (!r) return res.status(404).json({ message: 'Regra de comissão não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a regra de comissão');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {}, { filiais: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Regra ${depois.codigo} - ${depois.descricao} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a regra de comissão');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0), { filiais: await filiais.permitidas(req) });
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidas.length} regra(s) de comissão excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as regras de comissão');
	}
};
