const { QueryTypes } = require('sequelize');
const producao = require('../../databases/sq_producao');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const { segundosSql, tipoFerramentaSql, temTipoFerramenta, temRoteiroGrupo, grupoNaBase } = require('../../services/ppcp/roteiro');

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

/*
 * Roteiro por produto ou por grupo de produtos (scripts_banco/script_roteiro_grupo.sql): o roteiro é do grupo quando
 * COD_PRODUTO = 0 e GRUPO_ID > 0. Sem o script na base (grupoNaBase() falso; chame temRoteiroGrupo() antes), todo
 * roteiro é do produto e as expressões não citam as colunas novas.
 */
const EH_GRUPO = () => (grupoNaBase() ? '(o.COD_PRODUTO = 0 AND o.GRUPO_ID > 0)' : '(1 = 0)');
const TIPO = () => `IF(${EH_GRUPO()}, 'G', 'P')`;
const GRUPO_DO_ROTEIRO = () => (grupoNaBase() ? 'IF(o.COD_PRODUTO = 0, o.GRUPO_ID, 0)' : '0');
const GRUPO_DO_PRODUTO = () => `COALESCE((SELECT p.GRUPO FROM ${P()}_publico.cad_prod p WHERE p.CODIGO = o.COD_PRODUTO), 0)`;
const PADRAO_DO_GRUPO = () => `(SELECT gp.ROTEIRO_PADRAO FROM ${P()}_publico.cad_pgru gp WHERE gp.CODIGO = o.GRUPO_ID)`;
// Roteiro do grupo que vale para os produtos do grupo sem roteiro próprio: o padrão do grupo (quando existe) ou o de menor número
const EFETIVO_NO_GRUPO = () => (grupoNaBase() ? `o.ROTEIRO = COALESCE(
	(SELECT o3.ROTEIRO FROM operacoes o3 WHERE o3.COD_PRODUTO = 0 AND o3.GRUPO_ID = o.GRUPO_ID AND o3.ROTEIRO = ${PADRAO_DO_GRUPO()} LIMIT 1),
	(SELECT MIN(o3.ROTEIRO) FROM operacoes o3 WHERE o3.COD_PRODUTO = 0 AND o3.GRUPO_ID = o.GRUPO_ID))` : '(1 = 0)');
// Produtos fabricados do grupo: ativos e com estrutura (com_prod), os que o Gerador de OPs produz
const FABRICADO = (alias) => `COALESCE(${alias}.ATIVO, 'S') <> 'N' AND EXISTS (SELECT 1 FROM ${P()}_publico.com_prod cp WHERE cp.PRODUTO = ${alias}.CODIGO)`;
// Produtos fabricados do grupo sem roteiro próprio (são os que usam o roteiro do grupo ao gerar a OP)
const PRODUTOS_SEM_PROPRIO = (grupo) => `(SELECT COUNT(*) FROM ${P()}_publico.cad_prod pu WHERE pu.GRUPO = ${grupo} AND ${FABRICADO('pu')}
	AND NOT EXISTS (SELECT 1 FROM operacoes op4 WHERE op4.COD_PRODUTO = pu.CODIGO))`;
const PRODUTOS_USAM = () => (grupoNaBase() ? `IF(${EH_GRUPO()} AND ${EFETIVO_NO_GRUPO()}, ${PRODUTOS_SEM_PROPRIO('o.GRUPO_ID')}, 0)` : '0');
const PADRAO_PRODUTO = () => `IF(o.ROTEIRO = COALESCE(${PRODUTO('p.ROTEIRO_PADRAO')()}, 1), 'S', 'N')`;
const E_PADRAO = () => (grupoNaBase() ? `IF(${EH_GRUPO()}, IF(o.ROTEIRO = COALESCE(${PADRAO_DO_GRUPO()}, -1), 'S', 'N'), ${PADRAO_PRODUTO()})` : PADRAO_PRODUTO());

