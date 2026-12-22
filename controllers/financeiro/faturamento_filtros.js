const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const modulos = require('../../utils/modulos_cliente');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid do Gerenciador de faturamentos (controllers/financeiro/faturamentos.js).
 * A listagem usa o Sequelize sobre cad_nf (apelido "cad_nf"); as subconsultas usam cad_nf.<coluna>.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const SITUACOES_NFE = { N: 'Não transmitida', T: 'Aguardando Receita', R: 'Rejeitada', P: 'Pendente', A: 'Autorizada', D: 'Denegada', C: 'Cancelada' };
const FRETES = { C: 'Por conta do emitente (CIF)', F: 'Por conta do destinatário (FOB)', T: 'Por conta de terceiros', R: 'Próprio do remetente', D: 'Próprio do destinatário', S: 'Sem frete' };
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const casos = (coluna, mapa) => `CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE NULL END`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) FROM ${P()}_publico.cad_vend v WHERE v.CODIGO = ${coluna} AND ${coluna} > 0)`;
const DA_TRANSACAO = (coluna) => `(SELECT t.${coluna} FROM ${P()}_principal.transacoes t WHERE t.CODIGO = cad_nf.TRANSACAO AND t.FILIAL = cad_nf.FILIAL LIMIT 1)`;
// Títulos gerados pela nota (contas a receber e a pagar ligados pelo CHAVE_MVTO)
const EM_ABERTO = "(x.DATA_PGTO IS NULL OR x.DATA_PGTO <= '1900-01-01') AND IFNULL(x.AGRUP_DESTINO, 0) = 0";
const A_RECEBER = () => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_receb x WHERE x.CHAVE_MVTO = cad_nf.CODIGO AND ${EM_ABERTO})`;
// Rastreamento da nota (codigo_rastreamento, um por nota): datas "zero" do desktop valem como vazias
const RASTREIO = (coluna) => `(SELECT IF(r.${coluna} > '1900-01-01', r.${coluna}, NULL) FROM ${P()}_principal.codigo_rastreamento r WHERE r.COD_NF = cad_nf.CODIGO ORDER BY r.CODIGO DESC LIMIT 1)`;
const A_PAGAR = () => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_pagar x WHERE x.CHAVE_MVTO = cad_nf.CODIGO AND ${EM_ABERTO})`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Nota
		numero_nf: { rotulo: 'Número da nota', grupo: 'Nota', tipo: 'numero', sql: 'cad_nf.NUMERO_NF' },
		codigo: { rotulo: 'Código interno', grupo: 'Nota', tipo: 'numero', sql: 'cad_nf.CODIGO' },
		filial: { rotulo: 'Empresa', grupo: 'Nota', tipo: 'lista', sql: 'cad_nf.FILIAL' },
		serie: { rotulo: 'Série', grupo: 'Nota', tipo: 'lista', sql: 'cad_nf.SERIE' },
		transacao: { rotulo: 'Transação', grupo: 'Nota', tipo: 'lista', sql: 'cad_nf.TRANSACAO' },
		get ent_sai() { return { rotulo: 'Entrada ou saída', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: DA_TRANSACAO('ENT_SAI') }; },
		situacao_nfe: { rotulo: 'Situação da NF-e', grupo: 'Nota', tipo: 'lista', valorTexto: true, sql: 'cad_nf.SITUACAO_NFE' },
		pedido: { rotulo: 'Pedido de origem', grupo: 'Nota', tipo: 'numero', sql: 'cad_nf.PEDIDO' },
		ordem_shopping: { rotulo: 'Ordem de faturamento do Shopping', grupo: 'Nota', tipo: 'numero', sql: `(SELECT MAX(so.ID_ORDEM) FROM ${P()}_principal.shp_fatur_ordem so WHERE so.ID_FATUR = cad_nf.CODIGO)` },
		observacoes: { rotulo: 'Observações', grupo: 'Nota', tipo: 'texto', sql: 'CAST(cad_nf.OBSERVACOES AS CHAR)' },

		// Cliente ou fornecedor
		cli_for: { rotulo: 'Cliente ou fornecedor', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'cad_nf.CLI_FOR' },
		cliente: {
			rotulo: 'Cliente', grupo: 'Destinatário', tipo: 'lista', sql: 'cad_nf.CODIGO_CLI_FOR',
			busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' },
			emLista: (valores) => `(cad_nf.CLI_FOR = 'C' AND cad_nf.CODIGO_CLI_FOR IN (${valores}))`,
		},
		fornecedor: {
			rotulo: 'Fornecedor', grupo: 'Destinatário', tipo: 'lista', sql: 'cad_nf.CODIGO_CLI_FOR',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
			emLista: (valores) => `(cad_nf.CLI_FOR = 'F' AND cad_nf.CODIGO_CLI_FOR IN (${valores}))`,
		},
		cidade: { rotulo: 'Cidade do destinatário', grupo: 'Destinatário', tipo: 'texto', sql: 'cad_nf.CIDADE_CLI_FOR' },
		estado: { rotulo: 'UF do destinatário', grupo: 'Destinatário', tipo: 'lista', valorTexto: true, sql: 'cad_nf.ESTADO_CLI_FOR' },

		// Equipe e transporte
		vendedor: { rotulo: 'Vendedor', grupo: 'Equipe e transporte', tipo: 'lista', sql: 'cad_nf.VEND1', semValor: '(cad_nf.VEND1 = 0)' },
		usuario_faturamento: { rotulo: 'Faturado por', grupo: 'Equipe e transporte', tipo: 'lista', sql: 'cad_nf.USUARIO_FATURAMENTO_ID', semValor: '(COALESCE(cad_nf.USUARIO_FATURAMENTO_ID, 0) = 0)' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Equipe e transporte', tipo: 'lista', sql: 'cad_nf.TRANSPORTADORA', semValor: '(cad_nf.TRANSPORTADORA = 0)', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar transportadora' } },
		frete: { rotulo: 'Modalidade do frete', grupo: 'Equipe e transporte', tipo: 'lista', valorTexto: true, sql: 'cad_nf.FRETE' },

		// Valores
		total_nf: { rotulo: 'Total da nota', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'cad_nf.TOTAL_NF' },
		total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'cad_nf.TOTAL_PRODUTOS' },
		total_servicos: { rotulo: 'Total dos serviços', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'cad_nf.TOTAL_SERVICOS' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: '(cad_nf.DESC_PROD + cad_nf.DESC_SERV)' },
		valor_frete: { rotulo: 'Valor do frete', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'cad_nf.VALOR_FRETE' },
		valor_icms: { rotulo: 'ICMS', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'cad_nf.VALOR_ICMS' },
		a_receber: { rotulo: 'A receber em aberto (títulos da nota)', grupo: 'Valores', tipo: 'numero', unidade: 'R$', get sql() { return A_RECEBER(); } },
		a_pagar: { rotulo: 'A pagar em aberto (títulos da nota)', grupo: 'Valores', tipo: 'numero', unidade: 'R$', get sql() { return A_PAGAR(); } },

		// Datas
		dt_saida_entrada: { rotulo: 'Data de saída/entrada', grupo: 'Datas', tipo: 'data', sql: 'DATE(cad_nf.DATA_SAIDA_ENTRADA)' },
		data_emissao: { rotulo: 'Data de emissão', grupo: 'Datas', tipo: 'data', sql: 'cad_nf.DATA_EMISSAO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'cad_nf.DATA_CADASTRO' },

		// Rastreamento e acompanhamento (Mais ações > Código de rastreamento / Avaliação)
		get cod_rastreio() { return { rotulo: 'Código de rastreamento', grupo: 'Rastreamento', tipo: 'texto', sql: `(SELECT TRIM(r.COD_RASTREIO) FROM ${P()}_principal.codigo_rastreamento r WHERE r.COD_NF = cad_nf.CODIGO ORDER BY r.CODIGO DESC LIMIT 1)` }; },
		get data_coleta() { return { rotulo: 'Data da coleta', grupo: 'Rastreamento', tipo: 'data', sql: `DATE(${RASTREIO('DATA_COLETA')})` }; },
		get data_previsao_entrega() { return { rotulo: 'Previsão de entrega', grupo: 'Rastreamento', tipo: 'data', sql: `DATE(${RASTREIO('DATA_PREVISAO_ENTREGA')})` }; },
		get data_entrega() { return { rotulo: 'Data da entrega', grupo: 'Rastreamento', tipo: 'data', sql: `DATE(${RASTREIO('DATA_ENTREGA')})` }; },
		avaliacao: { rotulo: 'Avaliação da nota (%)', grupo: 'Rastreamento', tipo: 'numero', unidade: '%', sql: 'cad_nf.AVALIACAO' },
		get referenciada() { return { rotulo: 'Referenciada por outra nota', grupo: 'Nota', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${P()}_principal.fatur_refer fr WHERE fr.REFERENCIADO = cad_nf.CODIGO), 'S', 'N')`, ajuda: 'Notas citadas como referência em outra nota (devolução, complemento, remessa).' }; },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front): nota,
 * tipo_nota, pessoa, total e situacao_nfe.
 */
