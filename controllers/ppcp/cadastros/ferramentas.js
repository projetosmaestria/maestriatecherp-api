const { PRODUCAO, PUBLICO, comNome, opcoesDe, contar, qtd, ativoSql, filtroAtivo, tem } = require('./util');

/*
 * PPCP > Cadastros > Ferramentas (ferramentas). Regras do desktop (CadFerramentas.pas / Ferramentas.pas): a
 * ferramenta é um produto do cadastro (obrigatório); vida útil com o tipo da vida (minutos, horas, dias, meses ou
 * anos), data de aquisição, vida acumulada, quantidade, custo por hora (o desktop sugere o custo médio do produto)
 * e referência. Em uso (não exclui): etapas de roteiro, operações das ordens de produção, máquinas e conjuntos
 * (o item do conjunto grava o produto da ferramenta).
 */

// Gravado como o desktop grava (texto do combo); a leitura não diferencia maiúsculas (há bases com "HORAS")
const TIPOS_VIDA = { Minutos: 'Minutos', Horas: 'Horas', Dias: 'Dias', Meses: 'Meses', Anos: 'Anos' };
const QTD_MAQUINAS = () => qtd(`${PRODUCAO}.maquinas_ferramentas mf`, 'mf.ID_FERRAMENTA = f.CODIGO');
const QTD_CONJUNTOS = () => `(SELECT COUNT(DISTINCT i.CONJUNTO) FROM ${PRODUCAO}.itemconjunto i WHERE i.COD_PROD = f.PRODUTO AND f.PRODUTO > 0)`;
// Na etapa do roteiro o mesmo campo guarda ferramenta ou conjunto (itemoperacao.FERRAMENTA_TIPO, quando existe)
const SO_FERRAMENTA = (alias = '', tabela = 'itemoperacao') => (tem(tabela, 'FERRAMENTA_TIPO') ? ` AND COALESCE(${alias}FERRAMENTA_TIPO, 'F') = 'F'` : '');
const QTD_ETAPAS = () => qtd(`${PRODUCAO}.itemoperacao i`, `i.FERRAMENTA = f.CODIGO${SO_FERRAMENTA('i.')}`);
const AQUISICAO = "IF(f.DT_AQUISICAO > '1900-12-31', DATE_FORMAT(f.DT_AQUISICAO, '%Y-%m-%d'), NULL)";
const TIPO_VIDA = "CONCAT(UPPER(LEFT(TRIM(f.TIPO_VIDA), 1)), LOWER(SUBSTRING(TRIM(f.TIPO_VIDA), 2)))";

