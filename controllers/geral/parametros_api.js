const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const parametros = require('../../services/geral/parametros_api');
const filtros = require('../../services/geral/parametros_api/filtros');
const senhas = require('../../services/geral/confirmar_senha');
const { avisarSupervisores } = require('../../services/geral/token_integracao');
const filiais = require('../../utils/filiais_usuario');
const { respondeuFiltroInvalido } = require('../../utils/listagem_cadastro');

/*
 * Parâmetros > Parâmetros da API (470 - API SAX; desktop uFrmConsultaParametroAPISAX/uFrmParametrosAPISAX).
 * Só a parte HTTP: permissões, respostas, auditoria e log do desktop. As regras ficam em services/geral/parametros_api.
 *
 *   GET    /parametros_api/opcoes                 catálogo da tela (tipos, situações, opções, rotas de integração) e empresas
 *   GET    /parametros_api/filtros                campos do filtro avançado e filtros prontos
 *   GET    /parametros_api/colaboradores_integracao  usuários de integração (para escolher o do token)
 *   POST   /parametros_api/colaborador_integracao    cria um usuário de integração (470.02 + 003.02)
 *   GET    /parametros_api/faturamento/:empresa   transações/séries/setores do faturamento de pedido de compra
 *   GET    /parametros_api/token                  um token novo (não grava)
 *   GET    /parametros_api/                       listagem (token mascarado; filtro avançado, colunas e ordem)
 *   GET    /parametros_api/:id                    um parâmetro completo (sem a senha e sem o token)
 *   POST   /parametros_api/:id/token              { senha } o token completo: só supervisor ou acesso restrito, com a
 *                                                 própria senha; fica no histórico e avisa os supervisores no sino
 *   POST   /parametros_api/:id/novo_token         gera um token novo (470.05); o de integração anterior vale 7 dias
 *   POST   /parametros_api/:id/converter          converte em token de integração (470.03 + 470.05)
 *   POST   /parametros_api/                       inclui (470.02); devolve o token de integração novo
 *   PUT    /parametros_api/:id                    altera (470.03)
 *   DELETE /parametros_api/:id                    exclui com as listas (470.04)
 *
 * Tokens: APLICACAO (SAX Web, aplicativo, SAX Separação — com o login do usuário) e INTEGRACAO (ligado a um
 * colaborador de integração; services/geral/token_integracao.js). Permissões e filiais são as do usuário.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; 470 - MaestriaTech API';
const PERMISSOES = {
	acessar: { codigo: '470.01', funcao: 'Acessar (470.01)', acao: 'consultar os parâmetros da API' },
	novo: { codigo: '470.02', funcao: 'Novo (470.02)', acao: 'cadastrar parâmetros da API' },
	alterar: { codigo: '470.03', funcao: 'Alterar (470.03)', acao: 'alterar parâmetros da API' },
	excluir: { codigo: '470.04', funcao: 'Excluir (470.04)', acao: 'excluir parâmetros da API' },
	token: { codigo: '470.05', funcao: 'Ver / gerar novo token (470.05)', acao: 'gerar um novo token da API' },
};

const CAMINHO_COLABORADOR = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; 003 - Vendedores';

const LOG = {
	tabela: 'parametro_api_sax', entidade: 'Parâmetro da API',
	rotulos: {
		descricao: 'Descrição', tipo: 'Tipo do token', usuario: 'Usuário (Basic Auth)', ativo: 'Ativo', fila_ativa: 'Fila ativa', pedido_fila: 'Pedidos da fila',
		produto_fila: 'Produtos da fila', atualizar_cliente: 'Atualizar dados do cliente', identificacao: 'Identificar produtos',
		situacoes_compra: 'Situações de pedido de compra', situacoes_venda: 'Situações de pedido de venda',
		colaborador: 'Usuário de integração', validade: 'Validade', direto_ate: 'Token direto aceito até',
		limite_minuto: 'Limite por minuto', ips_permitidos: 'IPs permitidos',
		setores_fila: 'Setores da fila', tabelas_preco: 'Tabelas de preço da fila', faturamento: 'Faturamento de pedido de compra',
	},
};

const recusa = (p) => ({
	message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.funcao}</small>`,
	permissao: p.codigo,
});

function responderErro(res, erro, contexto) {
	if (respondeuFiltroInvalido(erro, res)) return res;
	if (erro instanceof senhas.ErroSenha) return res.status(erro.status).json({ message: erro.message, campo: 'senha' });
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

/*
 * As respostas que levam o token completo saem com res.send(JSON.stringify(...)): o filtro de credenciais do res.json
 * (utils/credenciais.js) tira todo campo "token". São só estas, protegidas pela permissão de cada uma.
 */
