const { catalogoPublico } = require('../../utils/filtro_avancado');
const banco = require('../../services/enderecamento/banco');
const comum = require('../../services/enderecamento/comum');

/*
 * Filtro avançado e colunas da grid de Compras > Estoque > Setores de endereçamento (controllers/enderecamento/
 * enderecamento_setor.js). A listagem usa principal.enderecamento_setor com o apelido "st" (área "a", setor de
 * estoque "se", empresa "emp"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = () => banco.PRI();
const SQL = {
	qtd_enderecos: () => `(SELECT COUNT(*) FROM ${PRI()}.enderecamento e WHERE e.id_setor = st.codigo)`,
	qtd_enderecos_ativos: () => `(SELECT COUNT(*) FROM ${PRI()}.enderecamento e WHERE e.id_setor = st.codigo AND e.ativo = 1)`,
	qtd_produtos: () => `(SELECT COUNT(DISTINCT v.produto_id) FROM ${PRI()}.vinculo_prod_enderecamento v JOIN ${PRI()}.enderecamento e ON e.codigo = v.enderecamento_id WHERE e.id_setor = st.codigo)`,
	reposicoes_pendentes: () => `(SELECT COUNT(*) FROM ${PRI()}.vinculo_prod_ender_requisicao r JOIN ${PRI()}.enderecamento e ON e.codigo = r.enderecamento_id WHERE e.id_setor = st.codigo AND r.situacao = 'P')`,
};

function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'st.descricao' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'st.codigo' },
		area: { rotulo: 'Área', grupo: 'Identificação', tipo: 'lista', sql: 'st.area_id', semValor: '(st.area_id IS NULL OR st.area_id = 0)' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'st.filial_id', semValor: '(st.filial_id IS NULL OR st.filial_id = 0)' },
		setor_estoque: { rotulo: 'Setor de estoque', grupo: 'Identificação', tipo: 'lista', sql: 'a.setor_id', semValor: '(a.setor_id IS NULL OR a.setor_id = 0)' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: 'st.ativo' },
		area_ativa: { rotulo: 'Área ativa', grupo: 'Identificação', tipo: 'sn', sql: "COALESCE(a.ativo, 'N')" },
		qtd_enderecos: { rotulo: 'Quantidade de endereços', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.qtd_enderecos(); } },
		qtd_produtos: { rotulo: 'Produtos nos endereços', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.qtd_produtos(); } },
		reposicoes_pendentes: { rotulo: 'Reposições pendentes', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.reposicoes_pendentes(); } },
	};
}

function colunas() {
	return {
		descricao: { rotulo: 'Setor', grupo: 'Identificação', tipo: 'setor', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		area: { rotulo: 'Área', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'area_descricao', ordem: 'area_descricao' },
		setor_estoque: { rotulo: 'Setor de estoque', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'setor_estoque_nome', ordem: 'setor_estoque_nome' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'empresa_nome' },
		qtd_enderecos: { rotulo: 'Endereços', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_enderecos', ordem: 'qtd_enderecos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		qtd_enderecos_ativos: { rotulo: 'Endereços ativos', grupo: 'Uso', tipo: 'contagem', get sql() { return SQL.qtd_enderecos_ativos(); } },
		qtd_produtos: { rotulo: 'Produtos nos endereços', grupo: 'Uso', tipo: 'contagem', get sql() { return SQL.qtd_produtos(); } },
		reposicoes_pendentes: { rotulo: 'Reposições pendentes', grupo: 'Uso', tipo: 'contagem', get sql() { return SQL.reposicoes_pendentes(); } },
	};
}

const ATALHOS = [
	{ nome: 'Sem endereços', definicao: { op: 'E', itens: [{ campo: 'qtd_enderecos', operador: 'igual', valor: '0' }] } },
	{ nome: 'Ativos em área inativa', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'area_ativa', operador: 'nao' }] } },
];

async function permitido() { return () => true; }

/** Áreas das empresas liberadas, para a lista do filtro avançado. */
async function areasLiberadas(req) {
	const filtro = await require('../../utils/filiais_usuario').condicao(req, 'a.filial_id');
	return banco.consultar(`SELECT a.codigo, a.descricao, a.ativo FROM ${PRI()}.enderecamento_area a WHERE 1 = 1${filtro} ORDER BY a.descricao`);
}

/** GET /enderecamento_setor/filtros */
async function catalogo(req, res) {
	try {
		const opcoes = {
			empresa: (await comum.empresasLiberadas(req)).map((e) => ({ valor: Number(e.codigo), texto: `${e.codigo} - ${e.nome}` })),
			setor_estoque: (await comum.setoresEstoqueLiberados(req)).map((s) => ({ valor: Number(s.codigo), texto: `${s.nome}${s.ativo === 'N' ? ' (inativo)' : ''}` })),
			area: (await areasLiberadas(req)).map((a) => ({ valor: Number(a.codigo), texto: `${a.descricao}${a.ativo === 'N' ? ' (inativa)' : ''}` })),
		};
		res.json({ campos: catalogoPublico(campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS });
	} catch (erro) {
		comum.falha(res, erro, 'carregar os filtros dos setores de endereçamento');
	}
}

module.exports = { campos, colunas, permitido, catalogo, areasLiberadas, ATALHOS, SQL };
