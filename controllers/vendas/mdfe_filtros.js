const { catalogoPublico } = require('../../utils/filtro_avancado');
const t = require('../../services/vendas/mdfe_tabelas');

/*
 * Filtro avançado e colunas da grid da consulta de MDF-e (controllers/vendas/mdfe.js).
 * A listagem consulta principal.cad_mdfe com o apelido "m" (séries "s", empresas "e", transações "tr").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const EMPRESA = "CONCAT(LPAD(m.filial, 3, '0'), ' - ', COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL), ''))";
// Município pelo código IBGE (publico.municipios); o service troca o banco no SQL
const municipio = (coluna) => `(SELECT TRIM(mu.NOME) FROM {PUBLICO}.municipios mu WHERE mu.CODIGO_IBGE = ${coluna} LIMIT 1)`;
const CARREGAMENTO = `CONCAT(m.uf_carregamento, ' - ', IFNULL(${municipio('m.municipio_carregamento')}, m.municipio_carregamento))`;
const DESCARREGAMENTO = `CONCAT(m.uf_descarregamento, ' - ', IFNULL(${municipio('m.municipio_descarregamento')}, m.municipio_descarregamento))`;
const CONDUTORES = "(SELECT GROUP_CONCAT(TRIM(c.nome) ORDER BY c.codigo SEPARATOR ', ') FROM cad_mdfe_condutor c WHERE c.codigo_mdfe = m.codigo)";
const NOTAS = '(SELECT COUNT(*) FROM cad_mdfe_xml x WHERE x.codigo_mdfe = m.codigo)';

/** Campos do filtro avançado. */
function campos() {
	return {
		numero: { rotulo: 'Número', grupo: 'Documento', tipo: 'numero', sql: 'm.numero_mdfe' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Documento', tipo: 'texto', sql: "IFNULL(m.chave_mdfe, '')" },
		situacao: { rotulo: 'Situação', grupo: 'Documento', tipo: 'lista', valorTexto: true, sql: 'm.situacao_mdfe' },
		cancelada: { rotulo: 'Cancelado', grupo: 'Documento', tipo: 'sn', sql: 'm.CANCELADA' },
		data_emissao: { rotulo: 'Data de emissão', grupo: 'Datas', tipo: 'data', sql: 'm.data_emissao' },
		data_transmissao: { rotulo: 'Data de transmissão', grupo: 'Datas', tipo: 'data', sql: 'm.data_transmissao' },
		data_encerramento: { rotulo: 'Data de encerramento', grupo: 'Datas', tipo: 'data', sql: 'm.DATA_ENCERRAMENTO' },
		uf_carregamento: { rotulo: 'UF de carregamento', grupo: 'Percurso', tipo: 'texto', sql: 'm.uf_carregamento' },
		uf_descarregamento: { rotulo: 'UF de descarregamento', grupo: 'Percurso', tipo: 'texto', sql: 'm.uf_descarregamento' },
		placa: { rotulo: 'Placa do veículo', grupo: 'Veículo', tipo: 'texto', sql: 'm.veiculo_placa' },
		reboque_placa: { rotulo: 'Placa do reboque', grupo: 'Veículo', tipo: 'texto', sql: 'm.reboque_placa' },
		condutor: { rotulo: 'Condutor', grupo: 'Veículo', tipo: 'texto', sql: `IFNULL(${CONDUTORES}, '')` },
		tipo_transportador: { rotulo: 'Transportador', grupo: 'Transporte', tipo: 'lista', valorTexto: true, sql: 'm.tipo_transportador' },
		tipo_transporte: { rotulo: 'Tipo de transporte', grupo: 'Transporte', tipo: 'lista', valorTexto: true, sql: 'm.tipo_transporte' },
		peso_bruto: { rotulo: 'Peso bruto', grupo: 'Carga', tipo: 'numero', sql: 'm.total_peso_bruto' },
		valor_carga: { rotulo: 'Valor da carga', grupo: 'Carga', tipo: 'numero', sql: 'm.total_valor_total_carga' },
		notas: { rotulo: 'Notas referenciadas', grupo: 'Carga', tipo: 'numero', sql: NOTAS },
		ambiente: { rotulo: 'Ambiente', grupo: 'Documento', tipo: 'lista', sql: 'm.ambiente_mdfe' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, mdfe (série e número), situacao e chave.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Documento', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		numero: { rotulo: 'MDF-e', grupo: 'Documento', tipo: 'mdfe', fixa: true, padrao: true, dado: 'numero', ordem: 'numero' },
		empresa: { rotulo: 'Empresa', grupo: 'Documento', tipo: 'texto', padrao: true, dado: 'empresa', ordem: 'empresa' },
		data_emissao: { rotulo: 'Emissão', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_emissao', ordem: 'data_emissao' },
		situacao: { rotulo: 'Situação', grupo: 'Documento', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		carregamento: { rotulo: 'Carregamento', grupo: 'Percurso', tipo: 'texto', padrao: true, sql: CARREGAMENTO },
		descarregamento: { rotulo: 'Descarregamento', grupo: 'Percurso', tipo: 'texto', padrao: true, sql: DESCARREGAMENTO },
		placa: { rotulo: 'Placa', grupo: 'Veículo', tipo: 'texto', padrao: true, dado: 'placa', ordem: 'placa' },
		peso_bruto: { rotulo: 'Peso bruto', grupo: 'Carga', tipo: 'numero', padrao: true, dado: 'peso_bruto', ordem: 'peso_bruto' },

		data_transmissao: { rotulo: 'Transmissão', grupo: 'Datas', tipo: 'data', sql: "IF(m.data_transmissao > '1900-01-01', m.data_transmissao, NULL)" },
		data_encerramento: { rotulo: 'Encerramento', grupo: 'Datas', tipo: 'data', sql: "IF(m.DATA_ENCERRAMENTO > '1900-01-01', m.DATA_ENCERRAMENTO, NULL)" },
		chave: { rotulo: 'Chave de acesso', grupo: 'Documento', tipo: 'chave', sql: "IFNULL(m.chave_mdfe, '')" },
		protocolo: { rotulo: 'Protocolo', grupo: 'Documento', tipo: 'texto', sql: "IF(m.protocolo_mdfe > 0, CAST(m.protocolo_mdfe AS CHAR), '')" },
		ambiente: { rotulo: 'Ambiente', grupo: 'Documento', tipo: 'texto', sql: t.casos('m.ambiente_mdfe', t.AMBIENTES) },
		transacao: { rotulo: 'Transação', grupo: 'Documento', tipo: 'texto', sql: "CONCAT(m.transacao, ' - ', IFNULL(TRIM(tr.NOME), ''))" },
		condutores: { rotulo: 'Condutores', grupo: 'Veículo', tipo: 'texto', sql: CONDUTORES, ordem: false },
		reboque_placa: { rotulo: 'Placa do reboque', grupo: 'Veículo', tipo: 'texto', sql: "NULLIF(TRIM(m.reboque_placa), '')" },
		tipo_transportador: { rotulo: 'Transportador', grupo: 'Transporte', tipo: 'texto', sql: t.casos('m.tipo_transportador', t.TRANSPORTADORES) },
		unidade_carga: { rotulo: 'Unidade de carga', grupo: 'Transporte', tipo: 'texto', sql: t.casos('m.unidade_carga', t.UNIDADES_CARGA) },
		tipo_transporte: { rotulo: 'Tipo de transporte', grupo: 'Transporte', tipo: 'texto', sql: t.casos('m.tipo_transporte', t.TRANSPORTES) },
		carroceria: { rotulo: 'Carroceria', grupo: 'Transporte', tipo: 'texto', sql: t.casos('m.info_rodo_tipo_carroceria', t.CARROCERIAS) },
		rodado: { rotulo: 'Rodado', grupo: 'Transporte', tipo: 'texto', sql: t.casos('m.info_rodo_tipo_rodado', t.RODADOS) },
		valor_carga: { rotulo: 'Valor da carga', grupo: 'Carga', tipo: 'moeda', sql: 'm.total_valor_total_carga' },
		notas: { rotulo: 'Notas', grupo: 'Carga', tipo: 'numero', sql: NOTAS },
		produto: { rotulo: 'Produto predominante', grupo: 'Carga', tipo: 'texto', sql: "NULLIF(TRIM(m.NOME_PRODUTO_PREDOMINANTE), '')" },
		motivo: { rotulo: 'Último retorno da SEFAZ', grupo: 'Documento', tipo: 'texto', sql: "NULLIF(TRIM(m.ult_motivo_mdfe), '')", ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Rejeitados', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['R'] }] } },
	{ nome: 'Autorizados (não encerrados)', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Emitidos nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_emissao', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /mdfe/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			situacao: t.opcoes(t.SITUACOES),
			tipo_transportador: t.opcoes(t.TRANSPORTADORES),
			tipo_transporte: t.opcoes(t.TRANSPORTES),
			ambiente: t.opcoes(t.AMBIENTES),
		};
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de MDF-e:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, EMPRESA, municipio };