/** Campos do filtro avançado. */
function campos() {
	return {
		// Produto
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: 'o.COD_PRODUTO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		get produto_descricao() { return { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: PRODUTO('p.DESCRICAO')() }; },
		get referencia() { return { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: PRODUTO('p.NUM_ORIGINAL')() }; },
		get produto_ativo() { return { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', sql: PRODUTO('p.ATIVO')() }; },
		get grupo_produto() { return { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'lista', sql: GRUPO_DO_PRODUTO(), ajuda: 'Só os roteiros de produto, pelo grupo do produto' }; },

		// Roteiro
		get tipo() { return { rotulo: 'Roteiro para (produto ou grupo)', grupo: 'Roteiro', tipo: 'lista', valorTexto: true, sql: TIPO() }; },
		get grupo_roteiro() { return { rotulo: 'Grupo do roteiro de grupo', grupo: 'Roteiro', tipo: 'lista', sql: GRUPO_DO_ROTEIRO(), semValor: `(${GRUPO_DO_ROTEIRO()} = 0)` }; },
		get roteiro_padrao() { return { rotulo: 'É o roteiro padrão (do produto ou do grupo)', grupo: 'Roteiro', tipo: 'sn', sql: E_PADRAO() }; },
		get grupo_com_padrao() {
			return { rotulo: 'Grupo com roteiro padrão definido', grupo: 'Roteiro', tipo: 'sn', ajuda: 'Só os roteiros de grupo',
				sql: grupoNaBase() ? `IF(${EH_GRUPO()} AND EXISTS (SELECT 1 FROM operacoes o5 WHERE o5.COD_PRODUTO = 0 AND o5.GRUPO_ID = o.GRUPO_ID AND o5.ROTEIRO = ${PADRAO_DO_GRUPO()}), 'S', 'N')` : "'N'" };
		},
		get produtos_usam() { return { rotulo: 'Produtos que usam o roteiro do grupo', grupo: 'Roteiro', tipo: 'numero', sql: PRODUTOS_USAM(), ajuda: 'Produtos ativos do grupo, com estrutura e sem roteiro próprio' }; },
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
 * Colunas da grid. Tipos próprios da tela (desenhados no front): produto ("Aplica-se a": o produto com a referência ou
 * o grupo com os produtos que usam), tipo_roteiro, roteiro, setor e celulas.
 */
function colunas() {
	return {
		produto: { rotulo: 'Aplica-se a', grupo: 'Roteiro', tipo: 'produto', fixa: true, padrao: true, dado: 'produto', ordem: 'produto' },
		tipo: { rotulo: 'Roteiro para', grupo: 'Roteiro', tipo: 'tipo_roteiro', dado: 'tipo', ordem: 'tipo' },
		grupo: { rotulo: 'Grupo', grupo: 'Roteiro', tipo: 'texto', dado: 'grupo_nome', ordem: 'grupo' },
		produtos_usam: { rotulo: 'Produtos que usam', grupo: 'Roteiro', tipo: 'produtos_usam', dado: 'produtos_usam', ordem: 'produtos_usam' },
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
	{ nome: 'Roteiros de grupo', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['G'] }] } },
	{ nome: 'Grupos sem roteiro padrão', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['G'] }, { campo: 'grupo_com_padrao', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /operacoes/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		await Promise.all([temTipoFerramenta(), temRoteiroGrupo()]);
		const [setores, celulas, recursos, ferramentas, conjuntos, grupos] = await Promise.all([
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${P()}_principal.setores WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar("SELECT CODIGO valor, TRIM(NOME) texto FROM celulas_trab WHERE TRIM(NOME) <> '' ORDER BY NOME").catch(() => []),
			consultar("SELECT CODIGO valor, TRIM(NOME) texto FROM recursos WHERE TRIM(NOME) <> '' ORDER BY NOME").catch(() => []),
			consultar(`SELECT f.CODIGO valor, TRIM(COALESCE(p.DESCRICAO, CONCAT('Ferramenta ', f.CODIGO))) texto FROM ferramentas f LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = f.PRODUTO ORDER BY 2`).catch(() => []),
			consultar("SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM conjunto WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO").catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(TRIM(NOME), IF(ATIVO = 'N', ' (inativo)', '')) texto FROM ${P()}_publico.cad_pgru WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
		]);
		const tipos = [{ valor: 'P', texto: 'Produto' }, ...(grupoNaBase() ? [{ valor: 'G', texto: 'Grupo de produtos' }] : [])];
		const opcoes = { setor: setores, celula: celulas, recurso: recursos, ferramenta: ferramentas, conjunto: conjuntos, grupo_roteiro: grupos, grupo_produto: grupos, tipo: tipos };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de roteiros:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, EMPRESAS,
	sql: { EH_GRUPO, TIPO, GRUPO_DO_ROTEIRO, EFETIVO_NO_GRUPO, FABRICADO, PRODUTOS_SEM_PROPRIO, PRODUTOS_USAM },
};
