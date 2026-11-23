const { catalogoPublico } = require('../../utils/filtro_avancado');
const banco = require('../../services/enderecamento/banco');
const comum = require('../../services/enderecamento/comum');
const { areasLiberadas } = require('./enderecamento_setor_filtros');

/*
 * Filtro avançado e colunas da grid de Compras > Estoque > Endereços (controllers/enderecamento/enderecamento.js).
 * A listagem usa principal.enderecamento com o apelido "e" (área "a", setor de endereçamento "st", setor de estoque
 * "se", empresa "emp"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = () => banco.PRI();
const PUB = () => banco.PUB();
const SETAS = { C: 'Cima', B: 'Baixo', D: 'Direita', E: 'Esquerda', CD: 'Cima e direita', CE: 'Cima e esquerda', BD: 'Baixo e direita', BE: 'Baixo e esquerda' };

const SQL = {
	qtd_produtos: () => `(SELECT COUNT(*) FROM ${PRI()}.vinculo_prod_enderecamento v WHERE v.enderecamento_id = e.codigo)`,
	reposicoes_pendentes: () => `(SELECT COUNT(*) FROM ${PRI()}.vinculo_prod_ender_requisicao r WHERE r.enderecamento_id = e.codigo AND r.situacao = 'P')`,
	qtd_principal: () => `(SELECT COUNT(*) FROM ${PRI()}.vinculo_prod_enderecamento v WHERE v.enderecamento_id = e.codigo AND v.principal = 'S')`,
	sem_min_max: () => `(SELECT COUNT(*) FROM ${PRI()}.vinculo_prod_enderecamento v WHERE v.enderecamento_id = e.codigo AND (v.qtd_minima <= 0 OR v.qtd_maxima <= 0))`,
	// Produto vinculado: busca por código, descrição, código do fabricante ou outro código
	produto_vinculado: (param) => `(SELECT GROUP_CONCAT(CONCAT(p.CODIGO, ' ', p.DESCRICAO, ' ', COALESCE(p.NUM_FABRICANTE, ''), ' ', COALESCE(p.OUTRO_COD, '')) SEPARATOR ' | ')
		FROM ${PRI()}.vinculo_prod_enderecamento v JOIN ${PUB()}.cad_prod p ON p.CODIGO = v.produto_id WHERE v.enderecamento_id = e.codigo)`,
};

function campos() {
	return {
		nome: { rotulo: 'Endereço', grupo: 'Identificação', tipo: 'texto', sql: 'e.nome' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'e.codigo' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'e.id_filial', semValor: '(e.id_filial IS NULL OR e.id_filial = 0)' },
		setor_estoque: { rotulo: 'Setor de estoque', grupo: 'Identificação', tipo: 'lista', sql: 'a.setor_id', semValor: '(a.setor_id IS NULL OR a.setor_id = 0)' },
		area: { rotulo: 'Área', grupo: 'Identificação', tipo: 'lista', sql: 'e.id_area', semValor: '(e.id_area IS NULL OR e.id_area = 0)' },
		setor: { rotulo: 'Setor de endereçamento', grupo: 'Identificação', tipo: 'lista', sql: 'e.id_setor', semValor: '(e.id_setor IS NULL OR e.id_setor = 0)' },
		seta: { rotulo: 'Seta', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'e.seta', semValor: "(e.seta IS NULL OR e.seta = '')" },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: "IF(e.ativo = 1, 'S', 'N')" },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: 'DATE(e.data_cadastro)' },
		exige_qtd_min_max: { rotulo: 'Área exige mínimo e máximo', grupo: 'Identificação', tipo: 'sn', sql: "COALESCE(a.exige_qtd_min_max, 'N')" },
		tem_produto: { rotulo: 'Tem produto vinculado', grupo: 'Produtos', tipo: 'sn', get sql() { return `IF(${SQL.qtd_produtos()} > 0, 'S', 'N')`; } },
		qtd_produtos: { rotulo: 'Quantidade de produtos', grupo: 'Produtos', tipo: 'numero', get sql() { return SQL.qtd_produtos(); } },
		produto_vinculado: { rotulo: 'Produto vinculado (código ou descrição)', grupo: 'Produtos', tipo: 'texto', get sql() { return SQL.produto_vinculado(); } },
		sem_min_max: { rotulo: 'Produtos sem mínimo e máximo', grupo: 'Produtos', tipo: 'numero', get sql() { return SQL.sem_min_max(); } },
		principal: { rotulo: 'É o endereço principal de algum produto', grupo: 'Produtos', tipo: 'sn', get sql() { return `IF(${SQL.qtd_principal()} > 0, 'S', 'N')`; } },
		reposicao_pendente: { rotulo: 'Tem reposição pendente', grupo: 'Reposição', tipo: 'sn', get sql() { return `IF(${SQL.reposicoes_pendentes()} > 0, 'S', 'N')`; } },
		reposicoes_pendentes: { rotulo: 'Reposições pendentes', grupo: 'Reposição', tipo: 'numero', get sql() { return SQL.reposicoes_pendentes(); } },
	};
}

/*
 * Colunas da grid. Tipos próprios desenhados no front: endereco (nome em destaque + área/setor abaixo), empresa,
 * seta, contagem ("Nenhum" quando zero) e situacao.
 */
