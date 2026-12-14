const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > SPED > Gerar SPED Fiscal (histórico das gerações,
 * controllers/contabil/sped_fiscal.js index). A listagem usa principal.sped_geracao com o apelido "G" e a empresa em
 * principal.empresas ("e"); o usuário vem de publico.cad_vend. Mantenha CAMPOS e COLUNAS alinhados.
 */

const MESES = competenciaFiltros.MESES;
const SITUACOES = { P: 'Processando', C: 'Concluída', E: 'Erro', T: 'Transmitida' };
const FINALIDADES = { 0: 'Original', 1: 'Substituto' };
const PERFIS = { A: 'Perfil A', B: 'Perfil B', C: 'Perfil C' };

const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	USUARIO: () => `(SELECT TRIM(v.APELIDO) FROM ${bancoEmpresa.banco('publico')}.cad_vend v WHERE v.CODIGO = G.LIG_ID_USUARIO LIMIT 1)`,
	PERIODO: "CONCAT(LPAD(G.MES, 2, '0'), '/', G.ANO)",
	TEM_SUBSTITUTO: "IF(EXISTS (SELECT 1 FROM sped_geracao X WHERE X.ID_GERACAO_ORIGINAL = G.ID), 'S', 'N')",
	// Arquivo mais recente do período e empresa (a última geração concluída ou transmitida)
	ULTIMA_DO_PERIODO: `IF(G.SITUACAO IN ('C', 'T') AND NOT EXISTS (SELECT 1 FROM sped_geracao X WHERE X.FILIAL = G.FILIAL AND X.ANO = G.ANO
		AND X.MES = G.MES AND X.SITUACAO IN ('C', 'T') AND X.ID > G.ID), 'S', 'N')`,
};

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		filial: { rotulo: 'Empresa', grupo: 'Arquivo', tipo: 'lista', sql: 'G.FILIAL' },
		ano: { rotulo: 'Ano', grupo: 'Período', tipo: 'numero', sql: 'G.ANO' },
		mes: { rotulo: 'Mês', grupo: 'Período', tipo: 'lista', sql: 'G.MES' },
		data_inicial: { rotulo: 'Início do período', grupo: 'Período', tipo: 'data', sql: 'G.DT_INI' },
		finalidade: { rotulo: 'Finalidade', grupo: 'Arquivo', tipo: 'lista', valorTexto: true, sql: 'G.FINALIDADE' },
		situacao: { rotulo: 'Situação', grupo: 'Arquivo', tipo: 'lista', valorTexto: true, sql: 'G.SITUACAO' },
		perfil: { rotulo: 'Perfil', grupo: 'Arquivo', tipo: 'lista', valorTexto: true, sql: 'G.PERFIL' },
		versao_leiaute: { rotulo: 'Versão do leiaute', grupo: 'Arquivo', tipo: 'texto', sql: 'G.COD_VER' },
		nome_arquivo: { rotulo: 'Nome do arquivo', grupo: 'Arquivo', tipo: 'texto', sql: 'G.NOME_ARQUIVO' },
		linhas: { rotulo: 'Linhas do arquivo', grupo: 'Arquivo', tipo: 'numero', sql: 'G.QTD_LINHAS' },
		tamanho: { rotulo: 'Tamanho do arquivo (bytes)', grupo: 'Arquivo', tipo: 'numero', sql: 'G.TAMANHO_ARQUIVO' },
		tem_substituto: { rotulo: 'Tem arquivo substituto', grupo: 'Arquivo', tipo: 'sn', sql: SQL.TEM_SUBSTITUTO },
		ultima_do_periodo: { rotulo: 'Último arquivo do período', grupo: 'Arquivo', tipo: 'sn', sql: SQL.ULTIMA_DO_PERIODO },
		usuario: { rotulo: 'Gerado por', grupo: 'Geração', tipo: 'texto', sql: SQL.USUARIO() },
		data_inicio: { rotulo: 'Data da geração', grupo: 'Geração', tipo: 'data', sql: 'G.DATA_INICIO' },
		data_transmissao: { rotulo: 'Data da transmissão', grupo: 'Transmissão', tipo: 'data', sql: 'G.DATA_TRANSMISSAO' },
		recibo: { rotulo: 'Recibo da transmissão', grupo: 'Transmissão', tipo: 'texto', sql: 'G.RECIBO' },
		codigo: { rotulo: 'Código da geração', grupo: 'Geração', tipo: 'numero', sql: 'G.ID' },
	};
}

