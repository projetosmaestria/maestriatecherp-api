const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid de Vendas > Cadastros > Caixas / carrinhos (services/vendas/caixa_carrinho.js).
 * A listagem é SQL sobre principal.caixa_carrinho (apelido "cc"), com a empresa (e) e o colaborador em uso (u).
 * O histórico de uso (principal.caixa_carrinho_historico) entra por subconsulta.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const USOS = () => `(SELECT COUNT(*) FROM ${P()}_principal.caixa_carrinho_historico h WHERE h.caixa_id = cc.id)`;
const ULTIMO_USO = () => `(SELECT MAX(h.data_inicio) FROM ${P()}_principal.caixa_carrinho_historico h WHERE h.caixa_id = cc.id)`;

const SITUACOES = [
	{ valor: 'L', texto: 'Livre' },
	{ valor: 'U', texto: 'Em uso' },
	{ valor: 'M', texto: 'Manutenção' },
	{ valor: 'AC', texto: 'Aguardando conferência' },
];

/** Campos do filtro avançado. */
function campos() {
	return {
		nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'cc.nome' },
		codigo: { rotulo: 'Código / QR Code', grupo: 'Identificação', tipo: 'texto', sql: 'cc.codigo' },
		id: { rotulo: 'Código interno', grupo: 'Identificação', tipo: 'numero', sql: 'cc.id' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'cc.empresa_id' },
		ativo: { rotulo: 'Cadastro ativo', grupo: 'Identificação', tipo: 'sn', sql: 'cc.ativo' },
		situacao: { rotulo: 'Situação', grupo: 'Uso', tipo: 'lista', valorTexto: true, sql: 'cc.situacao' },
		usuario: { rotulo: 'Em uso por (nome ou apelido)', grupo: 'Uso', tipo: 'texto', sql: "CONCAT(IFNULL(u.NOME, ''), ' ', IFNULL(u.APELIDO, ''))" },
		pedido: { rotulo: 'Pedido atual', grupo: 'Uso', tipo: 'numero', sql: 'IFNULL(cc.pedido_atual_id, 0)' },
		data_vinculo: { rotulo: 'Em uso desde', grupo: 'Uso', tipo: 'data', sql: 'DATE(cc.data_vinculo)' },
		usos: { rotulo: 'Quantidade de usos', grupo: 'Uso', tipo: 'numero', sql: USOS(), ajuda: 'Separações registradas no histórico de uso do carrinho.' },
		ultimo_uso: { rotulo: 'Data do último uso', grupo: 'Uso', tipo: 'data', sql: `DATE(${ULTIMO_USO()})` },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'DATE(cc.data_cadastro)' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'DATE(cc.data_alteracao)' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): caixa (nome com a empresa), codigo (código/QR em
 * destaque), situacao (selo da situação), uso (usuário e pedido atuais) e ativo (selo ativo/inativo).
 * `ordem` é o campo de ordenação aceito pela API.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Código / QR', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		nome: { rotulo: 'Caixa / carrinho', grupo: 'Identificação', tipo: 'caixa', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		situacao: { rotulo: 'Situação', grupo: 'Uso', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		uso: { rotulo: 'Em uso por', grupo: 'Uso', tipo: 'uso', padrao: true, dado: 'usuario_atual', ordem: 'usuario' },
		ativo: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'ativo', padrao: true, dado: 'ativo', ordem: 'ativo' },

		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa_id' },
		id: { rotulo: 'Cód. interno', grupo: 'Identificação', tipo: 'numero', dado: 'id', ordem: 'id' },
		pedido: { rotulo: 'Pedido atual', grupo: 'Uso', tipo: 'numero', dado: 'pedido_atual_id', ordem: 'pedido' },
		data_vinculo: { rotulo: 'Em uso desde', grupo: 'Uso', tipo: 'data', dado: 'data_vinculo', ordem: 'data_vinculo' },
		usos: { rotulo: 'Usos', grupo: 'Uso', tipo: 'numero', sql: USOS() },
		ultimo_uso: { rotulo: 'Último uso', grupo: 'Uso', tipo: 'data', sql: `DATE_FORMAT(${ULTIMO_USO()}, '%Y-%m-%d %H:%i:%s')` },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em uso ou aguardando conferência', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['U', 'AC'] }] } },
	{ nome: 'Em manutenção', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['M'] }] } },
	{ nome: 'Nunca usados', definicao: { op: 'E', itens: [{ campo: 'usos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Em uso há mais de 1 dia', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['U', 'AC'] }, { campo: 'data_vinculo', operador: 'mais_de_dias', valor: 1 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Opções das listas: empresas liberadas ao usuário e situações. */
async function opcoes(req) {
	const filial = await filiais.condicao(req, 'e.FILIAL');
	const empresas = await principal.query(`SELECT e.FILIAL valor, e.NOME_REDUZ nome FROM ${P()}_principal.empresas e WHERE 1 = 1${filial} ORDER BY e.FILIAL`,
		{ type: QueryTypes.SELECT }).catch(() => []);
	return {
		empresa: empresas.map((e) => ({ valor: e.valor, texto: `${e.valor} - ${String(e.nome || '').trim()}` })),
		situacao: SITUACOES,
	};
}

/** GET /caixa_carrinho/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const listas = await opcoes(req);
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS, opcoes: listas });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos caixas/carrinhos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, opcoes };
