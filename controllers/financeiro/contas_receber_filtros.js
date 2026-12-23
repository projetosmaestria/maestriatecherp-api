const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const modulos = require('../../utils/modulos_cliente');
const { sqlEmProtesto } = require('../../services/financeiro/titulo_situacoes');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Contas a receber (controllers/financeiro/contas_receber.js).
 * A listagem usa o Sequelize sobre ct_receb (apelido "ct_receb"); as subconsultas usam ct_receb.<coluna>.
 * Empresas liberadas, visibilidade por vendedor/departamento e origem (102.14/102.39, 141.07/154.01) e 142.04
 * continuam sendo aplicadas pela listagem. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 * A competência é gravada como "MM/AAAA" (desktop); no filtro ela vira data (dia 1º do mês).
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });
// Plano, centro de custo e projeto: o título entra também quando a classificação está numa linha do rateio (ct_rateio),
// para a listagem achar os títulos que o relatório gerencial mostra no grupo (ajuste de 12/12/2026)
const noRateio = (colunaTitulo, colunaRateio) => (p) => `(${colunaTitulo} IN (${p}) OR EXISTS (SELECT 1 FROM ${FIN()}.ct_rateio rl
	WHERE rl.RECEBER_ID = ct_receb.CODIGO AND IFNULL(rl.AGRUP_DESTINO, 0) = 0 AND rl.${colunaRateio} IN (${p})))`;

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const dataValida = (expr) => `(${expr} > '1900-01-01')`;
// Título em aberto e a promessa do cliente (a de data maior, como o desktop: principal.promessa_cliente)
const EM_ABERTO = "IFNULL(ct_receb.VALOR_PAGO, 0) <= 0 AND (ct_receb.DATA_PGTO IS NULL OR ct_receb.DATA_PGTO <= '1900-01-01')";
const promessaCliente = () => `(SELECT DATE(MAX(pc.PROMESSA_PAGAMENTO)) FROM ${P()}_principal.promessa_cliente pc WHERE pc.CLIENTE_ID = ct_receb.CLIENTE AND pc.PROMESSA_PAGAMENTO > '1900-01-01')`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const COMPETENCIA = "STR_TO_DATE(CONCAT('01/', ct_receb.COMPETENCIA), '%d/%m/%Y')";
const doCliente = (coluna) => `(SELECT ${coluna} FROM ${P()}_publico.cad_clie c WHERE c.CODIGO = ct_receb.CLIENTE)`;
const nomeEm = (tabela, banco, chave, coluna, nome = 'NOME') => `(SELECT TRIM(x.${nome}) FROM ${banco}.${tabela} x WHERE x.${chave} = ${coluna} AND ${coluna} > 0 LIMIT 1)`;
const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) FROM ${P()}_publico.cad_vend v WHERE v.CODIGO = ${coluna} AND ${coluna} > 0)`;
const sn = (cond) => `IF(${cond}, 'S', 'N')`;
// Forma de pagamento (cadastro 004) da nota que gerou o título; título lançado à mão não tem
const FORMA_NOTA = () => `(SELECT n.FORMA_PAGAMENTO FROM ${P()}_principal.cad_nf n WHERE n.CODIGO = ct_receb.CHAVE_MVTO AND ct_receb.CHAVE_MVTO > 0)`;

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		// Título
		codigo: { rotulo: 'Código', grupo: 'Título', tipo: 'numero', sql: 'ct_receb.CODIGO' },
		documento: { rotulo: 'Documento', grupo: 'Título', tipo: 'texto', sql: 'ct_receb.DOCUMENTO' },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'numero', sql: 'ct_receb.PARCELA' },
		num_bloqueto: { rotulo: 'Bloqueto (nosso número)', grupo: 'Título', tipo: 'texto', sql: 'ct_receb.NUM_BLOQUETO' },
		filial: { rotulo: 'Empresa', grupo: 'Título', tipo: 'lista', sql: 'ct_receb.FILIAL' },
		serie: { rotulo: 'Série', grupo: 'Título', tipo: 'lista', sql: 'ct_receb.SERIE', semValor: '(ct_receb.SERIE = 0)' },
		historico: { rotulo: 'Histórico', grupo: 'Título', tipo: 'texto', sql: 'CAST(ct_receb.HISTORICO AS CHAR)' },
		do_faturamento: { rotulo: 'Gerado por faturamento (nota)', grupo: 'Título', tipo: 'sn', sql: sn('ct_receb.CHAVE_MVTO > 0') },
		// Pela nota que gerou o título: o restante de uma baixa parcial também entra
		ordem_shopping: { rotulo: 'Ordem de faturamento do Shopping', grupo: 'Título', tipo: 'numero', sql: `(SELECT MAX(so.ID_ORDEM) FROM ${P()}_principal.shp_fatur_ordem so WHERE so.ID_FATUR = ct_receb.CHAVE_MVTO AND ct_receb.CHAVE_MVTO > 0)` },
		// Pelo vínculo do título; o restante de uma baixa parcial é uma cópia sem vínculo e entra pelo documento CAP<ordem>/...
		chamada_capital: { rotulo: 'Ordem de chamada de capital do Shopping', grupo: 'Título', tipo: 'numero', sql: `COALESCE((SELECT MAX(cb.ID_ORDEM) FROM ${P()}_principal.shp_chamadacap_box cb WHERE cb.ID_CT_RECEB = ct_receb.CODIGO),
			IF(ct_receb.DOCUMENTO LIKE 'CAP%/%' AND ct_receb.CHAVE_MVTO = 0, (SELECT MAX(cb.ID_ORDEM) FROM ${P()}_principal.shp_chamadacap_box cb JOIN ${P()}_financeiro.ct_receb ro ON ro.CODIGO = cb.ID_CT_RECEB
				WHERE cb.ID_ORDEM = CAST(SUBSTRING_INDEX(SUBSTRING(ct_receb.DOCUMENTO, 4), '/', 1) AS UNSIGNED) AND ro.DOCUMENTO = ct_receb.DOCUMENTO AND ro.CLIENTE = ct_receb.CLIENTE), NULL))` },
		provisao: { rotulo: 'Provisão', grupo: 'Título', tipo: 'sn', sql: sn("ct_receb.PROVISAO = 'S'") },
		parcial: { rotulo: 'Recebimento parcial', grupo: 'Título', tipo: 'sn', sql: sn("ct_receb.PARCIAL = 'S'") },
		antecipado: { rotulo: 'Recebimento antecipado', grupo: 'Título', tipo: 'sn', sql: sn("ct_receb.RECEBIMENTO_ANTECIPADO = 'S'") },
		agrupado: { rotulo: 'Agrupado/desmembrado em outro título', grupo: 'Título', tipo: 'sn', sql: sn('ct_receb.AGRUP_DESTINO > 0') },
		gerado_agrupamento: { rotulo: 'Gerado por agrupamento/desmembramento', grupo: 'Título', tipo: 'sn', sql: sn('ct_receb.AGRUP_ORIGEM > 0') },
		com_boleto: { rotulo: 'Com boleto (linha digitável ou bloqueto)', grupo: 'Título', tipo: 'sn', sql: sn("(IFNULL(ct_receb.LINHA_DIGITAVEL, '') <> '' OR ct_receb.NUM_BLOQUETO <> '')") },
		em_remessa: { rotulo: 'Em remessa de cobrança', grupo: 'Título', tipo: 'sn', sql: sn("ct_receb.EM_REMESSA = 'S'") },
		em_cartorio: { rotulo: 'Em cartório', grupo: 'Situação de cobrança', tipo: 'sn', sql: sn(dataValida('ct_receb.CARTORIO')) },
		em_caucao: { rotulo: 'Em caução', grupo: 'Situação de cobrança', tipo: 'sn', sql: sn(dataValida('ct_receb.CAUCAO')) },
		perdido: { rotulo: 'Perdido (inadimplência)', grupo: 'Situação de cobrança', tipo: 'sn', sql: sn(dataValida('ct_receb.INADIMPLENCIA')) },
		protesto: { rotulo: 'Em protesto', grupo: 'Situação de cobrança', tipo: 'sn', sql: sn(sqlEmProtesto()) },
		data_cartorio: { rotulo: 'Data do cartório', grupo: 'Situação de cobrança', tipo: 'data', sql: 'ct_receb.CARTORIO' },
		data_protesto: { rotulo: 'Data de envio para protesto', grupo: 'Situação de cobrança', tipo: 'data', sql: 'ct_receb.DATA_PROTESTO_ENT' },
		data_caucao: { rotulo: 'Data da caução', grupo: 'Situação de cobrança', tipo: 'data', sql: 'ct_receb.CAUCAO' },
		data_perdido: { rotulo: 'Data do perdido', grupo: 'Situação de cobrança', tipo: 'data', sql: 'ct_receb.INADIMPLENCIA' },
		motivo_perdido: { rotulo: 'Motivo do perdido', grupo: 'Situação de cobrança', tipo: 'texto', sql: 'ct_receb.OBS_PERDIDO' },
		descontado: { rotulo: 'Descontado no banco (carteira)', grupo: 'Situação de cobrança', tipo: 'sn', sql: sn(dataValida('ct_receb.DATA_DESCONTO')) },

		// Cliente
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'lista', sql: 'ct_receb.CLIENTE', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		get cliente_uf() { return { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: doCliente('c.ESTADO') }; },
		get cliente_cidade() { return { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', sql: doCliente('c.CIDADE') }; },
		get rede() { return { rotulo: 'Rede/grupo do cliente', grupo: 'Cliente', tipo: 'lista', sql: doCliente('c.REDE_GRUPO'), semValor: `(IFNULL(${doCliente('c.REDE_GRUPO')}, 0) = 0)` }; },

		// Classificação (o desktop grava 0 para "sem vínculo")
		vendedor: { rotulo: 'Vendedor', grupo: 'Classificação', tipo: 'lista', sql: 'ct_receb.VENDEDOR', semValor: '(IFNULL(ct_receb.VENDEDOR, 0) = 0)' },
		plano_financeiro: { rotulo: 'Plano financeiro', grupo: 'Classificação', tipo: 'lista', sql: 'ct_receb.CENTRO_CUSTO', semValor: '(ct_receb.CENTRO_CUSTO = 0)', emLista: noRateio('ct_receb.CENTRO_CUSTO', 'PLANO_ID') },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Classificação', tipo: 'lista', sql: 'ct_receb.DEPART', semValor: '(ct_receb.DEPART = 0)', emLista: noRateio('ct_receb.DEPART', 'CENTROCUSTO_ID') },
		tipo_recebimento: { rotulo: 'Tipo de recebimento', grupo: 'Classificação', tipo: 'lista', sql: 'ct_receb.TIPO_RECEBIMENTO', semValor: '(ct_receb.TIPO_RECEBIMENTO = 0)' },
		get forma_pagamento() { return { rotulo: 'Forma de pagamento (do faturamento)', grupo: 'Classificação', tipo: 'lista', sql: FORMA_NOTA(), semValor: `(IFNULL(${FORMA_NOTA()}, 0) = 0)` }; },
		projeto: { rotulo: 'Projeto', grupo: 'Classificação', tipo: 'lista', sql: 'ct_receb.ID_PROJETO', semValor: '(IFNULL(ct_receb.ID_PROJETO, 0) = 0)', emLista: noRateio('ct_receb.ID_PROJETO', 'PROJETO_ID') },

		// Valores
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_receb.VALOR' },
		valor_pago: { rotulo: 'Valor recebido', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_receb.VALOR_PAGO' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_receb.DESCONTO' },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_receb.JUROS' },
		acrescimo: { rotulo: 'Acréscimo', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_receb.ACRESCIMO' },

		// Datas
		vencimento: {
			rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', sql: 'ct_receb.VENCIMENTO',
			especiais: {
				vencido: { rotulo: 'vencido e não recebido', sql: "ct_receb.VENCIMENTO < CURDATE() AND ct_receb.VENCIMENTO > '1900-01-01' AND (ct_receb.DATA_PGTO IS NULL OR ct_receb.DATA_PGTO <= '1900-01-01')" },
				proximos_7: { rotulo: 'vence nos próximos 7 dias', sql: "ct_receb.VENCIMENTO BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY)" },
			},
		},
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', sql: 'ct_receb.DATA_LANCAMENTO' },
		data_pagamento: { rotulo: 'Recebimento', grupo: 'Datas', tipo: 'data', sql: 'ct_receb.DATA_PGTO' },
		competencia: { rotulo: 'Competência', grupo: 'Datas', tipo: 'data', sql: COMPETENCIA },
		promessa: {
			rotulo: 'Promessa do título', grupo: 'Datas', tipo: 'data', sql: 'DATE(ct_receb.PROMESSADEPAGAMENTO)',
			ajuda: 'Data prometida no histórico de cobrança do título.',
			especiais: { vencida: { rotulo: 'já passou e o título está em aberto', sql: `ct_receb.PROMESSADEPAGAMENTO > '1900-01-01' AND DATE(ct_receb.PROMESSADEPAGAMENTO) < CURDATE() AND ${EM_ABERTO}` } },
		},
		get promessa_cliente() {
			const sql = promessaCliente();
			return {
				rotulo: 'Promessa do cliente', grupo: 'Datas', tipo: 'data', sql,
				ajuda: 'A maior data das promessas do cliente (Mais ações > Promessas do cliente).',
				especiais: { vencida: { rotulo: 'já passou e o título está em aberto', sql: `${sql} < CURDATE() AND ${EM_ABERTO}` } },
			};
		},
		data_desconto: { rotulo: 'Data do desconto (banco)', grupo: 'Datas', tipo: 'data', sql: 'ct_receb.DATA_DESCONTO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): cliente, vencimento, valor, situacao e faturamento.
 * As padrão são as da listagem original; `dado` = campo que a listagem já devolve, `sql` = só quando escolhida.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'cliente', fixa: true, padrao: true, dado: 'cliente', ordem: 'cliente' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'vencimento', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'valor', padrao: true, dado: 'valor', ordem: 'valor' },
		situacao: { rotulo: 'Situação', grupo: 'Título', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'data_pagamento' },
		faturamento: { rotulo: 'Faturamento', grupo: 'Título', tipo: 'faturamento', padrao: true, dado: 'numero_nf', ordem: false },

		empresa: { rotulo: 'Empresa', grupo: 'Título', tipo: 'texto', dado: 'empresa', ordem: 'filial' },
		documento: { rotulo: 'Documento', grupo: 'Título', tipo: 'texto', dado: 'documento', ordem: 'documento' },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'numero', dado: 'parcela', ordem: 'parcela' },
		num_bloqueto: { rotulo: 'Bloqueto', grupo: 'Título', tipo: 'texto', dado: 'num_bloqueto', ordem: 'num_bloqueto' },
		get serie() { return { rotulo: 'Série', grupo: 'Título', tipo: 'texto', sql: nomeEm('series', `${P()}_principal`, 'CODIGO', 'ct_receb.SERIE') }; },
		historico: { rotulo: 'Histórico', grupo: 'Título', tipo: 'texto', sql: "NULLIF(TRIM(CONVERT(CAST(LEFT(ct_receb.HISTORICO, 200) AS CHAR CHARACTER SET latin1) USING utf8)), '')", ordem: false },
		get cliente_documento() { return { rotulo: 'CNPJ/CPF', grupo: 'Cliente', tipo: 'texto', sql: doCliente("NULLIF(TRIM(c.CPF), '')") }; },
		get cliente_cidade() { return { rotulo: 'Cidade/UF', grupo: 'Cliente', tipo: 'texto', sql: doCliente("NULLIF(CONCAT_WS('/', NULLIF(TRIM(c.CIDADE), ''), NULLIF(TRIM(c.ESTADO), '')), '')") }; },
		get cliente_telefone() { return { rotulo: 'Telefone', grupo: 'Cliente', tipo: 'texto', sql: doCliente("COALESCE(NULLIF(TRIM(c.CELULAR), ''), NULLIF(TRIM(c.TELEFONE_COM), ''), NULLIF(TRIM(c.TELEFONE_RES), ''))") }; },
		get vendedor() { return { rotulo: 'Vendedor', grupo: 'Classificação', tipo: 'texto', sql: nomeColaborador('ct_receb.VENDEDOR') }; },
		get plano_financeiro() { return { rotulo: 'Plano financeiro', grupo: 'Classificação', tipo: 'texto', sql: `(SELECT TRIM(SUBSTRING_INDEX(x.NOME, '\\r', 1)) FROM ${P()}_principal.plano_financeiro x WHERE x.CODIGO = ct_receb.CENTRO_CUSTO AND ct_receb.CENTRO_CUSTO > 0)` }; },
		get centro_custo() { return { rotulo: 'Centro de custo', grupo: 'Classificação', tipo: 'texto', sql: nomeEm('centro_custo', `${P()}_principal`, 'CODIGO', 'ct_receb.DEPART') }; },
		get tipo_recebimento() { return { rotulo: 'Tipo de recebimento', grupo: 'Classificação', tipo: 'texto', sql: nomeEm('tip_rece', FIN(), 'CODIGO', 'ct_receb.TIPO_RECEBIMENTO') }; },
		get forma_pagamento() { return { rotulo: 'Forma de pagamento', grupo: 'Classificação', tipo: 'texto', sql: `(SELECT TRIM(f.DESCRICAO) FROM ${P()}_publico.cad_fpgt f WHERE f.CODIGO = ${FORMA_NOTA()})` }; },
		get projeto() { return { rotulo: 'Projeto', grupo: 'Classificação', tipo: 'texto', sql: nomeEm('projeto', `${P()}_publico`, 'ID_PROJETO', 'ct_receb.ID_PROJETO', 'DESCRICAO') }; },
		valor_pago: { rotulo: 'Valor recebido', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(ct_receb.VALOR_PAGO, 0)' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(ct_receb.DESCONTO, 0)' },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(ct_receb.JUROS, 0)' },
		acrescimo: { rotulo: 'Acréscimo', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(ct_receb.ACRESCIMO, 0)' },
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', dado: 'data_lancamento', ordem: 'data_lancamento' },
		data_pagamento: { rotulo: 'Recebimento', grupo: 'Datas', tipo: 'data', dado: 'data_pagamento', ordem: 'data_pagamento' },
		competencia: { rotulo: 'Competência', grupo: 'Datas', tipo: 'texto', dado: 'competencia', ordem: false },
		promessa: { rotulo: 'Promessa do título', grupo: 'Datas', tipo: 'data', sql: dataSql('ct_receb.PROMESSADEPAGAMENTO') },
		get promessa_cliente() { return { rotulo: 'Promessa do cliente', grupo: 'Datas', tipo: 'data', sql: `DATE_FORMAT(${promessaCliente()}, '%Y-%m-%d')` }; },
		data_desconto: { rotulo: 'Data do desconto', grupo: 'Datas', tipo: 'data', dado: 'data_desconto', ordem: 'data_desconto' },
		get conta_desconto() { return { rotulo: 'Conta do desconto', grupo: 'Valores', tipo: 'texto', sql: nomeEm('ct_mvto', FIN(), 'CODIGO', 'ct_receb.CONTA_DESCONTO') }; },
		get conta_baixa() {
			return {
				rotulo: 'Conta da baixa', grupo: 'Valores', tipo: 'texto', ordem: false,
				sql: `(SELECT TRIM(cm.NOME) FROM ${FIN()}.contas_mvtos x JOIN ${FIN()}.mv_conta mv ON mv.CODIGO = x.MVTO_CONTA LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = mv.CONTA
					WHERE x.CT_PAGAR_RECEB = ct_receb.CODIGO AND x.PAGAR_RECEB = 'R' ORDER BY x.CODIGO DESC LIMIT 1)`,
			};
		},
		cartorio: { rotulo: 'Em cartório desde', grupo: 'Situação de cobrança', tipo: 'data', sql: dataSql('ct_receb.CARTORIO') },
		protesto: { rotulo: 'Em protesto desde', grupo: 'Situação de cobrança', tipo: 'data', sql: `IF(${sqlEmProtesto()}, DATE_FORMAT(ct_receb.DATA_PROTESTO_ENT, '%Y-%m-%d'), NULL)` },
		caucao: { rotulo: 'Em caução desde', grupo: 'Situação de cobrança', tipo: 'data', sql: dataSql('ct_receb.CAUCAO') },
		perdido: { rotulo: 'Perdido desde', grupo: 'Situação de cobrança', tipo: 'data', sql: dataSql('ct_receb.INADIMPLENCIA') },
		motivo_perdido: { rotulo: 'Motivo do perdido', grupo: 'Situação de cobrança', tipo: 'texto', sql: "NULLIF(TRIM(LEFT(ct_receb.OBS_PERDIDO, 200)), '')", ordem: false },
		provisao: { rotulo: 'Provisão', grupo: 'Título', tipo: 'sn', sql: sn("ct_receb.PROVISAO = 'S'") },
		parcial: { rotulo: 'Parcial', grupo: 'Título', tipo: 'sn', sql: sn("ct_receb.PARCIAL = 'S'") },
		antecipado: { rotulo: 'Antecipado', grupo: 'Título', tipo: 'sn', sql: sn("ct_receb.RECEBIMENTO_ANTECIPADO = 'S'") },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Vencidos e não recebidos', definicao: { op: 'E', itens: [{ campo: 'vencimento', operador: 'vencido' }] } },
	{ nome: 'Promessa vencida', definicao: { op: 'E', itens: [{ campo: 'promessa', operador: 'vencida' }] } },
	{ nome: 'Vencem nos próximos 7 dias', definicao: { op: 'E', itens: [{ campo: 'vencimento', operador: 'proximos_7' }] } },
	{ nome: 'Lançados manualmente (sem nota)', definicao: { op: 'E', itens: [{ campo: 'do_faturamento', operador: 'nao' }] } },
	{ nome: 'Sem centro de custo', definicao: { op: 'E', itens: [{ campo: 'centro_custo', operador: 'vazio' }] } },
	{ nome: 'Descontados no banco', definicao: { op: 'E', itens: [{ campo: 'descontado', operador: 'sim' }] } },
	{ nome: 'Em cartório, caução ou perdidos', definicao: { op: 'OU', itens: [{ campo: 'em_cartorio', operador: 'sim' }, { campo: 'em_caucao', operador: 'sim' }, { campo: 'perdido', operador: 'sim' }] } },
	{ nome: 'Acima de R$ 10.000', definicao: { op: 'E', itens: [{ campo: 'valor', operador: 'maior_igual', valor: 10000 }] } },
];

/** Todos os campos valem para quem consulta a tela (empresas e visibilidade são regras da listagem). */
async function permitido() {
	return () => true;
}

/** GET /contas_receber/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const pub = `${P()}_publico`;
		const prin = `${P()}_principal`;
		const [empresas, planos, centros, tipos, projetos, colaboradores, series, redes, formas] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${prin}.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) texto FROM ${prin}.plano_financeiro WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM ${prin}.centro_custo WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${FIN()}.tip_rece WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT ID_PROJETO valor, TRIM(DESCRICAO) texto FROM ${pub}.projeto WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
				FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(TRIM(NOME), ' (empresa ', FILIAL, ')') texto FROM ${prin}.series WHERE TRIM(NOME) <> '' ORDER BY FILIAL, NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.redes_grupos WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto FROM ${pub}.cad_fpgt WHERE TRIM(DESCRICAO) <> '' ORDER BY ATIVO = 'N', DESCRICAO`).catch(() => []),
		]);
		const opcoes = {
			filial: empresas, plano_financeiro: planos, centro_custo: centros, tipo_recebimento: tipos, projeto: projetos,
			vendedor: colaboradores, serie: series, rede: redes, forma_pagamento: formas, cliente_uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
		};
		const shopping = await modulos.ativo('shopping').catch(() => false);
		const lista = catalogoPublico(campos(), await permitido(req))
			.filter((c) => shopping || !['ordem_shopping', 'chamada_capital'].includes(c.campo))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de contas a receber:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