module.exports = {
	chave: 'ferramentas',
	tela: 'ppcp_ferramentas',
	item: '428',
	tabela: 'ferramentas',
	alias: 'f',
	colunasOpcionais: [['ferramentas', 'ATIVO'], ['itemoperacao', 'FERRAMENTA_TIPO'], ['operacao_producao', 'FERRAMENTA_TIPO']],
	nome: { singular: 'ferramenta', plural: 'ferramentas', artigo: 'a' },
	semUso: 'desmarque-a e exclua as demais, ou inative o cadastro',

	select: () => `f.CODIGO codigo, f.PRODUTO produto, TRIM(p.DESCRICAO) descricao_produto, TRIM(p.NUM_ORIGINAL) num_original,
		p.CUSTO_MEDIO custo_medio, f.REFERENCIA referencia, f.QUANTIDADE quantidade, f.VIDA_UTIL vida_util,
		${TIPO_VIDA} tipo_vida, ${AQUISICAO} dt_aquisicao, f.VIDA_ACUMULATIVA vida_acumulativa, f.CUSTO_HORA custo_hora,
		${QTD_MAQUINAS()} qtd_maquinas, ${QTD_CONJUNTOS()} qtd_conjuntos, ${QTD_ETAPAS()} qtd_etapas, ${ativoSql('f', 'ferramentas')} ativo`,
	joins: () => `LEFT JOIN ${PUBLICO}.cad_prod p ON p.CODIGO = f.PRODUTO`,
	// O desktop procura pelo código do parâmetro COD_PROD_PRODUCAO; aqui valem todos eles, seja qual for o parâmetro
	busca: {
		textos: ['p.DESCRICAO', 'f.REFERENCIA', 'p.NUM_ORIGINAL', 'p.NUM_FABRICANTE', 'p.OUTRO_COD'],
		codigos: ['f.CODIGO', 'f.PRODUTO'],
		condicoes: () => [`EXISTS (SELECT 1 FROM ${PUBLICO}.cad_prod_referencia pr WHERE pr.LIG_COD_PRODUTO = f.PRODUTO AND pr.REFERENCIA LIKE :texto)`],
	},
	filtros: {
		ativo: filtroAtivo('f', 'ferramentas'),
		tipo_vida: (v) => (TIPOS_VIDA[v] ? ['UPPER(TRIM(f.TIPO_VIDA)) = UPPER(:tipo_vida)', { tipo_vida: v }] : null),
	},
	ordenacoes: {
		ativo: 'ativo',
		codigo: 'f.CODIGO', descricao_produto: 'p.DESCRICAO', referencia: 'f.REFERENCIA', quantidade: 'f.QUANTIDADE', vida_util: 'f.VIDA_UTIL',
		dt_aquisicao: 'f.DT_AQUISICAO', custo_hora: 'f.CUSTO_HORA', qtd_maquinas: 'qtd_maquinas', qtd_conjuntos: 'qtd_conjuntos', qtd_etapas: 'qtd_etapas',
	},
	ordemPadrao: 'descricao_produto',

	campos: () => ({
		codigo: { rotulo: 'Código da ferramenta', grupo: 'Identificação', tipo: 'numero', sql: 'f.CODIGO' },
		get ativo() { return { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ativoSql('f', 'ferramentas') }; },
		produto: { rotulo: 'Código do produto', grupo: 'Identificação', tipo: 'numero', sql: 'f.PRODUTO' },
		descricao_produto: { rotulo: 'Descrição do produto', grupo: 'Identificação', tipo: 'texto', sql: 'p.DESCRICAO' },
		referencia: { rotulo: 'Referência da ferramenta', grupo: 'Identificação', tipo: 'texto', sql: 'f.REFERENCIA' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Identificação', tipo: 'numero', sql: 'f.QUANTIDADE' },
		vida_util: { rotulo: 'Vida útil', grupo: 'Vida útil', tipo: 'numero', sql: 'f.VIDA_UTIL' },
		tipo_vida: { rotulo: 'Unidade da vida útil', grupo: 'Vida útil', tipo: 'lista', valorTexto: true, sql: TIPO_VIDA },
		vida_acumulativa: { rotulo: 'Vida acumulada', grupo: 'Vida útil', tipo: 'texto', sql: 'f.VIDA_ACUMULATIVA' },
		dt_aquisicao: { rotulo: 'Data de aquisição', grupo: 'Vida útil', tipo: 'data', sql: AQUISICAO },
		custo_hora: { rotulo: 'Custo por hora', grupo: 'Custo', tipo: 'numero', unidade: 'R$', sql: 'f.CUSTO_HORA' },
		get qtd_maquinas() { return { rotulo: 'Máquinas que usam', grupo: 'Uso', tipo: 'numero', sql: QTD_MAQUINAS() }; },
		get qtd_conjuntos() { return { rotulo: 'Conjuntos que usam', grupo: 'Uso', tipo: 'numero', sql: QTD_CONJUNTOS() }; },
		get qtd_etapas() { return { rotulo: 'Etapas de roteiro que usam', grupo: 'Uso', tipo: 'numero', sql: QTD_ETAPAS() }; },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao_produto: { rotulo: 'Ferramenta (produto)', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao_produto', ordem: 'descricao_produto' },
		referencia: { rotulo: 'Referência', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'referencia', ordem: 'referencia' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Identificação', tipo: 'quantidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		vida: { rotulo: 'Vida útil', grupo: 'Vida útil', tipo: 'vida', padrao: true, dado: 'vida_util', ordem: 'vida_util' },
		dt_aquisicao: { rotulo: 'Aquisição', grupo: 'Vida útil', tipo: 'data', padrao: true, dado: 'dt_aquisicao', ordem: 'dt_aquisicao' },
		vida_acumulativa: { rotulo: 'Vida acumulada', grupo: 'Vida útil', tipo: 'texto', dado: 'vida_acumulativa', ordem: false },
		custo_hora: { rotulo: 'Custo/hora', grupo: 'Custo', tipo: 'moeda', padrao: true, dado: 'custo_hora', ordem: 'custo_hora' },
		qtd_maquinas: { rotulo: 'Máquinas', grupo: 'Uso', tipo: 'numero', dado: 'qtd_maquinas', ordem: 'qtd_maquinas' },
		qtd_conjuntos: { rotulo: 'Conjuntos', grupo: 'Uso', tipo: 'numero', dado: 'qtd_conjuntos', ordem: 'qtd_conjuntos' },
		qtd_etapas: { rotulo: 'Etapas de roteiro', grupo: 'Uso', tipo: 'numero', dado: 'qtd_etapas', ordem: 'qtd_etapas' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	atalhos: [
		{ nome: 'Sem data de aquisição', definicao: { op: 'E', itens: [{ campo: 'dt_aquisicao', operador: 'vazio' }] } },
		{ nome: 'Sem uso (máquinas, conjuntos e roteiros)', definicao: { op: 'E', itens: [{ campo: 'qtd_maquinas', operador: 'igual', valor: 0 }, { campo: 'qtd_conjuntos', operador: 'igual', valor: 0 }, { campo: 'qtd_etapas', operador: 'igual', valor: 0 }] } },
	],
	opcoes: async () => ({ tipos_vida: opcoesDe(TIPOS_VIDA) }),
	opcoesFiltro: async () => ({ tipo_vida: opcoesDe(TIPOS_VIDA) }),

	async montar(body, { v }) {
		const dados = {
			PRODUTO: await v.vinculo('produto', 'o produto da ferramenta', `SELECT CODIGO FROM ${PUBLICO}.cad_prod WHERE CODIGO = :codigo`, { obrigatorio: true }),
			REFERENCIA: v.texto('referencia', 'a referência', { max: 100 }),
			QUANTIDADE: v.decimal('quantidade', 'a quantidade', { max: 999999.9999 }),
			VIDA_UTIL: v.decimal('vida_util', 'a vida útil', { max: 999.99, casas: 2 }),
			TIPO_VIDA: v.opcao('tipo_vida', 'a unidade da vida útil', TIPOS_VIDA, { padrao: 'Horas' }),
			DT_AQUISICAO: v.data('dt_aquisicao', 'a data de aquisição'),
			VIDA_ACUMULATIVA: v.texto('vida_acumulativa', 'a vida acumulada', { max: 100 }),
			CUSTO_HORA: v.decimal('custo_hora', 'o custo por hora', { max: 9999999999.9999 }),
		};
		// O desktop grava 0000-00-00 quando não há data
		if (!dados.DT_AQUISICAO) dados.DT_AQUISICAO = '0000-00-00';
		return { dados };
	},

	usos: () => [
		{ nome: 'etapa(s) de roteiro', sql: contar(`${PRODUCAO}.itemoperacao`, `FERRAMENTA = :codigo${SO_FERRAMENTA()}`) },
		{ nome: 'operação(ões) de ordem de produção', sql: contar(`${PRODUCAO}.operacao_producao`, `FERRAMENTA = :codigo${SO_FERRAMENTA('', 'operacao_producao')}`) },
		{ nome: 'máquina(s)', sql: contar(`${PRODUCAO}.maquinas_ferramentas`, 'ID_FERRAMENTA = :codigo') },
		{ nome: 'conjunto(s)', sql: `SELECT COUNT(DISTINCT i.CONJUNTO) qtd FROM ${PRODUCAO}.itemconjunto i JOIN ${PRODUCAO}.ferramentas f ON f.PRODUTO = i.COD_PROD AND f.PRODUTO > 0 WHERE f.CODIGO = :codigo` },
	],
	rotulos: {
		ativo: 'Situação',
		produto: 'Produto', referencia: 'Referência', quantidade: 'Quantidade', vida_util: 'Vida útil', tipo_vida: 'Unidade da vida útil',
		dt_aquisicao: 'Data de aquisição', vida_acumulativa: 'Vida acumulada', custo_hora: 'Custo por hora',
	},
	paraLog: (r) => ({
		ativo: r.ativo === 'N' ? 'Inativo' : 'Ativo',
		produto: comNome(r.produto, r.descricao_produto), referencia: r.referencia,
		quantidade: Number(r.quantidade || 0).toLocaleString('pt-BR', { maximumFractionDigits: 4 }),
		vida_util: Number(r.vida_util || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 }), tipo_vida: r.tipo_vida,
		dt_aquisicao: r.dt_aquisicao ? r.dt_aquisicao.split('-').reverse().join('/') : '', vida_acumulativa: r.vida_acumulativa,
		custo_hora: Number(r.custo_hora || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }),
	}),
	descricao: (r) => `${r.descricao_produto || `Produto ${r.produto}`}${r.referencia ? ` (${r.referencia})` : ''}`,
};
