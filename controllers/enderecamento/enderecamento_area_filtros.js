const { catalogoPublico } = require('../../utils/filtro_avancado');
const banco = require('../../services/enderecamento/banco');
const comum = require('../../services/enderecamento/comum');

/*
 * Filtro avançado e colunas da grid de Compras > Estoque > Áreas de endereçamento (controllers/enderecamento/
 * enderecamento_area.js). A listagem usa principal.enderecamento_area com o apelido "a" (setor de estoque "se",
 * empresa "emp"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = () => banco.PRI();
const SQL = {
	qtd_setores: () => `(SELECT COUNT(*) FROM ${PRI()}.enderecamento_setor st WHERE st.area_id = a.codigo)`,
	qtd_enderecos: () => `(SELECT COUNT(*) FROM ${PRI()}.enderecamento e WHERE e.id_area = a.codigo)`,
	qtd_enderecos_ativos: () => `(SELECT COUNT(*) FROM ${PRI()}.enderecamento e WHERE e.id_area = a.codigo AND e.ativo = 1)`,
	qtd_produtos: () => `(SELECT COUNT(DISTINCT v.produto_id) FROM ${PRI()}.vinculo_prod_enderecamento v JOIN ${PRI()}.enderecamento e ON e.codigo = v.enderecamento_id WHERE e.id_area = a.codigo)`,
	reposicoes_pendentes: () => `(SELECT COUNT(*) FROM ${PRI()}.vinculo_prod_ender_requisicao r JOIN ${PRI()}.enderecamento e ON e.codigo = r.enderecamento_id WHERE e.id_area = a.codigo AND r.situacao = 'P')`,
};

function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'a.descricao' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'a.codigo' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'a.filial_id', semValor: '(a.filial_id IS NULL OR a.filial_id = 0)' },
		setor_estoque: { rotulo: 'Setor de estoque', grupo: 'Identificação', tipo: 'lista', sql: 'a.setor_id', semValor: '(a.setor_id IS NULL OR a.setor_id = 0)' },
		exige_qtd_min_max: { rotulo: 'Exige mínimo e máximo', grupo: 'Identificação', tipo: 'sn', sql: 'a.exige_qtd_min_max' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: 'a.ativo' },
		qtd_setores: { rotulo: 'Quantidade de setores', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.qtd_setores(); } },
		qtd_enderecos: { rotulo: 'Quantidade de endereços', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.qtd_enderecos(); } },
		qtd_produtos: { rotulo: 'Produtos nos endereços', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.qtd_produtos(); } },
		reposicoes_pendentes: { rotulo: 'Reposições pendentes', grupo: 'Uso', tipo: 'numero', get sql() { return SQL.reposicoes_pendentes(); } },
	};
}

/* Tipos próprios desenhados no front: area (descrição em destaque), empresa, contagem ("Nenhum" quando zero), situacao. */
function colunas() {
	return {
		descricao: { rotulo: 'Área', grupo: 'Identificação', tipo: 'area', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		setor_estoque: { rotulo: 'Setor de estoque', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'setor_nome', ordem: 'setor_nome' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'empresa_nome' },
		exige_qtd_min_max: { rotulo: 'Exige mín./máx.', grupo: 'Identificação', tipo: 'sn', padrao: true, dado: 'exige_qtd_min_max', ordem: 'exige_qtd_min_max' },
		qtd_setores: { rotulo: 'Setores', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_setores', ordem: 'qtd_setores' },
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
	{ nome: 'Exigem mínimo e máximo', definicao: { op: 'E', itens: [{ campo: 'exige_qtd_min_max', operador: 'sim' }] } },
	{ nome: 'Com reposição pendente', definicao: { op: 'E', itens: [{ campo: 'reposicoes_pendentes', operador: 'maior', valor: '0' }] } },
];

// Nenhum campo restrito
async function permitido() { return () => true; }

/** GET /enderecamento_area/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = (await comum.empresasLiberadas(req)).map((e) => ({ valor: Number(e.codigo), texto: `${e.codigo} - ${e.nome}` }));
		const setores = (await comum.setoresEstoqueLiberados(req)).map((s) => ({ valor: Number(s.codigo), texto: `${s.nome}${s.ativo === 'N' ? ' (inativo)' : ''}` }));
		const opcoes = { empresa: empresas, setor_estoque: setores };
		res.json({ campos: catalogoPublico(campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS });
	} catch (erro) {
		comum.falha(res, erro, 'carregar os filtros das áreas de endereçamento');
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS, SQL };
