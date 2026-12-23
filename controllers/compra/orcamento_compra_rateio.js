const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const regras = require('./orcamento_compra_regras');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const rateio = require('../../services/compras/orcamento_compra_rateio');

/*
 * "Ratear" do Mais ações de Compras > Orçamentos e Pedidos de compra (services/compras/orcamento_compra_rateio.js):
 *
 *   GET /orcamentos_compra/:id/rateios   027.01 / 028.01  parcelas com o rateio; `pode_alterar` com 115.21
 *   PUT /orcamentos_compra/:id/rateios   115.21           grava o rateio de todas as parcelas (listas vazias removem)
 */

const RATEAR = '115.21';
const AVISO = 'Você não tem permissão para ratear orçamentos e pedidos de compra.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Ratear (115.21)</small>';

/** Orçamento/pedido visível ao usuário (empresas liberadas e lista de fornecedores) ou null. */
async function carregar(req, transaction = null) {
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	if (!codigo) return null;
	const [c] = await db_principal.query(`
		SELECT c.CODIGO codigo, c.SITUACAO situacao, IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
		       IFNULL(c.PLANO_ID, 0) plano, IFNULL(c.DEPART, 0) centro, IFNULL(c.PROJETO_ID, 0) projeto, IFNULL(c.ATIVIDADE_ID, 0) atividade
		  FROM ${bancoEmpresa.prefixo()}_principal.cad_comp c
		 WHERE c.CODIGO = :codigo${await regras.visibilidade(req, 'c')}${transaction ? ' FOR UPDATE' : ''}`,
	{ type: QueryTypes.SELECT, replacements: { codigo }, transaction: transaction || undefined });
	return c ? { ...c, pedido: regras.ehPedido(c.situacao, c.data_pedido) } : null;
}

const naoEncontrado = (res) => res.status(404).json({ message: 'Orçamento de compra não encontrado.' });

/** Consultar o registro (027.01 / 028.01): devolve true ou responde 403. */
async function podeConsultar(req, res, c) {
	const p = regras.TIPOS[c.pedido ? 'pedido' : 'orcamento'].consultar;
	if (await helper.verificarPermissao(p.codigo, req.userId)) return true;
	res.status(403).json({ message: regras.avisoPermissao(p) });
	return false;
}

module.exports.consultar = async function (req, res) {
	try {
		const c = await carregar(req);
		if (!c) return naoEncontrado(res);
		if (!(await podeConsultar(req, res, c))) return;
		const podeAlterar = !!(await helper.verificarPermissao(RATEAR, req.userId));
		res.json({
			codigo: c.codigo, tipo: c.pedido ? 'pedido' : 'orcamento', ...(await rateio.consultaTela(null, c)),
			pode_alterar: podeAlterar, aviso_permissao: podeAlterar ? '' : AVISO,
		});
	} catch (erro) {
		console.error('Rateio do orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao consultar o rateio.' });
	}
};

module.exports.salvar = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(RATEAR, req.userId))) return res.status(403).json({ message: AVISO });
		const previa = await carregar(req);
		if (!previa) return naoEncontrado(res);
		if (!(await podeConsultar(req, res, previa))) return;
		const r = await db_principal.transaction(async (t) => {
			const c = await carregar(req, t);
			if (!c) throw new ErroBaixa(404, 'Orçamento de compra não encontrado.');
			return rateio.salvar(t, { pedido: c, parcelas: (req.body || {}).parcelas, usuario: req.userId });
		});
		if (r.antes !== r.depois) {
			await auditoria.registrar(req, {
				tabela: 'cad_comp', entidade: 'Orçamento de compra', registroId: previa.codigo, acao: 'A', antes: { rateio: r.antes }, depois: { rateio: r.depois },
				rotulos: { rateio: 'Rateio' }, descricao: `nº ${previa.codigo}: rateio ${r.linhas ? 'gravado' : 'removido'}`,
			});
		}
		res.json({ message: r.linhas ? 'Rateio gravado em todas as parcelas.' : 'Rateio removido.', linhas: r.linhas });
	} catch (erro) {
		if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
		console.error('Gravar o rateio do orçamento de compra:', erro);
		res.status(500).json({ message: 'Não foi possível gravar o rateio agora. Nada foi alterado.' });
	}
};
