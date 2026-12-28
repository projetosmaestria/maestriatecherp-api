const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const regras = require('./meta_venda/regras');
const periodo = require('./meta_venda/periodo');

/*
 * Travas do Dashboard de vendedores (Dashboard gerencial > Vendedores), num lugar só: valem para o saldo da conta
 * corrente, os pedidos, os faturamentos (?painel=vendedores) e as metas (GET /meta_venda/periodo).
 *   721.01 (ou 393.06, Dashboard de metas)  acessar
 *   sem 017.83, 017.13 ou 001.18            só o próprio vendedor
 *   sem 017.83                              só o departamento do usuário (quando ele tem um)
 *   empresas                                só as liberadas em Colaboradores > Liberação de filial
 */
const ACESSAR = '721.01';
const DASHBOARD_METAS = '393.06';
const VER_TODOS_DEPARTAMENTOS = '017.83';
const VER_VENDEDORES_DO_DEPARTAMENTO = ['017.13', '001.18'];
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Dashboard Gerencial &gt; Vendedores &gt; Marcar Visualizar (721.01)';

const pode = (req, codigo) => helper.verificarPermissao(codigo, req.userId);

/** null quando pode acessar; senão, o corpo da resposta 403. */
async function semAcesso(req, acao = 'ver o Dashboard de vendedores') {
	if (await pode(req, ACESSAR) || await pode(req, DASHBOARD_METAS)) return null;
	return {
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: ACESSAR,
	};
}

async function travas(req) {
	const todos = await pode(req, VER_TODOS_DEPARTAMENTOS);
	let doDepartamento = todos;
	for (const codigo of VER_VENDEDORES_DO_DEPARTAMENTO) if (!doDepartamento) doDepartamento = await pode(req, codigo);
	return { usuario: Number(req.userId) || 0, vendedorRestrito: !doDepartamento, departamentoRestrito: !todos };
}

const codigos = (valor) => String(valor ?? '').split(',').map((v) => v.trim()).filter(Boolean);

/**
 * Vendedores e empresas que a consulta pode usar: null = todos; lista = só esses ([] = nenhum).
 * Lança erro 403 (status e message) sem a permissão ou com empresa não liberada.
 */
async function escopo(req, { vendedor, filial } = {}) {
	const negado = await semAcesso(req);
	if (negado) throw Object.assign(regras.erro(403, negado.message), { permissao: negado.permissao });

	// "-1" é o que a tela manda quando o departamento escolhido não tem vendedores
	const pedidos = codigos(vendedor).map((v) => (v === '-1' ? v : helper.verificarDecodificarPk(v)));
	const vendedores = await periodo.vendedoresVisiveis(pedidos, 0, await travas(req));

	const pedidas = [...new Set(codigos(filial).map((f) => regras.inteiro(helper.verificarDecodificarPk(f))).filter(Boolean))];
	for (const f of pedidas) if (!(await filiais.liberada(req, f))) throw regras.erro(403, 'A empresa escolhida não está liberada para você.');
	return { vendedores: vendedores.vendedores, filiais: pedidas.length ? pedidas : await filiais.permitidas(req) };
}

/** Condição Sequelize dos dois campos; código -1 não existe, então lista vazia não traz nada. */
function where(e, campoVendedor, campoFilial) {
	const condicao = {};
	if (e.vendedores !== null) condicao[campoVendedor] = e.vendedores.length ? e.vendedores : [-1];
	if (e.filiais !== null) condicao[campoFilial] = e.filiais.length ? e.filiais : [-1];
	return condicao;
}

/** Responde o erro das travas (403); devolve false quando o erro é outro. */
function responder(res, erro) {
	if (!erro || erro.status !== 403) return false;
	res.status(403).json({ message: erro.message, ...(erro.permissao ? { permissao: erro.permissao } : {}) });
	return true;
}

module.exports = { ACESSAR, semAcesso, travas, escopo, where, responder };
