const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/caracteristica');

/*
 * Venda e Faturamento > Cadastros > Produtos > Características (TForm_Caracteristicas / TCad_Caracteristica do
 * desktop): só a parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em
 * services/vendas/caracteristica. A rota antiga /caracteristica continua como estava.
 *
 *   GET    /caracteristica_cadastro            listagem (079.01)
 *   GET    /caracteristica_cadastro/filtros    catálogo do filtro avançado
 *   GET    /caracteristica_cadastro/:id        característica com o uso (079.01)
 *   POST   /caracteristica_cadastro            nova (079.02)
 *   PUT    /caracteristica_cadastro/:id        alterar (079.03)
 *   DELETE /caracteristica_cadastro/:ids       excluir, tudo ou nada (079.04)
 */

const PERMISSOES = {
	consultar: ['079.01', 'Consultar', 'consultar as características de produtos'],
	nova: ['079.02', 'Nova', 'cadastrar características de produtos'],
	alterar: ['079.03', 'Alterar', 'alterar características de produtos'],
	excluir: ['079.04', 'Excluir', 'excluir características de produtos'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 079 - Características';
const ROTULOS = { descricao: 'Descrição', descricao_reduzida: 'Descrição reduzida', unidade: 'Unidade', tipo: 'Tipo' };
const LOG = { tabela: 'caracteristicas', entidade: 'Característica', rotulos: ROTULOS };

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
	console.error(`Características: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const paraLog = (c) => (c ? { descricao: c.descricao, descricao_reduzida: c.descricao_reduzida, unidade: c.unidade, tipo: servico.regras.TIPOS[c.tipo] || c.tipo } : null);

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas(await servico.opcoesBanco());
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as características');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const opcoes = servico.catalogo.opcoes();
		const campos = catalogoPublico(servico.catalogo.campos(await servico.opcoesBanco())).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos, atalhos: servico.catalogo.ATALHOS, tipos: servico.regras.TIPOS, limites: servico.regras.LIMITES });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const c = await servico.ler(codigoDe(req.params.id));
		if (!c) return res.status(404).json({ message: 'Característica não encontrada.' });
		res.json({ ...c, historico_id: helper.verificarCodificarPk(c.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a característica');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Característica ${depois.codigo} - ${depois.descricao} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a característica');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0));
		for (const c of excluidas) await auditoria.registrar(req, { ...LOG, registroId: c.codigo, acao: 'E', antes: paraLog(c), descricao: `${c.codigo} - ${c.descricao}` });
		res.json({ message: `${excluidas.length} característica(s) excluída(s).`, excluidas: excluidas.map((c) => c.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as características');
	}
};
