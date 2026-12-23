const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../../../databases/sq_financeiro');
const bancoEmpresa = require('../../../../utils/banco_empresa');

/* Registros usados pelas variáveis do texto do boleto (título, nota, cliente, produtos...), lidos em lote para todos os títulos. */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const n = (x) => Number(x) || 0;
const consultar = (sql, lista) => (lista.length ? db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements: { l: lista } }) : Promise.resolve([]));
const unicos = (lista) => [...new Set(lista.map(n).filter((x) => x > 0))];
const mapa = (linhas, chave = 'codigo') => new Map(linhas.map((x) => [n(x[chave]), x]));
const agrupar = (linhas, chave) => linhas.reduce((m, x) => { const c = n(x[chave]); if (!m.has(c)) m.set(c, []); m.get(c).push(x); return m; }, new Map());

const ENDERECO = (a, s = '') => ['ENDERECO', 'NUMERO', 'COMPLEMENTO', 'BAIRRO', 'CIDADE', 'ESTADO', 'CEP'].map((c) => `${a}.${c}${s.toUpperCase()} ${c.toLowerCase()}${s}`).join(', ');

const clientes = (codigos) => consultar(`SELECT c.CODIGO codigo, c.NOME nome, c.APELIDO apelido, c.CPF cpf, c.RG rg, c.TELEFONE_COM telefone_com, c.TELEFONE_RES telefone_res, c.CELULAR celular, c.EMAIL email,
	${ENDERECO('c')}, ${ENDERECO('c', '_c')}, ${ENDERECO('c', '_e')},
	(SELECT o.NOME FROM ${PUB()}.cli_cont o WHERE o.CLIENTE = c.CODIGO AND o.SEQUENCIA = 1 LIMIT 1) contato
	FROM ${PUB()}.cad_clie c WHERE c.CODIGO IN (:l)`, codigos).then((r) => mapa(r));

const fornecedores = (codigos) => consultar(`SELECT f.CODIGO codigo, f.RAZAO_SOCIAL nome, f.NOME_FANTASIA apelido, f.CNPJ cpf, f.INSCRICAO rg, f.TELEFONE telefone_com, f.FAX telefone_res, f.TOLL_FREE celular, f.email email,
	${ENDERECO('f')} FROM ${PUB()}.cad_forn f WHERE f.CODIGO IN (:l)`, codigos).then((r) => mapa(r));

const empresas = (filiais) => consultar(`SELECT e.FILIAL codigo, e.RAZAO_SOCIAL razao_social, e.NOME_FANTASIA nome_fantasia, e.CNPJ cnpj, e.INSCRICAO inscricao, e.TELEFONE telefone, e.FAX fax, e.EMAIL email, ${ENDERECO('e')}
	FROM ${PRI()}.empresas e WHERE e.FILIAL IN (:l)`, filiais).then((r) => mapa(r));

const NOTA = ['CODIGO', 'FILIAL', 'NUMERO_NF', 'CLI_FOR', 'CODIGO_CLI_FOR', 'ENDERECO_CLI_FOR', 'NUMERO_CLI_FOR', 'COMPLEMENTO_CLI_FOR', 'BAIRRO_CLI_FOR', 'CIDADE_CLI_FOR', 'ESTADO_CLI_FOR', 'CEP_CLI_FOR', 'VEND1',
	'TRANSPORTADORA', 'PLACA_VEICULO', 'ESTADO_VEICULO', 'NUMERO', 'MARCA', 'CFOP', 'DATA_EMISSAO', 'DATA_SAIDA_ENTRADA', 'HORA_SAIDA_ENTRADA', 'QUANTIDADE', 'ESPECIE', 'PESO_BRUTO', 'PESO_LIQUIDO',
	'DADOS1', 'DADOS2', 'DADOS3', 'DADOS4', 'DADOS5', 'OBSERVACOES', 'FRETE', 'JUST_ICMS', 'JUST_ICMS_2', 'JUST_ICMS_3', 'JUST_INCLUSAO_DIG_1', 'JUST_INCLUSAO_DIG_2', 'JUST_INCLUSAO_DIG_3',
	'BASE_ICMS', 'VALOR_ICMS', 'BASE_ICMS_SUB', 'VALOR_ICMS_SUB', 'VALOR_ICMS_REC', 'VALOR_IPI', 'ISSQN', 'INSS', 'IRRF', 'CSLL_DEST', 'COFINS_DEST', 'PIS_DEST', 'VALOR_OUTRAS_DESPESAS', 'VALOR_FRETE', 'VALOR_SEGURO',
	'TOTAL_PRODUTOS', 'DESC_PROD', 'TOTAL_SERVICOS', 'DESC_SERV', 'TOTAL_NF', 'CREDITO_UTILIZADO'];

