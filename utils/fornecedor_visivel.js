const { Op } = require('sequelize');
const Permissoes = require('../models/vendas/permissoes');
const fornecedorColaborador = require('./fornecedor_colaborador');

/*
 * Que fornecedores o usuário vê: os tipos liberados nas permissões 002.12 a 002.18 (sem nenhuma, só os sem tipo) e a lista
 * de fornecedores do colaborador (utils/fornecedor_colaborador.js). Supervisor e acesso restrito veem todos. A listagem, o
 * cadastro e a consulta pelo código (prévia, "Mais ações" e assistentes de IA) seguem a mesma regra.
 *
 *   await tiposPermitidos(req)                      null (todos) ou ['D', 'I']
 *   await motivoOculto(req, { codigo, ativ_empr })  null (vê) ou a mensagem para o 403
 */
// "Visual. forn. tipo ...": tipos de atividade (ATIV_EMPR) que o colaborador pode ver
const PERMISSOES_TIPO = {
	'002.12': ['D'],           // Distribuidora
	'002.13': ['I'],           // Indústria
	'002.14': ['O'],           // O.N.G.
	'002.15': ['M', 'E', 'F'], // Governamental (municipal, estadual, federal)
	'002.16': ['P'],           // Prestadora de serviços
	'002.17': ['R'],           // Revendedora
	'002.18': ['U'],           // (Outro)
};
const MSG_TIPO = 'Você não tem permissão para ver fornecedores deste tipo.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 002 - Fornecedores &gt; Marcar o tipo do fornecedor (002.12 a 002.18)</small>';

async function tiposPermitidos(req) {
	if (req.supervisor === 'S') return null;
	const concedidas = await Permissoes.findAll({ where: { colaborador: req.userId, operacoes: { [Op.in]: Object.keys(PERMISSOES_TIPO) } } });
	return concedidas.reduce((tipos, p) => tipos.concat(PERMISSOES_TIPO[p.operacoes] || []), []);
}

async function motivoOculto(req, { codigo, ativ_empr }) {
	const tipos = await tiposPermitidos(req);
	if (tipos && !(tipos.length ? tipos : ['']).includes(ativ_empr)) return MSG_TIPO;
	return (await fornecedorColaborador.liberado(req, codigo)) ? null : fornecedorColaborador.MENSAGEM;
}

module.exports = { tiposPermitidos, motivoOculto };