const enviarComToken = (res, dados, status = 200) => res.status(status).type('json').send(JSON.stringify(dados));

module.exports.token = rota('acessar', 'gerar o token', async (req, res) => {
	enviarComToken(res, { token: parametros.regras.novoToken() });
});

module.exports.index = rota('acessar', 'carregar os parâmetros da API', async (req, res) => {
	res.json(await parametros.listar(req.query, req));
});

module.exports.filtros = rota('acessar', 'carregar os filtros avançados', async (req, res) => {
	res.json(await filtros.catalogo(req));
});

module.exports.colaboradores = rota('acessar', 'carregar os usuários de integração', async (req, res) => {
	res.json({ data: await parametros.colaboradoresIntegracao() });
});

module.exports.novoColaborador = rota('novo', 'criar o usuário de integração', async (req, res) => {
	if (!(await helper.verificarPermissao('003.02', req.userId))) {
		return res.status(403).json({
			message: `Você não tem permissão para cadastrar colaboradores.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_COLABORADOR} &gt; Marcar Novo (003.02)</small>`,
			permissao: '003.02',
		});
	}
	const r = await parametros.novoColaborador((req.body || {}).nome);
	await auditoria.logDesktop(req, '1', `COLABORADOR DE INTEGRACAO ${r.codigo}/${String((req.body || {}).nome || '').trim()}`);
	res.status(201).json({ message: 'Usuário de integração criado. Defina as permissões e as filiais dele em Cadastros > Colaboradores.', codigo: r.codigo });
});

/** Ver o token já gravado: supervisor ou acesso restrito, na própria conta (não vale acessando como outro colaborador). */
const podeVerToken = (req) => req.supervisor === 'S' && !req.acessadoPor && !req.integracao;

/** Quem viu, para o histórico e o aviso: no acesso restrito, o e-mail da Xkey (o colaborador é só a referência). */
async function quemViu(req) {
	if (req.restrito) return `Acesso restrito (${req.restritoUsuario})`;
	const u = await auditoria.usuarioDaAuditoria(req);
	return u.nome || u.apelido || `Usuário ${req.userId}`;
}

module.exports.verToken = rota('acessar', 'mostrar o token', async (req, res) => {
	if (!podeVerToken(req)) {
		return res.status(403).json({
			message: 'Só um supervisor ou o acesso restrito pode ver o token, usando a própria conta.<br><br>Se o token se perdeu, peça a um supervisor ou gere um novo (permissão 470.05).',
			codigo: 'so_supervisor',
		});
	}
	const id = idDe(req.params.id);
	if (!id) return res.status(404).json({ message: 'Parâmetro da API não encontrado.' });
	const r = await parametros.lerToken(id);
	await senhas.confirmar(req, (req.body || {}).senha);

	const quem = await quemViu(req);
	await auditoria.registrar(req, { ...LOG, rotulos: { token: 'Token' }, registroId: id, acao: 'A', antes: { token: 'oculto' }, depois: { token: `visualizado por ${quem}` } });
	await auditoria.logDesktop(req, '2', `${parametros.regras.textoLog(id, r.descricao)} - TOKEN VISUALIZADO`);
	try {
		await avisarSupervisores(id, 'Token da API visualizado',
			`${quem} viu o token "${r.descricao || id}". Se você não reconhece este acesso, gere um novo token e troque a senha do usuário.`);
	} catch (erro) {
		console.error('Parâmetros da API: falha ao avisar os supervisores da visualização do token:', erro.message);
	}
	enviarComToken(res, { token: r.token });
});

