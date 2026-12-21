const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const formatos = require('./formatos');

/*
 * Tabelas do SAX desktop (banco principal), as mesmas do desktop:
 *   balancas            uma linha por modelo de balança da empresa (FILIAL): MODELO_BALANCA, CAMINHO_TXT (pasta onde a
 *                       carga é gravada), BALANCA_ATIVA e INTEGRACAO_ATIVA ("Integração ativa" da empresa, repetida em
 *                       todas as linhas). Tela do desktop: Empresas > Integrações > Balança (uFrmParametroBalanca).
 *   integracao_balanca  produto × balança × empresa com a tabela de preço (TABELA_PRECO_ID). Tela do desktop:
 *                       Produtos > Integrações > Balanças (uFrmProdutoBalancaFilial).
 * O preço vem de publico.prod_tabprecos (PRODUTO, TABELA) e o tipo (peso/unidade) de publico.cad_unid.UNIDADE_BALANCA
 * (tpvPeso/tpvUnidade) da unidade do produto (unid_prod), como uIntegracaoBalanca.pas.
 */

const P = () => bancoEmpresa.prefixo();
const sel = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const paraBalanca = (l) => ({
	id: Number(l.ID), empresa_id: Number(l.FILIAL), modelo: String(l.MODELO_BALANCA), modelo_nome: formatos.nomeModelo(l.MODELO_BALANCA),
	caminho: l.CAMINHO_TXT || '', ativa: l.BALANCA_ATIVA === 'N' ? 'N' : 'S', integracao_ativa: l.INTEGRACAO_ATIVA === 'S' ? 'S' : 'N',
});

async function balancasDaEmpresa(empresaId, transaction) {
	const linhas = await sel(`SELECT b.*, (SELECT COUNT(*) FROM ${P()}_principal.integracao_balanca i WHERE i.BALANCA_ID = b.ID AND i.FILIAL = b.FILIAL AND i.INTEGRACAO_ATIVA = 'S') produtos
		FROM ${P()}_principal.balancas b WHERE b.FILIAL = :empresa ORDER BY b.MODELO_BALANCA + 0, b.ID`, { empresa: Number(empresaId) }, transaction);
	return linhas.map((l) => ({ ...paraBalanca(l), produtos: Number(l.produtos) || 0 }));
}

async function balanca(id) {
	const [l] = await sel(`SELECT * FROM ${P()}_principal.balancas WHERE ID = :id`, { id: Number(id) });
	return l ? paraBalanca(l) : null;
}

/** Empresas (das informadas, ou todas com null) que têm a integração ligada e alguma balança ativa. */
async function empresasAtivas(lista) {
	if (Array.isArray(lista) && !lista.length) return [];
	const filtro = Array.isArray(lista) ? ` AND FILIAL IN (${lista.map(Number).join(',')})` : '';
	const linhas = await sel(`SELECT DISTINCT FILIAL f FROM ${P()}_principal.balancas WHERE INTEGRACAO_ATIVA = 'S' AND BALANCA_ATIVA = 'S'${filtro}`);
	return linhas.map((l) => Number(l.f));
}

/** Vínculos do produto: [{ empresa_id, balanca_id, tabela_preco_id }]. */
async function vinculosDoProduto(produtoId) {
	const linhas = await sel(`SELECT FILIAL, BALANCA_ID, TABELA_PRECO_ID FROM ${P()}_principal.integracao_balanca
		WHERE PRODUTO_ID = :produto AND INTEGRACAO_ATIVA = 'S' ORDER BY FILIAL, BALANCA_ID`, { produto: Number(produtoId) });
	return linhas.map((l) => ({ empresa_id: Number(l.FILIAL), balanca_id: Number(l.BALANCA_ID), tabela_preco_id: Number(l.TABELA_PRECO_ID) || 0 }));
}

const tipoDaUnidade = (u) => (String(u || '') === 'tpvUnidade' ? 'unidade' : 'peso');

/**
 * Produtos da carga da balança: os vinculados a ela (integracao_balanca ativa), ativos, com preço maior que zero na
 * tabela do vínculo. Os que ficam de fora voltam em `fora` com o motivo.
 */
async function produtosDaCarga(b) {
	const linhas = await sel(`SELECT i.PRODUTO_ID, i.TABELA_PRECO_ID, p.CODIGO, p.DESCRICAO, p.DESCR_REDUZ, p.ATIVO,
			(SELECT t.PRECO FROM ${P()}_publico.prod_tabprecos t WHERE t.PRODUTO = i.PRODUTO_ID AND t.TABELA = i.TABELA_PRECO_ID ORDER BY t.CODIGO LIMIT 1) PRECO,
			(SELECT u.UNIDADE_BALANCA FROM ${P()}_publico.unid_prod up JOIN ${P()}_publico.cad_unid u ON u.CODIGO = up.CODUNID
				WHERE up.PRODUTO = i.PRODUTO_ID ORDER BY up.ITEM LIMIT 1) UNIDADE_BALANCA
		FROM ${P()}_principal.integracao_balanca i
		LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = i.PRODUTO_ID
		WHERE i.BALANCA_ID = :balanca AND i.FILIAL = :empresa AND i.INTEGRACAO_ATIVA = 'S'
		ORDER BY i.PRODUTO_ID`, { balanca: b.id, empresa: b.empresa_id });
	const produtos = [];
	const fora = [];
	const vistos = new Set();
	for (const l of linhas) {
		const codigo = Number(l.PRODUTO_ID);
		if (vistos.has(codigo)) continue;
		vistos.add(codigo);
		const descricao = String(l.DESCR_REDUZ || '').trim() || String(l.DESCRICAO || '').trim();
		if (!l.CODIGO) { fora.push({ codigo, descricao: '', motivo: 'Produto não existe mais no cadastro' }); continue; }
		if (String(l.ATIVO || '').toUpperCase() === 'N') { fora.push({ codigo, descricao, motivo: 'Produto inativo' }); continue; }
		const preco = formatos.arredondarCentavos(l.PRECO);
		if (!(preco > 0)) { fora.push({ codigo, descricao, motivo: `Sem preço na tabela ${Number(l.TABELA_PRECO_ID) || 0}` }); continue; }
		produtos.push({ codigo, descricao, preco, tipo: tipoDaUnidade(l.UNIDADE_BALANCA), tabela_preco_id: Number(l.TABELA_PRECO_ID) || 0 });
	}
	return { produtos, fora };
}

/**
 * Carga da balança: arquivos do modelo, a versão (resumo do conteúdo: muda quando um produto, preço ou vínculo muda)
 * e os produtos que ficaram de fora. Sem produto na carga, `arquivos` vem vazio.
 */
async function carga(b) {
	const { produtos, fora } = await produtosDaCarga(b);
	const arquivos = produtos.length ? formatos.gerar(b.modelo, produtos) : [];
	const hash = crypto.createHash('sha1');
	hash.update(`${b.modelo}|${b.caminho}|`);
	for (const a of arquivos) { hash.update(a.nome); hash.update(a.conteudo); }
	return { balanca: b, versao: hash.digest('hex').slice(0, 16), total: produtos.length, produtos, fora, arquivos };
}

module.exports = { balancasDaEmpresa, balanca, empresasAtivas, vinculosDoProduto, produtosDaCarga, carga, tipoDaUnidade };
