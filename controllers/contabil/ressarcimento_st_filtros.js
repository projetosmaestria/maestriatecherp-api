const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const competenciaFiltros = require('./competencia_filtros');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > SPED > Ressarcimento de ST (uma linha por empresa e mês). A
 * listagem usa principal.ressarcimento_st_apuracao com o apelido "a", a empresa ("e"), quem apurou ("ua") e quem fechou
 * ("uf"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const PRI = () => bancoEmpresa.banco('principal');
const SITUACOES = { DESATUALIZADA: 'Apurar de novo', PENDENTE: 'Com pendências', PRONTA: 'Pronta para fechar', FECHADA: 'Fechada' };
const METODOS = { ULTIMAS_ENTRADAS: 'Últimas entradas', MEDIA_PONDERADA: 'Média ponderada' };
const MOTIVOS = { SAIDA_OUTRA_UF: 'Venda para outra UF', EXPORTACAO: 'Exportação', SAIDA_INTERNA_NOVA_ST: 'Saída interna com nova ST' };

const ITENS_COM = (cond) => `EXISTS (SELECT 1 FROM ${PRI()}.ressarcimento_st_item i WHERE i.ID_APURACAO = a.ID AND ${cond})`;
const SQL = {
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
	SITUACAO: "(CASE WHEN a.SITUACAO = 'FECHADA' THEN 'FECHADA' WHEN a.DESATUALIZADA = 'S' THEN 'DESATUALIZADA' WHEN a.PENDENTES > 0 THEN 'PENDENTE' ELSE 'PRONTA' END)",
	PERIODO: '(a.ANO * 100 + a.MES)',
	COMPRAS_PENDENTES: () => `(SELECT COUNT(DISTINCT c.ID_ENTRADA) FROM ${PRI()}.ressarcimento_st_item i JOIN ${PRI()}.ressarcimento_st_consumo c ON c.ID_ITEM = i.ID
		JOIN ${PRI()}.ressarcimento_st_entrada en ON en.ID = c.ID_ENTRADA WHERE i.ID_APURACAO = a.ID AND en.ORIGEM = 'PENDENTE')`,
};

/** Campos do filtro avançado. */
function campos() {
	return {
		ano: { rotulo: 'Ano', grupo: 'Período', tipo: 'numero', sql: 'a.ANO' },
		mes: { rotulo: 'Mês', grupo: 'Período', tipo: 'lista', sql: 'a.MES' },
		filial: { rotulo: 'Empresa', grupo: 'Período', tipo: 'lista', sql: 'a.FILIAL' },
		uf: { rotulo: 'UF da empresa', grupo: 'Período', tipo: 'texto', sql: 'a.UF' },
		metodo: { rotulo: 'Forma de cálculo', grupo: 'Período', tipo: 'lista', valorTexto: true, sql: 'a.METODO' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: SQL.SITUACAO },
		itens: { rotulo: 'Itens calculados', grupo: 'Situação', tipo: 'numero', sql: 'a.ITENS' },
		pendentes: { rotulo: 'Itens com pendência', grupo: 'Situação', tipo: 'numero', sql: 'a.PENDENTES' },
		compras_pendentes: { rotulo: 'Compras sem o valor do ST', grupo: 'Situação', tipo: 'numero', sql: SQL.COMPRAS_PENDENTES() },
		protocolo: { rotulo: 'Protocolo', grupo: 'Situação', tipo: 'texto', sql: "COALESCE(a.PROTOCOLO, '')" },
		com_exportacao: { rotulo: 'Tem exportação', grupo: 'Situação', tipo: 'sn', sql: `IF(${ITENS_COM("i.MOTIVO = 'EXPORTACAO'")}, 'S', 'N')` },
		valor_icms: { rotulo: 'ICMS próprio', grupo: 'Valores', tipo: 'numero', sql: 'a.VALOR_ICMS' },
		valor_st: { rotulo: 'ICMS ST', grupo: 'Valores', tipo: 'numero', sql: 'a.VALOR_ST' },
		valor_fcp_st: { rotulo: 'FCP ST (fora do total)', grupo: 'Valores', tipo: 'numero', sql: 'a.VALOR_FCP_ST' },
		valor_total: { rotulo: 'Total a recuperar', grupo: 'Valores', tipo: 'numero', sql: 'a.VALOR_TOTAL' },
		data_apuracao: { rotulo: 'Data da apuração', grupo: 'Datas', tipo: 'data', sql: 'DATE(a.DATA_APURACAO)' },
		data_fechamento: { rotulo: 'Data do fechamento', grupo: 'Datas', tipo: 'data', sql: 'DATE(a.DATA_FECHAMENTO)' },
		apurado_por: { rotulo: 'Quem apurou', grupo: 'Datas', tipo: 'texto', sql: "TRIM(COALESCE(ua.NOME, ''))" },
		fechado_por: { rotulo: 'Quem fechou', grupo: 'Datas', tipo: 'texto', sql: "TRIM(COALESCE(uf.NOME, ''))" },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): periodo, situacao e contagem. */
function colunas() {
	return {
		periodo: { rotulo: 'Mês', grupo: 'Período', tipo: 'periodo', fixa: true, padrao: true, dado: 'periodo', ordem: 'periodo' },
		empresa: { rotulo: 'Empresa', grupo: 'Período', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		itens: { rotulo: 'Itens', grupo: 'Situação', tipo: 'contagem', padrao: true, dado: 'itens', ordem: 'itens' },
		pendentes: { rotulo: 'Pendências', grupo: 'Situação', tipo: 'contagem', padrao: true, dado: 'pendentes', ordem: 'pendentes' },
		valor_icms: { rotulo: 'ICMS próprio', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_icms', ordem: 'valor_icms' },
		valor_st: { rotulo: 'ICMS ST', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_st', ordem: 'valor_st' },
		valor_total: { rotulo: 'Total a recuperar', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		valor_fcp_st: { rotulo: 'FCP ST (fora do total)', grupo: 'Valores', tipo: 'moeda', dado: 'valor_fcp_st', ordem: 'valor_fcp_st' },
		compras_pendentes: { rotulo: 'Compras sem o valor', grupo: 'Situação', tipo: 'contagem', sql: SQL.COMPRAS_PENDENTES() },
		uf: { rotulo: 'UF', grupo: 'Período', tipo: 'texto', dado: 'uf', ordem: 'uf' },
		metodo: { rotulo: 'Forma de cálculo', grupo: 'Período', tipo: 'texto', dado: 'metodo_nome', ordem: 'metodo' },
		protocolo: { rotulo: 'Protocolo', grupo: 'Situação', tipo: 'texto', dado: 'protocolo', ordem: 'protocolo' },
		data_apuracao: { rotulo: 'Apurada em', grupo: 'Datas', tipo: 'data', dado: 'data_apuracao', ordem: 'data_apuracao' },
		apurado_por: { rotulo: 'Apurada por', grupo: 'Datas', tipo: 'texto', dado: 'apurado_por', ordem: 'apurado_por' },
		data_fechamento: { rotulo: 'Fechada em', grupo: 'Datas', tipo: 'data', dado: 'data_fechamento', ordem: 'data_fechamento' },
		fechado_por: { rotulo: 'Fechada por', grupo: 'Datas', tipo: 'texto', dado: 'fechado_por', ordem: 'fechado_por' },
	};
}

const porSituacao = (nome, valor) => ({ nome, definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor }] } });
const ATALHOS = [porSituacao('Precisam apurar de novo', ['DESATUALIZADA']), porSituacao('Com pendências', ['PENDENTE']), porSituacao('Prontas para fechar', ['PRONTA']), porSituacao('Fechadas', ['FECHADA'])];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const lista = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /contabil_ressarcimento_st/filtros: campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req) {
	const meses = Array.from({ length: 12 }, (_, i) => ({ valor: String(i + 1), texto: String(i + 1).padStart(2, '0') }));
	const opcoes = { filial: await competenciaFiltros.empresas(req), mes: meses, situacao: lista(SITUACOES), metodo: lista(METODOS) };
	return { campos: catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)), atalhos: ATALHOS };
}

module.exports = { SQL, SITUACOES, METODOS, MOTIVOS, campos, colunas, permitido, catalogo, ATALHOS };