// Casas decimais: as da transação ou, sem elas, as da empresa conforme o tipo da transação (como o desktop)
const CASAS = (campo, minimo) => `IF(t.${campo} > ${minimo}, t.${campo}, CASE t.TIPO WHEN 'V' THEN e.${campo}_VENDAS WHEN 'C' THEN e.${campo}_COMPRAS ELSE e.${campo} END)`;

const notas = (codigos) => consultar(`SELECT ${NOTA.map((c) => `n.${c} ${c.toLowerCase()}`).join(', ')}, t.NATUREZA natureza, t.ENT_SAI ent_sai, f.DESCRICAO forma_pgto, d.NOME centro_custo,
	${CASAS('DECIMAL_PROD_UNIT', 1)} dec_unit, ${CASAS('DECIMAL_PROD_QTDE', -1)} dec_qtde
	FROM ${PRI()}.cad_nf n
	LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = n.FILIAL
	LEFT JOIN ${PRI()}.transacoes t ON t.CODIGO = n.TRANSACAO AND t.FILIAL = n.FILIAL
	LEFT JOIN ${PUB()}.cad_fpgt f ON f.CODIGO = n.FORMA_PAGAMENTO
	LEFT JOIN ${PRI()}.centro_custo d ON d.CODIGO = n.DEPART
	WHERE n.CODIGO IN (:l)`, codigos).then((r) => mapa(r));

const produtos = (codigos) => consultar(`SELECT m.CHAVE_MVTO nota, m.ITEM item, m.PRODUTO produto, p.NUM_FABRICANTE num_fabricante, p.NUM_ORIGINAL num_original, p.OUTRO_COD outro_cod, p.DESCRICAO descricao,
	p.DESCR_REDUZ descr_reduz, p.APLICACAO aplicacao, p.MSG_PRODUTO msg_produto, m.COMPLEMENTO complemento, k.DESCRICAO marca, c.CODIGO cod_ncm, c.NCM ncm, m.CST cst, m.CFOP cfop, m.UNIDADE unidade,
	m.QUANTIDADE / COALESCE(NULLIF(m.FATOR_QTDE, 0), 1) quantidade, m.VALOR_UNITARIO * COALESCE(NULLIF(m.FATOR_QTDE, 0), 1) valor_unitario, m.VALOR_DESCONTO valor_desconto, m.ALIQ_ICMS aliq_icms, m.JUST_ICMS just_icms,
	(SELECT CAST(o.OBSERVACOES AS CHAR) FROM ${PRI()}.obs_mvto_prod o WHERE o.CHAVE_MVTO = m.CHAVE_MVTO AND o.ITEM = m.ITEM AND o.TIPO = m.TIPO LIMIT 1) observacoes
	FROM ${PRI()}.mvto_produtos m
	LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO
	LEFT JOIN ${PUB()}.class_fiscal c ON c.CODIGO = p.CLASS_FISCAL
	LEFT JOIN ${PUB()}.cad_pmar k ON k.CODIGO = p.MARCA
	WHERE m.CHAVE_MVTO IN (:l) AND m.TIPO = 'F' ORDER BY m.CHAVE_MVTO, m.ITEM`, codigos).then((r) => agrupar(r, 'nota'));

const servicos = (codigos) => consultar(`SELECT m.CHAVE_MVTO nota, m.ITEM item, m.SERVICO servico, m.COMPLEMENTO complemento, s.APLICACAO aplicacao, s.OUTRO_COD outro_cod, g.NOME grupo, a.DESCRICAO marca, o.DESCRICAO modelo,
	m.CFOP cfop, m.QUANTIDADE quantidade, m.VALOR_UNITARIO valor_unitario, m.VALOR_DESCONTO valor_desconto
	FROM ${PRI()}.mvto_servicos m
	LEFT JOIN ${PUB()}.cad_serv s ON s.CODIGO = m.SERVICO
	LEFT JOIN ${PUB()}.cad_sgru g ON g.CODIGO = s.GRUPO
	LEFT JOIN ${PUB()}.cad_marc a ON a.CODIGO = s.MARCA
	LEFT JOIN ${PUB()}.cad_mode o ON o.CODIGO = s.MODELO
	WHERE m.CHAVE_MVTO IN (:l) ORDER BY m.CHAVE_MVTO, m.ITEM`, codigos).then((r) => agrupar(r, 'nota'));

const parcelas = (codigos) => consultar(`SELECT r.CHAVE_MVTO nota, r.DOCUMENTO documento, r.PARCELA parcela, r.VALOR valor, r.VENCIMENTO vencimento, t.NOME tipo
	FROM ${FIN()}.ct_receb r LEFT JOIN ${FIN()}.tip_rece t ON t.CODIGO = r.TIPO_RECEBIMENTO WHERE r.CHAVE_MVTO IN (:l) ORDER BY r.CHAVE_MVTO, r.PARCELA, r.CODIGO`, codigos).then((r) => agrupar(r, 'nota'));