module.exports.novoToken = rota('token', 'gerar um novo token', async (req, res) => {
	const id = idDe(req.params.id);
	if (!id) return res.status(404).json({ message: 'Parâmetro da API não encontrado.' });
	const r = await parametros.gerarNovoToken(id);
	await auditoria.registrar(req, { ...LOG, rotulos: { token: 'Token' }, registroId: id, acao: 'A', antes: { token: 'anterior' }, depois: { token: r.anterior_ate ? 'novo (o anterior vale por 7 dias)' : 'novo' } });
	await auditoria.logDesktop(req, '2', `${parametros.regras.textoLog(id, r.descricao)} - NOVO TOKEN`);
	enviarComToken(res, {
		message: r.ver_depois ? 'Token novo gerado. Copie-o agora: depois, só um supervisor consegue vê-lo.' : 'Token novo gerado. Copie-o agora: depois ele não aparece de novo.',
		token: r.token, anterior_ate: r.anterior_ate, tipo: r.tipo, ver_depois: r.ver_depois,
	});
});

module.exports.converter = rota('alterar', 'converter em token de integração', async (req, res) => {
	if (!(await helper.verificarPermissao(PERMISSOES.token.codigo, req.userId))) return res.status(403).json(recusa(PERMISSOES.token));
	const id = idDe(req.params.id);
	if (!id) return res.status(404).json({ message: 'Parâmetro da API não encontrado.' });
	const corpo = req.body || {};
	if (!Number(corpo.colaborador_id) && !(await helper.verificarPermissao('003.02', req.userId))) {
		return res.status(403).json({
			message: `Para criar o usuário de integração você precisa poder cadastrar colaboradores.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_COLABORADOR} &gt; Marcar Novo (003.02)</small>`,
			permissao: '003.02',
		});
	}
	const r = await parametros.converter(id, corpo, {
		podeConceder: (codigo) => helper.verificarPermissao(codigo, req.userId),
		filiaisDeQuemConverte: await filiais.permitidas(req),
		supervisor: req.supervisor === 'S',
	});
	await auditoria.registrar(req, {
		...LOG, registroId: id, acao: 'A',
		antes: { tipo: 'Aplicação', colaborador: '' }, depois: { tipo: 'Integração', colaborador: r.colaborador },
	});
	await auditoria.logDesktop(req, '2', `${parametros.regras.textoLog(id, r.descricao)} - CONVERTIDO EM INTEGRACAO (COLABORADOR ${r.colaborador})`);
	res.json({ message: 'Token convertido em token de integração.', ...r });
});

module.exports.ver = rota('acessar', 'carregar o parâmetro da API', async (req, res) => {
	const id = idDe(req.params.id);
	const dados = id ? await parametros.ler(id) : null;
	if (!dados) return res.status(404).json({ message: 'Parâmetro da API não encontrado.' });
	// Sem "token" no nome do campo: o filtro de credenciais (utils/credenciais.js) o tiraria da resposta
	res.json({ ...dados, pode_ver: podeVerToken(req) });
});

const gravar = (novo) => async (req, res) => {
	const id = novo ? 0 : idDe(req.params.id);
	if (!novo && !id) return res.status(404).json({ message: 'Parâmetro da API não encontrado.' });
	const r = await parametros.salvar(id, req.body || {});
	const depois = r.senha_alterada ? { ...r.depois, senha: 'alterada' } : r.depois;
	await auditoria.registrar(req, { ...LOG, rotulos: { ...LOG.rotulos, senha: 'Senha (Basic Auth)' }, registroId: r.id, acao: novo ? 'I' : 'A', antes: r.antes, depois });
	await gravarLogs(req, r.logs);
	const resposta = { message: novo ? 'Parâmetro da API cadastrado com sucesso!' : 'Parâmetro da API alterado com sucesso!', id: r.id };
	// Token de integração novo: vai nesta resposta (depois, só por POST /:id/token)
	if (r.token) return enviarComToken(res, { ...resposta, token: r.token, ver_depois: r.ver_depois }, 201);
	res.status(novo ? 201 : 200).json(resposta);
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
