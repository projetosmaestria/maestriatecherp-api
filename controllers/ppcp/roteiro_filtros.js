const { QueryTypes } = require('sequelize');
const producao = require('../../databases/sq_producao');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const { segundosSql, tipoFerramentaSql, temTipoFerramenta } = require('../../services/ppcp/roteiro');

/*
 * Filtro avançado e colunas da grid da listagem PPCP > Roteiros de produção (controllers/ppcp/roteiro.js).
 * A listagem é SQL sobre operacoes (apelido "o", banco _producao); as subconsultas usam o.CODIGO.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => producao.query(sql, { replacements, type: QueryTypes.SELECT });

const ETAPAS = 'SELECT COUNT(*) FROM itemoperacao i WHERE i.OPERACAO = o.CODIGO';
const MINUTOS = (coluna) => `(SELECT ROUND(COALESCE(SUM(${segundosSql(`i.${coluna}`)}), 0) / 60, 1) FROM itemoperacao i WHERE i.OPERACAO = o.CODIGO)`;
// Marca trocada pela listagem pelas empresas liberadas ao usuário (visibilidade_producao, alias pr); sem troca é só um comentário
const EMPRESAS = '/*EMPRESAS_PR*/';
// OPs geradas a partir do roteiro: operacao_producao.CODIGO_OP guarda a etapa (itemoperacao.CODIGO), no desktop e na web
const OPS = (condicao = '') => `(SELECT COUNT(DISTINCT op.PRODUCAO) FROM operacao_producao op JOIN itemoperacao i ON i.CODIGO = op.CODIGO_OP
	JOIN producoes pr ON pr.CODIGO = op.PRODUCAO WHERE i.OPERACAO = o.CODIGO ${condicao} ${EMPRESAS})`;
const ULTIMA_OP = `(SELECT DATE_FORMAT(MAX(pr.INICIO), '%Y-%m-%d') FROM operacao_producao op JOIN itemoperacao i ON i.CODIGO = op.CODIGO_OP
	JOIN producoes pr ON pr.CODIGO = op.PRODUCAO WHERE i.OPERACAO = o.CODIGO AND pr.INICIO > '1900-01-01' ${EMPRESAS})`;