function colunas() {
	return {
		nome: { rotulo: 'Endereço', grupo: 'Identificação', tipo: 'endereco', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		setor_estoque: { rotulo: 'Setor de estoque', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'setor_estoque_nome', ordem: 'setor_estoque_nome' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'empresa_nome' },
		seta: { rotulo: 'Seta', grupo: 'Identificação', tipo: 'seta', padrao: true, dado: 'seta', ordem: 'seta' },
		qtd_produtos: { rotulo: 'Produtos', grupo: 'Produtos', tipo: 'contagem', padrao: true, dado: 'qtd_produtos', ordem: 'qtd_produtos' },
		reposicoes_pendentes: { rotulo: 'Reposições pendentes', grupo: 'Reposição', tipo: 'contagem', padrao: true, dado: 'reposicoes_pendentes', ordem: 'reposicoes_pendentes' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		area: { rotulo: 'Área', grupo: 'Identificação', tipo: 'texto', dado: 'area_descricao', ordem: 'area_descricao' },
		setor: { rotulo: 'Setor de endereçamento', grupo: 'Identificação', tipo: 'texto', dado: 'setor_descricao', ordem: 'setor_descricao' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', sql: "IF(e.data_cadastro > '1900-01-01', DATE_FORMAT(e.data_cadastro, '%Y-%m-%d'), NULL)" },
		exige_qtd_min_max: { rotulo: 'Exige mín./máx.', grupo: 'Identificação', tipo: 'sn', dado: 'exige_qtd_min_max', ordem: 'exige_qtd_min_max' },
		sem_min_max: { rotulo: 'Produtos sem mín./máx.', grupo: 'Produtos', tipo: 'contagem', get sql() { return SQL.sem_min_max(); } },
		qtd_principal: { rotulo: 'Principal de', grupo: 'Produtos', tipo: 'contagem', get sql() { return SQL.qtd_principal(); } },
	};
}

const ATALHOS = [
	{ nome: 'Com reposição pendente', definicao: { op: 'E', itens: [{ campo: 'reposicao_pendente', operador: 'sim' }] } },
	{ nome: 'Sem produtos', definicao: { op: 'E', itens: [{ campo: 'tem_produto', operador: 'nao' }] } },
	{ nome: 'Produtos sem mínimo e máximo em área que exige', definicao: { op: 'E', itens: [{ campo: 'exige_qtd_min_max', operador: 'sim' }, { campo: 'sem_min_max', operador: 'maior', valor: '0' }] } },
];

async function permitido() { return () => true; }

/** Setores de endereçamento das empresas liberadas, para a lista do filtro avançado. */
async function setoresLiberados(req) {
	const filtro = await require('../../utils/filiais_usuario').condicao(req, 'st.filial_id');
	return banco.consultar(`SELECT st.codigo, st.descricao, st.ativo, a.descricao area FROM ${PRI()}.enderecamento_setor st
		LEFT JOIN ${PRI()}.enderecamento_area a ON a.codigo = st.area_id WHERE 1 = 1${filtro} ORDER BY a.descricao, st.descricao`);
}

/** GET /enderecamento/filtros */
async function catalogo(req, res) {
	try {
		const opcoes = {
			empresa: (await comum.empresasLiberadas(req)).map((x) => ({ valor: Number(x.codigo), texto: `${x.codigo} - ${x.nome}` })),
			setor_estoque: (await comum.setoresEstoqueLiberados(req)).map((x) => ({ valor: Number(x.codigo), texto: `${x.nome}${x.ativo === 'N' ? ' (inativo)' : ''}` })),
			area: (await areasLiberadas(req)).map((x) => ({ valor: Number(x.codigo), texto: `${x.descricao}${x.ativo === 'N' ? ' (inativa)' : ''}` })),
			setor: (await setoresLiberados(req)).map((x) => ({ valor: Number(x.codigo), texto: `${x.area ? `${x.area} / ` : ''}${x.descricao}${x.ativo === 'N' ? ' (inativo)' : ''}` })),
			seta: Object.entries(SETAS).map(([valor, texto]) => ({ valor, texto })),
		};
		res.json({ campos: catalogoPublico(campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS });
	} catch (erro) {
		comum.falha(res, erro, 'carregar os filtros dos endereços');
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS, SQL, SETAS };
