const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/excecao_bloqueio');

/*
 * Venda e Faturamento > Cadastros > Exceções de bloqueio de vendas (TForm_RegrasLiberaVenda / TCad_RegraLiberaVenda do
 * desktop): só a parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em
 * services/vendas/excecao_bloqueio.
 *
 *   GET    /excecao_bloqueio                 listagem (361.01)
 *   GET    /excecao_bloqueio/filtros         catálogo do filtro avançado, dimensões, etapas e opções
 *   GET    /excecao_bloqueio/busca/:dim      itens para as listas de aplicação (?lista=&texto=)
 *   GET    /excecao_bloqueio/:id             exceção completa (361.01)
 *   POST   /excecao_bloqueio                 nova (361.02)
 *   PUT    /excecao_bloqueio/:id             alterar (361.03)
 *   PATCH  /excecao_bloqueio/:ids/situacao   ativar ou inativar (361.03)
 *   DELETE /excecao_bloqueio/:ids            excluir, tudo ou nada (361.04)
 */

const PERMISSOES = {
	consultar: ['361.01', 'Consultar', 'consultar as exceções de bloqueio de vendas'],
	nova: ['361.02', 'Nova', 'cadastrar exceções de bloqueio de vendas'],
	alterar: ['361.03', 'Alterar', 'alterar exceções de bloqueio de vendas'],
	excluir: ['361.04', 'Excluir', 'excluir exceções de bloqueio de vendas'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 361 - Regras de liberação de venda';

const ROTULOS = {
	descricao: 'Descrição', ativo: 'Ativa', etapas: 'Libera em', condicoes: 'Validade e valores',
	...Object.fromEntries(servico.regras.DIMENSOES.map((d) => [d.chave, d.rotulo])),
};
const LOG = { tabela: 'regras_liberacao', entidade: 'Exceção de bloqueio de vendas', rotulos: ROTULOS };
const APLIC = servico.regras.APLICACOES;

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
	console.error(`Exceções de bloqueio: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const codigosDe = (v) => String(v).split(',').map(codigoDe).filter((n) => n > 0);

/** Exceção como aparece no log: uma linha por dimensão ("Específica (clientes): 12 - FULANO, 15 - BELTRANO"). */
function paraLog(r) {
	if (!r) return null;
	const dims = Object.fromEntries(servico.regras.DIMENSOES.map((d) => {
		const a = r.aplicacao[d.chave];
		const lista = d.sub && a.tipo === 'E' ? ` (${d.listas[a.lista].rotulo.toLowerCase()})` : '';
		const itens = a.itens.length ? `: ${a.itens.map((x) => `${x.codigo} - ${x.nome}`).join(', ')}` : '';
		return [d.chave, `${APLIC[a.tipo] || a.tipo}${lista}${itens}`.slice(0, 2000)];
	}));
	return {
		descricao: r.descricao, ativo: r.ativo === 'S' ? 'Sim' : 'Não', etapas: r.texto_etapas.join(', '),
		condicoes: r.texto_condicoes.join('; ') || 'Sem validade nem faixa de valores', ...dims,
	};
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as exceções de bloqueio de vendas');
	}
};

module.exports.filtros = function (req, res) {
	try {
		const opcoes = servico.catalogo.opcoes();
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		const dimensoes = servico.regras.DIMENSOES.map((d) => ({ chave: d.chave, rotulo: d.rotulo, aplicacoes: d.aplicacoes, listas: d.listas, padrao_lista: d.padraoLista || '' }));
		const etapas = servico.regras.ETAPAS.map(({ chave, rotulo, curto }) => ({ chave, rotulo, curto }));
		res.json({ campos, atalhos: servico.catalogo.ATALHOS, dimensoes, etapas, opcoes: servico.regras.OPCOES, aplicacoes: APLIC });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.busca = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await servico.buscar(req.params.dimensao, req.query.lista, req.query));
	} catch (erro) {
		responderErro(res, erro, 'buscar os itens da lista');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Exceção de bloqueio não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a exceção de bloqueio');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Exceção ${depois.codigo} - ${depois.descricao} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a exceção de bloqueio');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.situacao = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const ativo = (req.body || {}).ativo === 'S' ? 'S' : 'N';
		const alteradas = await servico.alterarSituacao(codigosDe(req.params.id), ativo);
		for (const { antes, depois } of alteradas) {
			await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		}
		res.json({ message: `${alteradas.length} exceção(ões) ${ativo === 'S' ? 'ativada(s)' : 'inativada(s)'}.`, alteradas: alteradas.map((a) => a.depois.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'alterar a situação das exceções');
	}
};

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(codigosDe(req.params.id));
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidas.length} exceção(ões) de bloqueio excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as exceções de bloqueio');
	}
};