function colunas() {
	return {
		nota: { rotulo: 'Nota', tipo: 'nota', fixa: true, padrao: true, dado: 'numero_nf', ordem: 'numero_nf' },
		dt_saida_entrada: { rotulo: 'Data', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'dt_saida_entrada', ordem: 'dt_saida_entrada' },
		tipo: { rotulo: 'Tipo', grupo: 'Nota', tipo: 'tipo_nota', padrao: true, dado: 'transacao_info', ordem: false },
		pessoa: { rotulo: 'Cliente / fornecedor', grupo: 'Destinatário', tipo: 'pessoa', padrao: true, dado: 'cli_for_nome', ordem: 'cli_for_nome' },
		total_nf: { rotulo: 'Total', grupo: 'Valores', tipo: 'total', padrao: true, dado: 'total_nf', ordem: 'total_nf' },
		situacao_nfe: { rotulo: 'NF-e', grupo: 'Nota', tipo: 'situacao_nfe', padrao: true, dado: 'situacao_nfe', ordem: 'situacao_nfe' },

		pedido: { rotulo: 'Pedido', grupo: 'Nota', tipo: 'texto', sql: 'NULLIF(cad_nf.PEDIDO, 0)' },
		cidade: { rotulo: 'Cidade/UF', grupo: 'Destinatário', tipo: 'texto', sql: "NULLIF(CONCAT_WS('/', NULLIF(TRIM(cad_nf.CIDADE_CLI_FOR), ''), NULLIF(TRIM(cad_nf.ESTADO_CLI_FOR), '')), '')" },
		get vendedor() { return { rotulo: 'Vendedor', grupo: 'Equipe e transporte', tipo: 'texto', sql: nomeColaborador('cad_nf.VEND1') }; },
		get usuario_faturamento() { return { rotulo: 'Faturado por', grupo: 'Equipe e transporte', tipo: 'texto', sql: nomeColaborador('cad_nf.USUARIO_FATURAMENTO_ID') }; },
		get transportadora() { return { rotulo: 'Transportadora', grupo: 'Equipe e transporte', tipo: 'texto', sql: `(SELECT COALESCE(NULLIF(TRIM(t.NOME_FANTASIA), ''), TRIM(t.RAZAO_SOCIAL)) FROM ${P()}_publico.cad_forn t WHERE t.CODIGO = cad_nf.TRANSPORTADORA AND cad_nf.TRANSPORTADORA > 0)` }; },
		frete: { rotulo: 'Modalidade do frete', grupo: 'Equipe e transporte', tipo: 'texto', sql: casos('cad_nf.FRETE', FRETES) },
		total_produtos: { rotulo: 'Total dos produtos', grupo: 'Valores', tipo: 'moeda', dado: 'total_produtos', ordem: 'total_produtos' },
		total_servicos: { rotulo: 'Total dos serviços', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(cad_nf.TOTAL_SERVICOS, 0)' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(cad_nf.DESC_PROD + cad_nf.DESC_SERV, 0)' },
		valor_frete: { rotulo: 'Frete', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(cad_nf.VALOR_FRETE, 0)' },
		valor_icms: { rotulo: 'ICMS', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(cad_nf.VALOR_ICMS, 0)' },
		get a_receber() { return { rotulo: 'A receber em aberto', grupo: 'Valores', tipo: 'moeda', sql: `NULLIF(${A_RECEBER()}, 0)` }; },
		get a_pagar() { return { rotulo: 'A pagar em aberto', grupo: 'Valores', tipo: 'moeda', sql: `NULLIF(${A_PAGAR()}, 0)` }; },
		data_emissao: { rotulo: 'Emissão', grupo: 'Datas', tipo: 'data', sql: dataSql('cad_nf.DATA_EMISSAO') },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('cad_nf.DATA_CADASTRO') },
		observacoes: { rotulo: 'Observações', grupo: 'Nota', tipo: 'texto', sql: "NULLIF(TRIM(CAST(LEFT(cad_nf.OBSERVACOES, 200) AS CHAR)), '')", ordem: false },
		get cod_rastreio() { return { rotulo: 'Código de rastreamento', grupo: 'Rastreamento', tipo: 'texto', sql: `(SELECT NULLIF(TRIM(r.COD_RASTREIO), '') FROM ${P()}_principal.codigo_rastreamento r WHERE r.COD_NF = cad_nf.CODIGO ORDER BY r.CODIGO DESC LIMIT 1)` }; },
		get data_coleta() { return { rotulo: 'Coleta', grupo: 'Rastreamento', tipo: 'data', sql: `DATE_FORMAT(${RASTREIO('DATA_COLETA')}, '%Y-%m-%d')` }; },
		get data_previsao_entrega() { return { rotulo: 'Previsão de entrega', grupo: 'Rastreamento', tipo: 'data', sql: `DATE_FORMAT(${RASTREIO('DATA_PREVISAO_ENTREGA')}, '%Y-%m-%d')` }; },
		get data_entrega() { return { rotulo: 'Entrega', grupo: 'Rastreamento', tipo: 'data', sql: `DATE_FORMAT(${RASTREIO('DATA_ENTREGA')}, '%Y-%m-%d')` }; },
		avaliacao: { rotulo: 'Avaliação (%)', grupo: 'Rastreamento', tipo: 'numero', sql: 'cad_nf.AVALIACAO' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'NF-e não transmitida', definicao: { op: 'E', itens: [{ campo: 'situacao_nfe', operador: 'em', valor: ['N'] }] } },
	{ nome: 'NF-e rejeitada ou pendente', definicao: { op: 'E', itens: [{ campo: 'situacao_nfe', operador: 'em', valor: ['R', 'P'] }] } },
	{ nome: 'Com títulos a receber em aberto', definicao: { op: 'E', itens: [{ campo: 'a_receber', operador: 'maior', valor: 0 }] } },
	{ nome: 'Acima de R$ 10.000', definicao: { op: 'E', itens: [{ campo: 'total_nf', operador: 'maior_igual', valor: 10000 }] } },
	{ nome: 'Saídas dos últimos 7 dias', definicao: { op: 'E', itens: [{ campo: 'ent_sai', operador: 'em', valor: ['S'] }, { campo: 'dt_saida_entrada', operador: 'ultimos_dias', valor: 7 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /faturamentos/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const pub = `${P()}_publico`;
		const prin = `${P()}_principal`;
		const [empresas, series, transacoes, colaboradores] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${prin}.empresas WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${prin}.series WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT DISTINCT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) texto FROM ${prin}.transacoes WHERE TRIM(NOME) <> '' ORDER BY CODIGO`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
				FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
		]);
		const opcoes = {
			filial: empresas, serie: series, transacao: transacoes, vendedor: colaboradores, usuario_faturamento: colaboradores,
			ent_sai: [{ valor: 'S', texto: 'Saída' }, { valor: 'E', texto: 'Entrada' }], situacao_nfe: doMapa(SITUACOES_NFE),
			cli_for: [{ valor: 'C', texto: 'Cliente' }, { valor: 'F', texto: 'Fornecedor' }], frete: doMapa(FRETES),
			estado: UFS.map((uf) => ({ valor: uf, texto: uf })),
		};
		const shopping = await modulos.ativo('shopping').catch(() => false);
		const lista = catalogoPublico(campos(), await permitido(req))
			.filter((c) => c.campo !== 'ordem_shopping' || shopping)
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de faturamentos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
