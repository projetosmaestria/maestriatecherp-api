const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const documentos = require('../../services/geral/documento_gnre');
const filtrosDocumento = require('./documento_gnre_filtros');

/*
 * Tributações > Documentos GNRe: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/documento_gnre.js.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > 701 - Documentos GNRe
// (o desktop conferia a 696.04, de Comissão marketplace, no Excluir)
const PERMISSAO = {
	consultar: { codigo: '701.01', funcao: 'Consulta (701.01)', acao: 'consultar' },
	novo: { codigo: '701.02', funcao: 'Novo (701.02)', acao: 'cadastrar' },
	alterar: { codigo: '701.03', funcao: 'Alterar (701.03)', acao: 'alterar' },
	excluir: { codigo: '701.04', funcao: 'Excluir (701.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 701 - Documentos GNRe';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'documentos_gnre', entidade: 'Documento GNRe', rotulos: {
	uf: 'UF', receita: 'Receita', codigo_gnre: 'Código', descricao: 'Descrição', tipo_documento: 'Tipo do documento', campo_extra: 'Campo extra GNRe',
} };
const paraLog = ({ uf, receita, codigo_gnre, descricao, tipo_documento_nome, campo_extra }) => ({ uf, receita, codigo_gnre, descricao, tipo_documento: tipo_documento_nome, campo_extra });
const titulo = (d) => `${d.uf} ${d.receita}/${d.codigo_gnre} - ${d.descricao}`;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} documentos GNRe.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof documentos.ErroDocumentoGnre) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Documentos GNRe: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Executa uma ação já com a permissão e o tratamento de erro. */
const comPermissao = (permissao, contexto, executar) => async (req, res) => {
	try {
		if (await barrarSemPermissao(req, res, permissao)) return;
		await executar(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** GET /documento_gnre — listagem (uf, texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = comPermissao(PERMISSAO.consultar, 'carregar os documentos GNRe',
	async (req, res) => res.json(await documentos.listar(req.query, { permitido: await filtrosDocumento.permitido(req) })));

/** GET /documento_gnre/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosDocumento.catalogo(req, res);

/** GET /documento_gnre/campos_extras?uf= — campos extras GNRe da UF, para o formulário. */
module.exports.camposExtras = comPermissao(PERMISSAO.consultar, 'buscar os campos extras GNRe',
	async (req, res) => res.json(await documentos.buscarCamposExtras(req.query)));

module.exports.read = comPermissao(PERMISSAO.consultar, 'carregar o documento GNRe',
	async (req, res) => res.json(await documentos.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0)));

module.exports.create = comPermissao(PERMISSAO.novo, 'cadastrar o documento GNRe', async (req, res) => {
	const documento = await documentos.incluir(req.body);
	await auditoria.registrar(req, { ...LOG, registroId: documento.codigo, acao: 'I', depois: paraLog(documento), descricao: titulo(documento) });
	res.status(201).json(documento);
});

module.exports.update = comPermissao(PERMISSAO.alterar, 'alterar o documento GNRe', async (req, res) => {
	const { antes, depois } = await documentos.alterar(req.params.id, req.body);
	await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: titulo(depois) });
	res.json(depois);
});

/** DELETE /documento_gnre/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = comPermissao(PERMISSAO.excluir, 'excluir o(s) documento(s) GNRe', async (req, res) => {
	const excluidos = await documentos.excluir(req.params.id);
	for (const documento of excluidos) {
		await auditoria.registrar(req, { ...LOG, registroId: documento.codigo, acao: 'E', antes: paraLog(documento), descricao: titulo(documento) });
	}
	res.json({ message: excluidos.length === 1 ? `Documento GNRe ${titulo(excluidos[0])} excluído.` : `${excluidos.length} documentos GNRe excluídos.` });
});

module.exports.PERMISSAO = PERMISSAO;
