const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const parametros = require('../../services/geral/parametros_api');

/*
 * Parâmetros > Parâmetros da API (470 - API SAX; desktop uFrmConsultaParametroAPISAX/uFrmParametrosAPISAX).
 * Só a parte HTTP: permissões, respostas, auditoria e log do desktop. As regras ficam em services/geral/parametros_api.
 *
 *   GET    /parametros_api/opcoes                 catálogo da tela (recursos, situações, opções) e empresas
 *   GET    /parametros_api/faturamento/:empresa   transações/séries/setores do faturamento de pedido de compra
 *   GET    /parametros_api/token                  um token novo (não grava)
 *   GET    /parametros_api/                       listagem (token mascarado)
 *   GET    /parametros_api/:id                    um parâmetro completo (sem a senha)
 *   POST   /parametros_api/                       inclui (470.02)
 *   PUT    /parametros_api/:id                    altera (470.03)
 *   DELETE /parametros_api/:id                    exclui com as listas (470.04)
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; 470 - MaestriaTech API';
const PERMISSOES = {
	acessar: { codigo: '470.01', funcao: 'Acessar (470.01)', acao: 'consultar os parâmetros da API' },
	novo: { codigo: '470.02', funcao: 'Novo (470.02)', acao: 'cadastrar parâmetros da API' },
	alterar: { codigo: '470.03', funcao: 'Alterar (470.03)', acao: 'alterar parâmetros da API' },
	excluir: { codigo: '470.04', funcao: 'Excluir (470.04)', acao: 'excluir parâmetros da API' },
};

const LOG = {
	tabela: 'parametro_api_sax', entidade: 'Parâmetro da API',
	rotulos: {
		descricao: 'Descrição', token: 'Token', usuario: 'Usuário (Basic Auth)', ativo: 'Ativo', fila_ativa: 'Fila ativa', pedido_fila: 'Pedidos da fila',
		produto_fila: 'Produtos da fila', atualizar_cliente: 'Atualizar dados do cliente', identificacao: 'Identificar produtos',
		situacoes_compra: 'Situações de pedido de compra', situacoes_venda: 'Situações de pedido de venda', permissoes: 'Permissões',
		permitir: 'Permitir todos', empresas: 'Empresas', marcas: 'Marcas', fornecedores: 'Fornecedores', setores: 'Setores de estoque',
		centros_custo: 'Centros de custo', setores_fila: 'Setores da fila', tabelas_preco: 'Tabelas de preço da fila', faturamento: 'Faturamento de pedido de compra',
	},
};

const recusa = (p) => ({
	message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.funcao}</small>`,
	permissao: p.codigo,
});

function responderErro(res, erro, contexto) {
	if (erro instanceof parametros.ErroParametroApi) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
	if (bancoOcupado(erro)) return res.status(503).json({ message: MENSAGEM_OCUPADO });
	console.error(`Parâmetros da API: erro ao ${contexto}:`, erro.message);
	return res.status(statusDoErro(erro)).json({ message: `Erro ao ${contexto}.` });
}

/** Rota protegida pela permissão e com o erro padronizado. */
const rota = (chave, contexto, fn) => async (req, res) => {
	try {
		if (!(await helper.verificarPermissao(PERMISSOES[chave].codigo, req.userId))) return res.status(403).json(recusa(PERMISSOES[chave]));
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

const idDe = (v) => {
	const n = Number(helper.verificarDecodificarPk(String(v ?? '')));
	return Number.isInteger(n) && n > 0 ? n : 0;
};

async function gravarLogs(req, logs) {
	for (const [acao, texto] of logs || []) await auditoria.logDesktop(req, acao, texto);
}

module.exports.opcoes = rota('acessar', 'carregar a tela de parâmetros da API', async (req, res) => {
	res.json(await parametros.opcoes());
});

module.exports.faturamento = rota('acessar', 'carregar as transações da empresa', async (req, res) => {
	const empresa = idDe(req.params.empresa);
	if (!empresa) return res.status(422).json({ message: 'Informe a empresa.' });
	res.json(await parametros.opcoesFaturamento(empresa));
});

module.exports.token = rota('acessar', 'gerar o token', async (req, res) => {
	res.json({ token: parametros.regras.novoToken() });
});

module.exports.index = rota('acessar', 'carregar os parâmetros da API', async (req, res) => {
	res.json(await parametros.listar(req.query));
});

module.exports.ver = rota('acessar', 'carregar o parâmetro da API', async (req, res) => {
	const id = idDe(req.params.id);
	const dados = id ? await parametros.ler(id) : null;
	if (!dados) return res.status(404).json({ message: 'Parâmetro da API não encontrado.' });
	res.json(dados);
});

const gravar = (novo) => async (req, res) => {
	const id = novo ? 0 : idDe(req.params.id);
	if (!novo && !id) return res.status(404).json({ message: 'Parâmetro da API não encontrado.' });
	const r = await parametros.salvar(id, req.body || {});
	const depois = r.senha_alterada ? { ...r.depois, senha: 'alterada' } : r.depois;
	await auditoria.registrar(req, { ...LOG, rotulos: { ...LOG.rotulos, senha: 'Senha (Basic Auth)' }, registroId: r.id, acao: novo ? 'I' : 'A', antes: r.antes, depois });
	await gravarLogs(req, r.logs);
	res.status(novo ? 201 : 200).json({ message: novo ? 'Parâmetro da API cadastrado com sucesso!' : 'Parâmetro da API alterado com sucesso!', id: r.id });
};
module.exports.novo = rota('novo', 'gravar o parâmetro da API', gravar(true));
module.exports.alterar = rota('alterar', 'gravar o parâmetro da API', gravar(false));

module.exports.excluir = rota('excluir', 'excluir o parâmetro da API', async (req, res) => {
	const id = idDe(req.params.id);
	if (!id) return res.status(404).json({ message: 'Parâmetro da API não encontrado.' });
	const r = await parametros.excluir(id);
	await auditoria.registrar(req, { ...LOG, registroId: r.id, acao: 'E', antes: r.antes });
	await gravarLogs(req, r.logs);
	res.json({ message: 'Parâmetro da API excluído com sucesso!', id: r.id });
});

module.exports.PERMISSOES = PERMISSOES;