const PRODUTO = (coluna) => () => `(SELECT ${coluna} FROM ${P()}_publico.cad_prod p WHERE p.CODIGO = o.COD_PRODUTO)`;
const temEtapa = (condicao) => `EXISTS (SELECT 1 FROM itemoperacao i WHERE i.OPERACAO = o.CODIGO AND ${condicao})`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Produto
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: 'o.COD_PRODUTO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		get produto_descricao() { return { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: PRODUTO('p.DESCRICAO')() }; },
		get referencia() { return { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: PRODUTO('p.NUM_ORIGINAL')() }; },
		get produto_ativo() { return { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', sql: PRODUTO('p.ATIVO')() }; },
		get roteiro_padrao() { return { rotulo: 'É o roteiro padrão do produto', grupo: 'Produto', tipo: 'sn', sql: `IF(o.ROTEIRO = COALESCE(${PRODUTO('p.ROTEIRO_PADRAO')()}, 1), 'S', 'N')` }; },

		// Roteiro
		roteiro: { rotulo: 'Número do roteiro', grupo: 'Roteiro', tipo: 'numero', sql: 'o.ROTEIRO' },
		setor: { rotulo: 'Setor de estoque', grupo: 'Roteiro', tipo: 'lista', sql: 'o.SETOR', semValor: '(COALESCE(o.SETOR, 0) = 0)' },
		etapas: { rotulo: 'Quantidade de etapas', grupo: 'Roteiro', tipo: 'numero', sql: `(${ETAPAS})` },
		tempo_total: { rotulo: 'Tempo previsto por unidade (min)', grupo: 'Roteiro', tipo: 'numero', sql: MINUTOS('TEMPO_PREV') },
		setup_total: { rotulo: 'Setup total (min)', grupo: 'Roteiro', tipo: 'numero', sql: MINUTOS('SETUP') },

		// Etapas
		celula: { rotulo: 'Usa a célula de trabalho', grupo: 'Etapas', tipo: 'lista', sql: 'o.CODIGO', emLista: (v) => temEtapa(`i.COD_CELULA_TER IN (${v})`), semValor: `(NOT ${temEtapa('1 = 1')})` },
		recurso: { rotulo: 'Usa o recurso', grupo: 'Etapas', tipo: 'lista', sql: 'o.CODIGO', emLista: (v) => temEtapa(`i.COD_RECURSO IN (${v})`), semValor: `(NOT ${temEtapa('1 = 1')})` },
		get ferramenta() { return { rotulo: 'Usa a ferramenta', grupo: 'Etapas', tipo: 'lista', sql: 'o.CODIGO', emLista: (v) => temEtapa(`i.FERRAMENTA IN (${v}) AND ${tipoFerramentaSql('i')} = 'F'`), semValor: `(NOT ${temEtapa('1 = 1')})` }; },
		get conjunto() { return { rotulo: 'Usa o conjunto', grupo: 'Etapas', tipo: 'lista', sql: 'o.CODIGO', emLista: (v) => temEtapa(`i.FERRAMENTA IN (${v}) AND ${tipoFerramentaSql('i')} = 'C'`), semValor: `(NOT ${temEtapa('1 = 1')})` }; },
		celula_externa: { rotulo: 'Tem etapa em célula externa (terceirizada)', grupo: 'Etapas', tipo: 'sn', sql: `IF(${temEtapa("EXISTS (SELECT 1 FROM celulas_trab c WHERE c.CODIGO = i.COD_CELULA_TER AND c.TIPO = 'E')")}, 'S', 'N')` },
		etapa_descricao: { rotulo: 'Descrição de alguma etapa', grupo: 'Etapas', tipo: 'texto', sql: "(SELECT GROUP_CONCAT(i.DESCRICAO SEPARATOR ' | ') FROM itemoperacao i WHERE i.OPERACAO = o.CODIGO)" },
		sem_tempo: { rotulo: 'Tem etapa sem tempo previsto', grupo: 'Etapas', tipo: 'sn', sql: `IF(${temEtapa(`${segundosSql('i.TEMPO_PREV')} = 0`)}, 'S', 'N')` },

		// Ordens de produção
		ops: { rotulo: 'OPs geradas', grupo: 'Ordens de produção', tipo: 'numero', sql: OPS() },
		ops_abertas: { rotulo: 'OPs em aberto', grupo: 'Ordens de produção', tipo: 'numero', sql: OPS("AND pr.SITUACAO = 'A'") },
		ultima_op: { rotulo: 'Última OP (início)', grupo: 'Ordens de produção', tipo: 'data', sql: ULTIMA_OP },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): produto (descrição + referência), setor e celulas.
 */
function colunas() {
	return {
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'produto', ordem: 'produto' },
		roteiro: { rotulo: 'Roteiro', grupo: 'Roteiro', tipo: 'roteiro', padrao: true, dado: 'roteiro', ordem: 'roteiro' },
		setor: { rotulo: 'Setor', grupo: 'Roteiro', tipo: 'setor', padrao: true, dado: 'setor', ordem: 'setor' },
		etapas: { rotulo: 'Etapas', grupo: 'Roteiro', tipo: 'quantidade', padrao: true, dado: 'etapas', ordem: 'etapas' },
		tempo_total: { rotulo: 'Tempo previsto', grupo: 'Roteiro', tipo: 'tempo', padrao: true, dado: 'tempo_total', ordem: 'tempo_total' },
		celulas: { rotulo: 'Células de trabalho', grupo: 'Etapas', tipo: 'celulas', padrao: true, dado: 'celulas', ordem: false },

		codigo: { rotulo: 'Código do roteiro', grupo: 'Roteiro', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		get referencia() { return { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: `NULLIF(TRIM(${PRODUTO('p.NUM_ORIGINAL')()}), '')` }; },
		setup_total: { rotulo: 'Setup total', grupo: 'Roteiro', tipo: 'tempo', dado: 'setup_total', ordem: 'setup_total' },
		recursos: { rotulo: 'Recursos', grupo: 'Etapas', tipo: 'texto', sql: '(SELECT GROUP_CONCAT(DISTINCT r.NOME ORDER BY r.NOME SEPARATOR \', \') FROM itemoperacao i JOIN recursos r ON r.CODIGO = i.COD_RECURSO WHERE i.OPERACAO = o.CODIGO)', ordem: false },
		get ferramentas() {
			const tipo = tipoFerramentaSql('i');
			return { rotulo: 'Ferramentas e conjuntos', grupo: 'Etapas', tipo: 'texto', ordem: false, sql: `(SELECT GROUP_CONCAT(DISTINCT IF(${tipo} = 'C', CONCAT('Conjunto: ', TRIM(cj.DESCRICAO)), TRIM(p.DESCRICAO)) SEPARATOR ', ')
				FROM itemoperacao i LEFT JOIN ferramentas f ON f.CODIGO = i.FERRAMENTA AND ${tipo} = 'F' LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = f.PRODUTO
				LEFT JOIN conjunto cj ON cj.CODIGO = i.FERRAMENTA AND ${tipo} = 'C' WHERE i.OPERACAO = o.CODIGO AND i.FERRAMENTA > 0)` };
		},
		ops: { rotulo: 'OPs geradas', grupo: 'Ordens de produção', tipo: 'quantidade', sql: OPS() },
		ops_abertas: { rotulo: 'OPs em aberto', grupo: 'Ordens de produção', tipo: 'quantidade', sql: OPS("AND pr.SITUACAO = 'A'") },
		ultima_op: { rotulo: 'Última OP', grupo: 'Ordens de produção', tipo: 'data', sql: ULTIMA_OP },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com OP em aberto', definicao: { op: 'E', itens: [{ campo: 'ops_abertas', operador: 'maior', valor: 0 }] } },
	{ nome: 'Nunca usados em OP', definicao: { op: 'E', itens: [{ campo: 'ops', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com etapa sem tempo previsto', definicao: { op: 'E', itens: [{ campo: 'sem_tempo', operador: 'sim' }] } },
	{ nome: 'Com etapa terceirizada', definicao: { op: 'E', itens: [{ campo: 'celula_externa', operador: 'sim' }] } },
	{ nome: 'De produto inativo', definicao: { op: 'E', itens: [{ campo: 'produto_ativo', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /operacoes/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		await temTipoFerramenta();
		const [setores, celulas, recursos, ferramentas, conjuntos] = await Promise.all([
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${P()}_principal.setores WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar("SELECT CODIGO valor, TRIM(NOME) texto FROM celulas_trab WHERE TRIM(NOME) <> '' ORDER BY NOME").catch(() => []),
			consultar("SELECT CODIGO valor, TRIM(NOME) texto FROM recursos WHERE TRIM(NOME) <> '' ORDER BY NOME").catch(() => []),
			consultar(`SELECT f.CODIGO valor, TRIM(COALESCE(p.DESCRICAO, CONCAT('Ferramenta ', f.CODIGO))) texto FROM ferramentas f LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = f.PRODUTO ORDER BY 2`).catch(() => []),
			consultar("SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM conjunto WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO").catch(() => []),
		]);
		const opcoes = { setor: setores, celula: celulas, recurso: recursos, ferramenta: ferramentas, conjunto: conjuntos };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de roteiros:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, EMPRESAS };