/*
 * Colunas da grid. Tipos próprios (desenhados no front): periodo (mês/ano em destaque com a empresa), finalidade e
 * situacao (selos), data_hora e tamanho (bytes em KB/MB).
 */
function colunas() {
	return {
		periodo: { rotulo: 'Período', grupo: 'Período', tipo: 'periodo', fixa: true, padrao: true, dado: 'periodo', ordem: 'periodo' },
		empresa: { rotulo: 'Empresa', grupo: 'Arquivo', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		finalidade: { rotulo: 'Finalidade', grupo: 'Arquivo', tipo: 'finalidade', padrao: true, dado: 'finalidade_nome', ordem: 'finalidade' },
		situacao: { rotulo: 'Situação', grupo: 'Arquivo', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		data_inicio: { rotulo: 'Gerado em', grupo: 'Geração', tipo: 'data_hora', padrao: true, dado: 'data_inicio', ordem: 'data_inicio' },
		usuario: { rotulo: 'Gerado por', grupo: 'Geração', tipo: 'texto', padrao: true, dado: 'usuario_nome', ordem: 'usuario' },
		data_transmissao: { rotulo: 'Transmitido em', grupo: 'Transmissão', tipo: 'data_hora', padrao: true, dado: 'data_transmissao', ordem: 'data_transmissao' },
		recibo: { rotulo: 'Recibo', grupo: 'Transmissão', tipo: 'texto', dado: 'recibo', ordem: 'recibo' },
		versao_leiaute: { rotulo: 'Leiaute', grupo: 'Arquivo', tipo: 'texto', dado: 'versao_leiaute', ordem: 'versao_leiaute' },
		perfil: { rotulo: 'Perfil', grupo: 'Arquivo', tipo: 'texto', dado: 'perfil', ordem: 'perfil' },
		linhas: { rotulo: 'Linhas', grupo: 'Arquivo', tipo: 'quantidade', dado: 'linhas', ordem: 'linhas' },
		tamanho: { rotulo: 'Tamanho', grupo: 'Arquivo', tipo: 'tamanho', dado: 'tamanho', ordem: 'tamanho' },
		nome_arquivo: { rotulo: 'Arquivo', grupo: 'Arquivo', tipo: 'texto', dado: 'nome_arquivo', ordem: 'nome_arquivo' },
		data_fim: { rotulo: 'Concluído em', grupo: 'Geração', tipo: 'data_hora', dado: 'data_fim', ordem: 'data_fim' },
		tem_substituto: { rotulo: 'Substituído', grupo: 'Arquivo', tipo: 'sn', sql: SQL.TEM_SUBSTITUTO },
		codigo: { rotulo: 'Cód.', grupo: 'Geração', tipo: 'codigo', dado: 'id', ordem: 'codigo' },
	};
}

const ATALHOS = [
	{ nome: 'Transmitidos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['T'] }] } },
	{ nome: 'Concluídos e ainda não transmitidos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['C'] }] } },
	{ nome: 'Com erro', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Arquivos substitutos', definicao: { op: 'E', itens: [{ campo: 'finalidade', operador: 'em', valor: ['1'] }] } },
	{ nome: 'Último arquivo de cada período', definicao: { op: 'E', itens: [{ campo: 'ultima_do_periodo', operador: 'sim' }] } },
];

async function permitido() {
	return () => true;
}

/** GET /contabil_sped_fiscal/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const lista = (obj) => Object.entries(obj).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = {
			filial: await competenciaFiltros.empresas(req),
			mes: MESES.map((texto, i) => ({ valor: i + 1, texto })),
			finalidade: lista(FINALIDADES),
			situacao: lista(SITUACOES),
			perfil: lista(PERFIS),
		};
		const itens = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do SPED Fiscal:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { SQL, SITUACOES, FINALIDADES, PERFIS, campos, colunas, permitido, catalogo, ATALHOS };
