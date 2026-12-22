const helper = require('./helper.util');

/*
 * Permissões da aba Venda e Faturamento > Supervisor usadas pelas telas de Parâmetros e Configurações (as mesmas do
 * SAX desktop) e as ações que só um supervisor (ou o acesso restrito) pode fazer. Responde 403 com o caminho.
 *
 *   if (!(await permissao.exigir(req, res, permissao.LOG_USUARIO))) return;
 *   if (!permissao.exigirSupervisor(req, res, 'encerrar conexões do banco')) return;
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor';
const item = (codigo, nome, acao, funcao = 'Acessar') => ({ codigo, acao, orientacao: `<b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${nome} &gt; Marcar ${funcao} (${codigo})</small>` });

const ITEM_LOG = '065 - Monitoramento de usuários (LOG)';
const ITEM_EMPRESAS = '315 - Cadastro/parâmetros de empresas';
const EVENTOS_IMPRESSAO = item('065.01', ITEM_LOG, 'consultar os eventos de impressão');
const USUARIOS_LOGADOS = item('065.01', ITEM_LOG, 'consultar os usuários logados');
const EVENTOS_CUSTOS = item('338.01', '338 - Alterações de custos, preços e lucros dos produtos (LOG)', 'consultar os eventos de custos e preços');
const PARAMETROS_SISTEMA = item('076.01', '076 - Parâmetros do sistema', 'alterar os grupos de produtos por empresa');
const CONSULTAR_EMPRESA = item('315.01', ITEM_EMPRESAS, 'consultar empresas', 'Consultar');
const ALTERAR_EMPRESA = item('315.03', ITEM_EMPRESAS, 'atualizar empresas', 'Alterar');
// O desktop confere a 715.01, que não está na árvore de permissões: na prática, só o supervisor passa
const TABELAS_ESPELHO = { codigo: '715.01', acao: 'atualizar as tabelas espelho', orientacao: '<b>Peça a um supervisor</b> (permissão 715.01, que não aparece na árvore de permissões).' };

const negar = (res, permissao) => res.status(403).json({ message: `Você não tem permissão para ${permissao.acao}.<br><br>${permissao.orientacao}`, permissao: permissao.codigo });

async function exigir(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return true;
	negar(res, permissao);
	return false;
}

const ehSupervisor = (req) => !!(helper.ehSupervisor(req.supervisor) || req.restrito);

function exigirSupervisor(req, res, acao) {
	if (ehSupervisor(req)) return true;
	res.status(403).json({ message: `Somente um supervisor (ou o acesso restrito) pode ${acao}.` });
	return false;
}

module.exports = {
	exigir, ehSupervisor, exigirSupervisor,
	EVENTOS_IMPRESSAO, USUARIOS_LOGADOS, EVENTOS_CUSTOS, PARAMETROS_SISTEMA, CONSULTAR_EMPRESA, ALTERAR_EMPRESA, TABELAS_ESPELHO,
};
