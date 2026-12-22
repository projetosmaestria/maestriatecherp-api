const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const retrabalho = require('../../services/ppcp/retrabalho_vinculos');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Pagamentos (controllers/financeiro/contas_pagar.js).
 * A listagem usa o Sequelize sobre ct_pagar (apelido "ct_pagar"); as subconsultas usam ct_pagar.<coluna>.
 * Empresas do usuário e aprovação (115.23) continuam sendo aplicadas pela listagem. Mantenha CAMPOS e COLUNAS
 * alinhados ao incluir campos.
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });
// Plano, centro de custo e projeto: o título entra também quando a classificação está numa linha do rateio (ct_rateio),
// para a listagem achar os títulos que o relatório gerencial mostra no grupo (ajuste de 12/12/2026)
const noRateio = (colunaTitulo, colunaRateio) => (p) => `(${colunaTitulo} IN (${p}) OR EXISTS (SELECT 1 FROM ${FIN()}.ct_rateio rl
	WHERE rl.PAGAR_ID = ct_pagar.CODIGO AND IFNULL(rl.AGRUP_DESTINO, 0) = 0 AND rl.${colunaRateio} IN (${p})))`;

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const doFornecedor = (coluna) => `(SELECT ${coluna} FROM ${P()}_publico.cad_forn f WHERE f.CODIGO = ct_pagar.FORNECEDOR)`;
const nomeEm = (tabela, banco, chave, coluna, nome = 'NOME') => `(SELECT TRIM(x.${nome}) FROM ${banco}.${tabela} x WHERE x.${chave} = ${coluna} AND ${coluna} > 0)`;
// Transação da nota (faturamento) que gerou o título. O código da transação se repete em cada empresa (a chave é
// empresa + código), por isso o filtro compara "empresa-código" e a coluna liga pelos dois
const NOTA_DO_TITULO = () => `FROM ${P()}_principal.cad_nf n WHERE n.CODIGO = ct_pagar.CHAVE_MVTO AND ct_pagar.CHAVE_MVTO > 0`;
const TRANSACAO_NOTA = () => `(SELECT IF(n.TRANSACAO > 0, CONCAT(n.FILIAL, '-', n.TRANSACAO), NULL) ${NOTA_DO_TITULO()})`;
const NOME_TRANSACAO_NOTA = () => `(SELECT CONCAT(t.CODIGO, ' - ', TRIM(t.NOME)) ${NOTA_DO_TITULO().replace('WHERE', `INNER JOIN ${P()}_principal.transacoes t ON t.CODIGO = n.TRANSACAO AND t.FILIAL = n.FILIAL WHERE`)} LIMIT 1)`;
const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) FROM ${P()}_publico.cad_vend v WHERE v.CODIGO = ${coluna} AND ${coluna} > 0)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Título
		codigo: { rotulo: 'Código', grupo: 'Título', tipo: 'numero', sql: 'ct_pagar.CODIGO' },
		documento: { rotulo: 'Documento', grupo: 'Título', tipo: 'texto', sql: 'ct_pagar.DOCUMENTO' },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'texto', sql: 'ct_pagar.PARCELA' },
		filial: { rotulo: 'Empresa', grupo: 'Título', tipo: 'lista', sql: 'ct_pagar.FILIAL' },
		historico: { rotulo: 'Histórico', grupo: 'Título', tipo: 'texto', sql: 'CAST(ct_pagar.HISTORICO AS CHAR)' },
		aprovado: { rotulo: 'Aprovado para pagamento', grupo: 'Título', tipo: 'sn', sql: "IF(ct_pagar.LIBERADO_PAGAMENTO = 'S', 'S', 'N')" },
		aceite: { rotulo: 'Com aceite', grupo: 'Título', tipo: 'sn', sql: "IF(ct_pagar.ACEITE = 'S', 'S', 'N')" },
		perdido: { rotulo: 'Perdido', grupo: 'Título', tipo: 'sn', sql: "IF(ct_pagar.INADIMPLENCIA > '1900-01-01', 'S', 'N')" },
		aprovador: { rotulo: 'Aprovado por', grupo: 'Título', tipo: 'lista', sql: 'ct_pagar.APROVADOR_ID', semValor: '(COALESCE(ct_pagar.APROVADOR_ID, 0) = 0)' },
		// Aprovação por alçada (services/financeiro/alcada): situação em aprovacao_titulo; vazio = fora da alçada
		get alcada() { return { rotulo: 'Aprovação por alçada', grupo: 'Título', tipo: 'lista', valorTexto: true, sql: `IFNULL((SELECT a.SITUACAO FROM ${FIN()}.aprovacao_titulo a WHERE a.PAGAR_ID = ct_pagar.CODIGO), '')`, semValor: `NOT EXISTS (SELECT 1 FROM ${FIN()}.aprovacao_titulo a WHERE a.PAGAR_ID = ct_pagar.CODIGO)`, opcoes: { A: 'A aprovar', P: 'Pendente (dúvida)', R: 'Reprovado', AP: 'Autorizado a pagar', X: 'Fora (agrupado)' } }; },
		do_faturamento: { rotulo: 'Gerado por faturamento (nota)', grupo: 'Título', tipo: 'sn', sql: "IF(ct_pagar.CHAVE_MVTO > 0, 'S', 'N')" },
		get transacao() { return { rotulo: 'Transação (do faturamento)', grupo: 'Título', tipo: 'lista', valorTexto: true, sql: TRANSACAO_NOTA(), semValor: `(${TRANSACAO_NOTA()} IS NULL)` }; },

		// Fornecedor
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'lista', sql: 'ct_pagar.FORNECEDOR', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		get fornecedor_uf() { return { rotulo: 'UF do fornecedor', grupo: 'Fornecedor', tipo: 'lista', valorTexto: true, sql: doFornecedor('f.ESTADO') }; },
		get fornecedor_pix() { return { rotulo: 'Fornecedor com chave PIX', grupo: 'Fornecedor', tipo: 'sn', sql: `IF(${doFornecedor("NULLIF(TRIM(f.CHAVE_PIX), '')")} IS NULL, 'N', 'S')` }; },

		// Classificação (o desktop grava 0 para "sem vínculo")
		plano_financeiro: { rotulo: 'Plano financeiro', grupo: 'Classificação', tipo: 'lista', sql: 'ct_pagar.CENTRO_CUSTO', semValor: '(ct_pagar.CENTRO_CUSTO = 0)', emLista: noRateio('ct_pagar.CENTRO_CUSTO', 'PLANO_ID') },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Classificação', tipo: 'lista', sql: 'ct_pagar.DEPART', semValor: '(ct_pagar.DEPART = 0)', emLista: noRateio('ct_pagar.DEPART', 'CENTROCUSTO_ID') },
		tipo_pagamento: { rotulo: 'Tipo de pagamento', grupo: 'Classificação', tipo: 'lista', sql: 'ct_pagar.TIPO_PAGAMENTO', semValor: '(ct_pagar.TIPO_PAGAMENTO = 0)' },
		projeto: { rotulo: 'Projeto', grupo: 'Classificação', tipo: 'lista', sql: 'ct_pagar.ID_PROJETO', semValor: '(COALESCE(ct_pagar.ID_PROJETO, 0) = 0)', emLista: noRateio('ct_pagar.ID_PROJETO', 'PROJETO_ID') },
		comprador: { rotulo: 'Comprador', grupo: 'Classificação', tipo: 'lista', sql: 'ct_pagar.COMPRADOR', semValor: '(ct_pagar.COMPRADOR = 0)' },
		retrabalho: retrabalho.campoFiltro('ct_pagar'),
		tem_retrabalho: retrabalho.campoTemRetrabalho('ct_pagar'),

		// Valores
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_pagar.VALOR' },
		valor_pago: { rotulo: 'Valor pago', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_pagar.VALOR_PAGO' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_pagar.DESCONTO' },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'ct_pagar.JUROS' },

		// Datas
		vencimento: {
			rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', sql: 'ct_pagar.VENCIMENTO',
			especiais: { vencido: { rotulo: 'vencido e não pago', sql: "ct_pagar.VENCIMENTO < CURDATE() AND (ct_pagar.DATA_PGTO IS NULL OR ct_pagar.DATA_PGTO <= '1900-01-01')" } },
		},
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', sql: 'ct_pagar.DATA_LANCAMENTO' },
		data_pagamento: { rotulo: 'Pagamento', grupo: 'Datas', tipo: 'data', sql: 'ct_pagar.DATA_PGTO' },
		// Título perdido (desktop: Pagamentos > Perdidos): data de inadimplência preenchida
		inadimplencia: { rotulo: 'Inadimplência (perdido)', grupo: 'Datas', tipo: 'data', sql: 'ct_pagar.INADIMPLENCIA' },
		// COMPETENCIA é texto MM/AAAA: vira o 1º dia do mês para comparar como data (como em contas a receber)
		competencia: { rotulo: 'Competência', grupo: 'Datas', tipo: 'data', sql: "STR_TO_DATE(CONCAT('01/', ct_pagar.COMPETENCIA), '%d/%m/%Y')" },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front):
 * fornecedor, vencimento, valor, aprovacao e faturamento.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'fornecedor', fixa: true, padrao: true, dado: 'fornecedor', ordem: 'fornecedor' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'vencimento', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		valor: { rotulo: 'Valor', grupo: 'Valores', tipo: 'valor', padrao: true, dado: 'valor', ordem: 'valor' },
		aprovacao: { rotulo: 'Aprovação', grupo: 'Título', tipo: 'aprovacao', padrao: true, dado: 'liberado_pagamento', ordem: 'liberado_pagamento' },
		faturamento: { rotulo: 'Faturamento', grupo: 'Título', tipo: 'faturamento', padrao: true, dado: 'numero_nf', ordem: false },

		documento: { rotulo: 'Documento', grupo: 'Título', tipo: 'texto', dado: 'documento', ordem: 'documento' },
		parcela: { rotulo: 'Parcela', grupo: 'Título', tipo: 'texto', dado: 'parcela', ordem: false },
		empresa: { rotulo: 'Empresa', grupo: 'Título', tipo: 'texto', get sql() { return `(SELECT CONCAT(e.FILIAL, ' - ', COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ)) FROM ${P()}_principal.empresas e WHERE e.FILIAL = ct_pagar.FILIAL)`; } },
		historico: { rotulo: 'Histórico', grupo: 'Título', tipo: 'texto', sql: "NULLIF(TRIM(CAST(LEFT(ct_pagar.HISTORICO, 200) AS CHAR)), '')", ordem: false },
		get transacao() { return { rotulo: 'Transação (do faturamento)', grupo: 'Título', tipo: 'texto', sql: NOME_TRANSACAO_NOTA() }; },
		get fornecedor_documento() { return { rotulo: 'CNPJ/CPF', grupo: 'Fornecedor', tipo: 'texto', sql: doFornecedor('TRIM(f.CNPJ)') }; },
		get fornecedor_cidade() { return { rotulo: 'Cidade/UF', grupo: 'Fornecedor', tipo: 'texto', sql: doFornecedor("NULLIF(CONCAT_WS('/', NULLIF(TRIM(f.CIDADE), ''), NULLIF(TRIM(f.ESTADO), '')), '')") }; },
		get chave_pix() { return { rotulo: 'Chave PIX', grupo: 'Fornecedor', tipo: 'texto', sql: doFornecedor("NULLIF(TRIM(f.CHAVE_PIX), '')") }; },
		get plano_financeiro() { return { rotulo: 'Plano financeiro', grupo: 'Classificação', tipo: 'texto', sql: nomeEm('plano_financeiro', `${P()}_principal`, 'CODIGO', 'ct_pagar.CENTRO_CUSTO') }; },
		get centro_custo() { return { rotulo: 'Centro de custo', grupo: 'Classificação', tipo: 'texto', sql: nomeEm('centro_custo', `${P()}_principal`, 'CODIGO', 'ct_pagar.DEPART') }; },
		get tipo_pagamento() { return { rotulo: 'Tipo de pagamento', grupo: 'Classificação', tipo: 'texto', sql: nomeEm('tip_rece', FIN(), 'CODIGO', 'ct_pagar.TIPO_PAGAMENTO') }; },
		get projeto() { return { rotulo: 'Projeto', grupo: 'Classificação', tipo: 'texto', sql: nomeEm('projeto', `${P()}_publico`, 'ID_PROJETO', 'ct_pagar.ID_PROJETO', 'DESCRICAO') }; },
		get comprador() { return { rotulo: 'Comprador', grupo: 'Classificação', tipo: 'texto', sql: nomeColaborador('ct_pagar.COMPRADOR') }; },
		get retrabalho() { return retrabalho.coluna('ct_pagar'); },
		aceite: { rotulo: 'Aceite', grupo: 'Título', tipo: 'sn', sql: "IF(ct_pagar.ACEITE = 'S', 'S', 'N')" },
		valor_pago: { rotulo: 'Valor pago', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(ct_pagar.VALOR_PAGO, 0)' },
		desconto: { rotulo: 'Desconto', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(ct_pagar.DESCONTO, 0)' },
		juros: { rotulo: 'Juros', grupo: 'Valores', tipo: 'moeda', sql: 'NULLIF(ct_pagar.JUROS, 0)' },
		data_lancamento: { rotulo: 'Lançamento', grupo: 'Datas', tipo: 'data', sql: dataSql('ct_pagar.DATA_LANCAMENTO') },
		data_pagamento: { rotulo: 'Pagamento', grupo: 'Datas', tipo: 'data', sql: dataSql('ct_pagar.DATA_PGTO') },
		inadimplencia: { rotulo: 'Inadimplência (perdido)', grupo: 'Datas', tipo: 'data', sql: dataSql('ct_pagar.INADIMPLENCIA') },
		competencia: { rotulo: 'Competência', grupo: 'Datas', tipo: 'data', sql: dataSql('ct_pagar.COMPETENCIA') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Vencidos e não pagos', definicao: { op: 'E', itens: [{ campo: 'vencimento', operador: 'vencido' }] } },
	{ nome: 'Aguardando aprovação', definicao: { op: 'E', itens: [{ campo: 'aprovado', operador: 'nao' }] } },
	{ nome: 'Sem aceite', definicao: { op: 'E', itens: [{ campo: 'aceite', operador: 'nao' }] } },
	{ nome: 'Aguardando a cadeia de alçada', definicao: { op: 'E', itens: [{ campo: 'alcada', operador: 'em', valor: ['A', 'P'] }] } },
	{ nome: 'Reprovados na alçada', definicao: { op: 'E', itens: [{ campo: 'alcada', operador: 'em', valor: ['R'] }] } },
	{ nome: 'Fornecedor sem chave PIX', definicao: { op: 'E', itens: [{ campo: 'fornecedor_pix', operador: 'nao' }] } },
	{ nome: 'Sem plano financeiro', definicao: { op: 'E', itens: [{ campo: 'plano_financeiro', operador: 'vazio' }] } },
	{ nome: 'Com retrabalho', definicao: { op: 'E', itens: [{ campo: 'tem_retrabalho', operador: 'sim' }] } },
	{ nome: 'Acima de R$ 10.000', definicao: { op: 'E', itens: [{ campo: 'valor', operador: 'maior_igual', valor: 10000 }] } },
	{ nome: 'Lançados nos últimos 7 dias', definicao: { op: 'E', itens: [{ campo: 'data_lancamento', operador: 'ultimos_dias', valor: 7 }] } },
];

/** Todos os campos valem para quem consulta a tela (empresas e aprovação são regras da listagem). */
async function permitido() {
	return () => true;
}

/** GET /contas_pagar/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const pub = `${P()}_publico`;
		const prin = `${P()}_principal`;
		const [empresas, planos, centros, tipos, projetos, colaboradores, transacoes] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ)) texto FROM ${prin}.empresas ORDER BY FILIAL`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${prin}.plano_financeiro WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM ${prin}.centro_custo WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${FIN()}.tip_rece WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT ID_PROJETO valor, TRIM(DESCRICAO) texto FROM ${pub}.projeto WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO), ' (inativo)'), COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) texto
				FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
			// Transações das notas (cadastro por empresa): entradas primeiro, que são as que costumam gerar contas a pagar
			consultar(`SELECT t.FILIAL filial, t.CODIGO codigo, TRIM(t.NOME) nome, t.ENT_SAI ent_sai, t.ATIVA ativa
				FROM ${prin}.transacoes t WHERE TRIM(t.NOME) <> '' ORDER BY t.ATIVA = 'N', t.ENT_SAI <> 'E', t.NOME, t.FILIAL`)
				.then((linhas) => linhas.map((t) => ({
					valor: `${t.filial}-${t.codigo}`,
					texto: `${t.codigo} - ${t.nome} (${t.ent_sai === 'E' ? 'entrada' : 'saída'}, empresa ${t.filial})${t.ativa === 'N' ? ' (inativa)' : ''}`,
				})))
				.catch(() => []),
		]);
		const opcoes = {
			filial: empresas, plano_financeiro: planos, centro_custo: centros, tipo_pagamento: tipos, projeto: projetos,
			comprador: colaboradores, aprovador: colaboradores,
			alcada: [['A', 'A aprovar'], ['P', 'Pendente (dúvida)'], ['R', 'Reprovado'], ['AP', 'Autorizado a pagar'], ['X', 'Fora (agrupado)']].map(([valor, texto]) => ({ valor, texto })), transacao: transacoes, fornecedor_uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de contas a pagar:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
