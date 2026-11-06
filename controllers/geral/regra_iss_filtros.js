const { catalogoPublico } = require('../../utils/filtro_avancado');
const t = require('../../services/geral/regra_iss_tabelas');

/*
 * Filtro avançado e colunas da grid da listagem de Tributações > Regras de ISS (controllers/geral/regra_iss.js).
 * A listagem consulta publico.regras_issqn com o apelido "r". A coluna de cidades só existe em bancos
 * atualizados: o service troca as expressões que a usam quando o banco não tem.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const uf = (coluna) => `IF(${coluna} = '*', '(Indiferente)', ${coluna})`;
const ITENS = "(SELECT COUNT(*) FROM itens_regra_issqn i WHERE i.REGRA = r.CODIGO)";
const CIDADES = "(SELECT COUNT(*) FROM cidades_regra_issqn c WHERE c.REGRA_ISSQN_ID = r.CODIGO)";
const ITEM_LISTA = "(SELECT CONCAT(TRIM(l.CODIGO_SERVICO), ' - ', TRIM(l.DESCRICAO)) FROM lista_servicos l WHERE l.CODIGO = r.ITEM_LISTA_SERVICO AND r.ITEM_LISTA_SERVICO > 0)";

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'r.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'r.CODIGO' },
		tipo_trans: { rotulo: 'Tipo de transação', grupo: 'Condições', tipo: 'lista', valorTexto: true, sql: 'r.TIPO_TRANS' },
		uf_emit: { rotulo: 'UF do emitente', grupo: 'Emitente', tipo: 'texto', sql: 'r.UF_EMIT' },
		regime_emit: { rotulo: 'Regime do emitente', grupo: 'Emitente', tipo: 'lista', valorTexto: true, sql: 'r.REGIME_EMIT' },
		ativ_emit: { rotulo: 'Atividade do emitente', grupo: 'Emitente', tipo: 'lista', valorTexto: true, sql: 'r.ATIV_EMIT' },
		uf_dest: { rotulo: 'UF do destinatário', grupo: 'Destinatário', tipo: 'texto', sql: 'r.UF_DEST' },
		consum_final: { rotulo: 'Consumidor final', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CONSUM_FINAL' },
		contrib: { rotulo: 'Contribuinte', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'r.CONTRIB' },
		ativ_dest: { rotulo: 'Atividade do destinatário', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'r.ATIV_DEST' },
		aplic_serv: { rotulo: 'Aplicação nos serviços', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: 'r.APLIC_SERV' },
		aplicacao_cidade: { rotulo: 'Aplicação nas cidades', grupo: 'Aplicação', tipo: 'lista', valorTexto: true, sql: "IFNULL(r.APLICACAO_CIDADE, 'GERAL')" },
		aliq_issqn: { rotulo: 'Alíquota do ISS (%)', grupo: 'Tributação', tipo: 'numero', sql: 'r.ALIQ_ISSQN' },
		reter_issqn: { rotulo: 'Reter ISS', grupo: 'Tributação', tipo: 'sn', sql: 'r.RETER_ISSQN' },
		item_lista_servico: { rotulo: 'Item da lista de serviços (código)', grupo: 'Tributação', tipo: 'numero', sql: 'r.ITEM_LISTA_SERVICO' },
		data_regra: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: 'r.DATA_REGRA' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, regra (descrição e prioridade) e contagem.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Regra', grupo: 'Identificação', tipo: 'regra', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		uf_emit: { rotulo: 'UF emit.', grupo: 'Emitente', tipo: 'texto', padrao: true, sql: uf('r.UF_EMIT') },
		uf_dest: { rotulo: 'UF dest.', grupo: 'Destinatário', tipo: 'texto', padrao: true, sql: uf('r.UF_DEST') },
		aplic_serv: { rotulo: 'Serviços', grupo: 'Aplicação', tipo: 'texto', padrao: true, sql: `IF(r.APLIC_SERV = 'E', CONCAT('Específica: ', ${t.casos('r.SUBAPLIC_SERV', t.TIPOS_ITEM)}), 'Geral')` },
		aplicacao_cidade: { rotulo: 'Cidades', grupo: 'Aplicação', tipo: 'texto', padrao: true, sql: `IF(r.APLICACAO_CIDADE = 'ESPECIFICA', CONCAT('Específica: ', CAST(${CIDADES} AS CHAR), ' cidade(s)'), 'Geral')` },
		aliq_issqn: { rotulo: 'Alíquota (%)', grupo: 'Tributação', tipo: 'numero', padrao: true, dado: 'aliq_issqn', ordem: 'aliq_issqn' },
		reter_issqn: { rotulo: 'Reter ISS', grupo: 'Tributação', tipo: 'sn', padrao: true, dado: 'reter_issqn', ordem: 'reter_issqn' },

		item_lista: { rotulo: 'Item da lista de serviços', grupo: 'Tributação', tipo: 'texto', sql: ITEM_LISTA, ordem: false },
		resp_retencao: { rotulo: 'Recolhimento', grupo: 'Tributação', tipo: 'texto', sql: t.casos('r.RESP_RETENCAO_ISS', t.RESPONSAVEIS) },
		tipo_trans: { rotulo: 'Transação', grupo: 'Condições', tipo: 'texto', sql: t.casos('r.TIPO_TRANS', t.TRANSACOES) },
		regime_emit: { rotulo: 'Regime emit.', grupo: 'Emitente', tipo: 'texto', sql: t.casos('r.REGIME_EMIT', t.REGIMES) },
		ativ_emit: { rotulo: 'Atividade emit.', grupo: 'Emitente', tipo: 'texto', sql: t.casos('r.ATIV_EMIT', t.ATIVIDADES) },
		consum_final: { rotulo: 'Consumidor final', grupo: 'Destinatário', tipo: 'texto', sql: t.casos('r.CONSUM_FINAL', t.SIM_NAO) },
		contrib: { rotulo: 'Contribuinte', grupo: 'Destinatário', tipo: 'texto', sql: t.casos('r.CONTRIB', t.SIM_NAO) },
		ativ_dest: { rotulo: 'Atividade dest.', grupo: 'Destinatário', tipo: 'texto', sql: t.casos('r.ATIV_DEST', t.ATIVIDADES) },
		itens: { rotulo: 'Itens específicos', grupo: 'Aplicação', tipo: 'contagem', sql: ITENS },
		data_regra: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: "IF(r.DATA_REGRA > '1900-01-01', DATE_FORMAT(r.DATA_REGRA, '%Y-%m-%d'), NULL)" },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com retenção do ISS', definicao: { op: 'E', itens: [{ campo: 'reter_issqn', operador: 'sim' }] } },
	{ nome: 'Específicas por cidade', definicao: { op: 'E', itens: [{ campo: 'aplicacao_cidade', operador: 'em', valor: ['ESPECIFICA'] }] } },
	{ nome: 'Específicas por serviço', definicao: { op: 'E', itens: [{ campo: 'aplic_serv', operador: 'em', valor: ['E'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /regra_iss/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			tipo_trans: t.opcoes(t.TRANSACOES), regime_emit: t.opcoes(t.REGIMES), ativ_emit: t.opcoes(t.ATIVIDADES), ativ_dest: t.opcoes(t.ATIVIDADES),
			consum_final: t.opcoes(t.SIM_NAO), contrib: t.opcoes(t.SIM_NAO), aplic_serv: t.opcoes({ G: 'Geral', E: 'Específica' }),
			aplicacao_cidade: t.opcoes({ GERAL: 'Geral', ESPECIFICA: 'Específica' }),
		};
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de regras de ISS:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, CIDADES };
