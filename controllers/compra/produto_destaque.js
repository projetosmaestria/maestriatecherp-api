const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const regras = require('../../services/compras/produto_anexos_regras');

/*
 * "Destacar" do menu de contexto da consulta de produtos do SAX desktop (Produtos.pas, DestacarGrid1Click): marca ou
 * desmarca cad_prod.DESTACAR_GRID ('S'/'N'); a consulta do desktop pinta a linha do produto destacado (roxo) e a
 * listagem do SAX Web mostra a linha destacada com o selo "Destacado".
 *
 *   PUT /produto/:id/destaque   009.44 (Destacar Produto)   { destacar: true|false } (sem o campo, inverte)
 *
 * Auditoria no próprio produto (Histórico de alterações do cadastro).
 */

const consultar = (sql, replacements = {}) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const PERMISSAO = '009.44';
const ROTULO = 'Destacado na listagem';

/** Valor pedido: true/false explícito ('S'/'N', 1/0 também valem) ou null para inverter o atual. */
function pedido(corpo) {
	if (!corpo || corpo.destacar === undefined || corpo.destacar === null || corpo.destacar === '') return null;
	const v = corpo.destacar;
	if (typeof v === 'boolean') return v;
	return ['S', '1', 'TRUE', 'SIM'].includes(String(v).trim().toUpperCase());
}

module.exports.alternar = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
		return res.status(403).json({
			message: `Você não tem permissão para destacar produtos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Destacar Produto (${PERMISSAO})</small>`,
		});
	}
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [p] = codigo ? await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, DESTACAR_GRID destacar FROM cad_prod WHERE CODIGO = :codigo', { codigo }) : [];
		if (!p) return res.status(404).json({ message: 'Produto não encontrado.' });
		const antes = regras.destacado(p.destacar);
		const quer = pedido(req.body);
		const depois = quer === null ? !antes : quer;
		if (depois !== antes) {
			await publico.query('UPDATE cad_prod SET DESTACAR_GRID = :valor WHERE CODIGO = :codigo', { replacements: { valor: depois ? 'S' : 'N', codigo } });
			await auditoria.registrar(req, {
				tabela: 'cad_prod', entidade: 'Produto', registroId: codigo, acao: 'A', descricao: p.descricao,
				antes: { destacar_grid: antes ? 'Sim' : 'Não' }, depois: { destacar_grid: depois ? 'Sim' : 'Não' }, rotulos: { destacar_grid: ROTULO },
			}).catch((e) => console.error('[produto_destaque] auditoria:', e.message));
		}
		res.json({
			message: depois ? 'Produto destacado na listagem.' : 'Destaque removido.',
			codigo: helper.verificarCodificarPk(codigo), destacado: depois, destacar_grid: depois ? 'S' : 'N',
		});
	} catch (erro) {
		console.error('[produto_destaque]', erro);
		res.status(500).json({ message: 'Erro ao destacar o produto. Nada foi gravado.' });
	}
};

module.exports.interno = { pedido };