const vendedores = (codigos) => consultar(`SELECT v.CODIGO codigo, v.NOME nome, v.APELIDO apelido, v.TELEFONE telefone, v.CELULAR celular, v.EMAIL email, ${ENDERECO('v')} FROM ${PUB()}.cad_vend v WHERE v.CODIGO IN (:l)`, codigos).then((r) => mapa(r));

// Do título: os campos que as listas de Cobranças não trazem
const titulosCompletos = (codigos) => consultar(`SELECT r.CODIGO codigo, r.FILIAL filial, r.CLIENTE cliente, r.CHAVE_MVTO nota, r.PARCELA parcela, r.DOCUMENTO documento, r.VALOR valor, r.VENCIMENTO vencimento, r.DATA_LANCAMENTO data_lancamento,
	CAST(r.HISTORICO AS CHAR CHARACTER SET latin1) historico, r.TIPO_RECEBIMENTO tipo_recebimento,
	(SELECT CAST(h.historico_cobranca AS CHAR) FROM ${FIN()}.hist_cob h WHERE h.CODIGO_CR = r.CODIGO ORDER BY h.CODIGO DESC LIMIT 1) historico_cobranca
	FROM ${FIN()}.ct_receb r WHERE r.CODIGO IN (:l)`, codigos);

const quantidades = (codigos) => consultar(`SELECT CHAVE_MVTO codigo, COUNT(*) qtde FROM ${FIN()}.ct_receb WHERE CHAVE_MVTO IN (:l) GROUP BY CHAVE_MVTO`, codigos).then((r) => mapa(r));

// Ordem dos produtos escolhida no tipo de recebimento: item, código, código de barras, referência ou descrição
const ORDENS = { C: (p) => n(p.produto), B: (p) => String(p.num_fabricante || ''), R: (p) => String(p.num_original || ''), D: (p) => String(p.descricao || '') };
function ordenar(lista, ordem) {
	const chave = ORDENS[ordem];
	if (!chave) return lista;
	return [...lista].sort((a, b) => { const x = chave(a); const y = chave(b); return typeof x === 'number' ? x - y : x.localeCompare(y, 'pt-BR'); });
}

/** Registros de cada título: Map(código do título → { titulo, tipo, nota, cliente, empresa, ... }). origemDe(tipo) = RECEBIMENTO ou FATURAMENTO. */
async function ler(codigos, tipos, origemDe) {
	const titulos = await titulosCompletos(unicos(codigos));
	const doTipo = (r) => tipos.get(n(r.tipo_recebimento)) || {};
	const comNota = titulos.filter((r) => n(r.nota) > 0);
	const daNota = unicos(comNota.filter((r) => origemDe(doTipo(r)) === 'FATURAMENTO').map((r) => r.nota));
	const [nf, qtd] = await Promise.all([notas(unicos(comNota.map((r) => r.nota))), quantidades(unicos(comNota.map((r) => r.nota)))]);
	const completas = daNota.map((c) => nf.get(c)).filter(Boolean);
	const [cli, forn, emp, prod, serv, parc, vend] = await Promise.all([
		clientes(unicos([...titulos.map((r) => r.cliente), ...completas.filter((x) => x.cli_for !== 'F').map((x) => x.codigo_cli_for)])),
		fornecedores(unicos([...completas.map((x) => x.transportadora), ...completas.filter((x) => x.cli_for === 'F').map((x) => x.codigo_cli_for)])),
		empresas(unicos([...titulos.map((r) => r.filial || 1), ...completas.map((x) => x.filial)])),
		produtos(daNota), servicos(daNota), parcelas(daNota), vendedores(unicos(completas.map((x) => x.vend1))),
	]);
	return new Map(titulos.map((r) => {
		const tipo = doTipo(r);
		const nota = nf.get(n(r.nota)) || null;
		const base = { titulo: { ...r, qtde_parcelas: n((qtd.get(n(r.nota)) || {}).qtde) }, tipo, nota };
		if (origemDe(tipo) !== 'FATURAMENTO' || !nota) return [n(r.codigo), { ...base, cliente: cli.get(n(r.cliente)) || {}, empresa: emp.get(n(r.filial) || 1) || {} }];
		const c = n(nota.codigo);
		return [n(r.codigo), {
			...base,
			cliente: (nota.cli_for === 'F' ? forn : cli).get(n(nota.codigo_cli_for)) || {},
			empresa: emp.get(n(nota.filial)) || {},
			vendedor: vend.get(n(nota.vend1)) || {}, transportadora: forn.get(n(nota.transportadora)) || {},
			produtos: ordenar(prod.get(c) || [], tipo.ordem_prod), servicos: serv.get(c) || [], parcelas: parc.get(c) || [],
		}];
	}));
}

module.exports = { ler, ordenar };
