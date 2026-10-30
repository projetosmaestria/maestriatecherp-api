const Op = require('sequelize').Op;
const { QueryTypes } = require('sequelize');
const TipoPedido = require('../../models/vendas/tipo_pedido');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');

const ORDENACOES = { codigo: 'codigo', descricao: 'tipo', tipo: 'tipo', ativo: 'ativo', compras: 'compras', vendas: 'vendas', data_cadastro: 'data_cadastro' };

// Tabelas que guardam o código do tipo de pedido. Os campos de cad_orca, cad_comp, cad_vend e parâmetros
// não têm chave estrangeira (o desktop grava 0 para "sem tipo"); os vínculos de Mercos e Demander têm,
// com ON DELETE CASCADE, e seriam apagados junto. Por isso todos são conferidos antes de excluir.
const PUBLICO = bancoEmpresa.banco('publico');
const USOS = () => [
	{ nome: 'orçamentos e pedidos', sql: 'SELECT COUNT(*) qtd FROM cad_orca WHERE TIPO_PEDIDO = :codigo' },
	{ nome: 'compras', sql: 'SELECT COUNT(*) qtd FROM cad_comp WHERE TIPO_PEDIDO = :codigo' },
	{ nome: 'colaboradores (tipo padrão)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.cad_vend WHERE TIPO_PEDIDO = :codigo` },
	{ nome: 'parâmetros', sql: 'SELECT COUNT(*) qtd FROM parametros WHERE :codigo IN (TIPO_PEDIDO_COMPRA_AUTOMATICA, TIPO_PEDIDO_OS_ORIGINAL, TIPO_PEDIDO_OS_COPIA, TIPO_PEDIDO_PADRAO_ID)' },
	{ nome: 'empresas (Precode)', sql: 'SELECT COUNT(*) qtd FROM empresas WHERE TIPO_PEDIDO_PRECODE_ID = :codigo' },
	{ nome: 'integração Mercos', sql: `SELECT (SELECT COUNT(*) FROM integracao_mercos WHERE TIPO_PEDIDO_COMPRA_ID = :codigo) + (SELECT COUNT(*) FROM mercos_tipo_pedido WHERE TIPO_PEDIDO_ID = :codigo) + (SELECT COUNT(*) FROM ${PUBLICO}.tipo_pedido_mercos_filial WHERE TIPO_PEDIDO_ID = :codigo) + (SELECT COUNT(*) FROM ${PUBLICO}.tipo_pedido_mercos_ids WHERE TIPO_PEDIDO_ID = :codigo) + (SELECT COUNT(*) FROM ${PUBLICO}.setor_estoque_tipo_pedid_mercos WHERE TIPO_PEDIDO_ID = :codigo) qtd` },
	{ nome: 'integração Demander', sql: 'SELECT (SELECT COUNT(*) FROM integracao_demander WHERE TIPO_PEDIDO_PADRAO_ID = :codigo) + (SELECT COUNT(*) FROM demander_tipo_pedido WHERE TIPO_PEDIDO_ID = :codigo) qtd' },
	{ nome: 'integração Anymarket', sql: 'SELECT COUNT(*) qtd FROM integracao_anymarket WHERE TIPO_PEDIDO_ID = :codigo' },
	{ nome: 'integração Tray', sql: 'SELECT (SELECT COUNT(*) FROM integracao_tray WHERE TIPO_PEDIDO_ID = :codigo) + (SELECT COUNT(*) FROM integracao_traycorp WHERE TIPO_PEDIDO_ID = :codigo) qtd' },
	{ nome: 'integração WebContinental', sql: 'SELECT COUNT(*) qtd FROM integracao_webcontinental WHERE TIPO_PEDIDO_ID = :codigo' },
];

// Registro como as telas recebem: "tipo" (nome da coluna, usado pelas telas de vendas) e "descricao"
function paraTela(tipo) {
	if (!tipo) return null;
	// Cópia: no Sequelize 5, get({ plain: true }) devolve o próprio dataValues do registro
	const dados = { ...(typeof tipo.get === 'function' ? tipo.get({ plain: true }) : tipo) };
	dados.descricao = dados.tipo;
	return dados;
}

module.exports.paraTela = paraTela;

module.exports.list = async function(params) {
	const where = [];

	const texto = String(params.texto || '').trim();
	if (texto) {
		const busca = [{ tipo: { [Op.like]: `%${texto}%` } }];
		if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
		where.push({ [Op.or]: busca });
	}
	// ativo: 1/0 (telas de vendas) ou S/N; vazio ou ausente lista todos
	if (params.ativo !== undefined && params.ativo !== '') where.push({ ativo: ['1', 'S'].includes(String(params.ativo)) ? 1 : 0 });
	// uso=compras|vendas: só os tipos aplicados ao módulo
	if (['compras', 'vendas'].includes(params.uso)) where.push({ [params.uso]: 'S' });

	let order = [['tipo', 'ASC']];
	try {
		const pedida = (typeof params.ordem === 'string' ? JSON.parse(params.ordem || '[]') : [params.ordem])[0];
		if (pedida && ORDENACOES[pedida.campo]) {
			const direcao = String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			order = [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']];
		}
	} catch (e) { /* ordem inválida: usa a padrão */ }

	const condicao = { where: { [Op.and]: where }, order };
	const limit = params.limit === undefined ? 100 : parseInt(params.limit, 10);
	if (limit > 0) {
		condicao.limit = limit;
		condicao.offset = Math.max(parseInt(params.offset, 10) || 0, 0);
	}

	const total = await TipoPedido.count({ where: condicao.where });
	const tipos = (await TipoPedido.findAll(condicao)).map(paraTela);
	return { total, data: tipos };
}

module.exports.details = async function(codigo) {
	return TipoPedido.findOne({ where: { codigo } });
}

// Outro tipo com a mesma descrição (sem diferenciar maiúsculas)
module.exports.descricaoRepetida = async function(descricao, codigoAtual = null) {
	const where = { tipo: descricao };
	if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
	return (await TipoPedido.count({ where })) > 0;
}

module.exports.create = async function(dados) {
	return TipoPedido.create(dados);
}

// Onde o tipo de pedido é usado: ["compras (8166)", ...]; vazio quando pode ser excluído
module.exports.usos = async function(codigo) {
	const usos = [];
	for (const uso of USOS()) {
		try {
			const [linha] = await principal.query(uso.sql, { replacements: { codigo }, type: QueryTypes.SELECT });
			if (linha && Number(linha.qtd) > 0) usos.push(`${uso.nome} (${linha.qtd})`);
		} catch (erro) {
			// Tabela de integração que não existe neste cliente: não há uso a conferir
			if (!/ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR/.test(erro && erro.original ? erro.original.code : '')) throw erro;
		}
	}
	return usos;
}

module.exports.delete = async function(codigos) {
	return TipoPedido.destroy({ where: { codigo: { [Op.in]: codigos } } });
}
