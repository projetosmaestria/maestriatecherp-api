const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid do Gerenciador de comissões (Vendas > Comissões; desktop VENDAS/GerencComiss.pas,
 * controllers/vendas/comissao_gerenciador.js). A listagem é SQL direto sobre principal.comis_pgto ("CP") com:
 *   N  = principal.cad_nf (faturamento da comissão)        R  = financeiro.ct_receb (parcela, COD_REC > 0)
 *   NR = principal.cad_nf (faturamento do título a receber) T  = principal.transacoes (da nota, pela empresa da nota)
 *   S  = principal.series                                   C  = publico.cad_clie (cliente da nota)
 *   V  = publico.cad_vend (vendedor/indicação da comissão)
 * Mantenha CAMPOS e COLUNAS alinhados. Os campos e colunas de valor da comissão e do faturamento (série/número,
 * transação, %, comissão e comissão paga) são "dados restritos" (072.04), como no desktop.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const RESTRITOS = '072.04';

// Expressões usadas pela listagem, pelos totais, pela prévia e pelas ações
const SQL = {
	// Empresa da comissão: a da nota; com a nota excluída (órfão), a do título a receber
	FILIAL: 'COALESCE(N.FILIAL, R.FILIAL)',
	// "Paga" no desktop é "pagamento gerado" (título criado no contas a pagar): DATA_PGTO preenchida
	PAGA: "(CP.DATA_PGTO > '1900-01-01' OR CP.comis_paga <> 0)",
	LIBERADA: "(CP.LIBERADO = 'S')",
	// Devolução (transação de entrada) ou valor negativo
	DEVOLUCAO: "(T.ENT_SAI = 'E' OR CP.COMISSAO < 0)",
	ORFAO_NOTA: '(N.CODIGO IS NULL)',
	ORFAO_TITULO: '(CP.COD_REC > 0 AND R.CODIGO IS NULL)',
	// Devolução sem nota referenciada: a data do pagamento do título é a emissão da nota (como o desktop)
	PGTO_TITULO: "IF(T.TIPO = 'D' AND IFNULL(NR.CODIGO, 0) = 0, IF(N.DATA_EMISSAO > '1900-01-01', N.DATA_EMISSAO, NULL), IF(R.DATA_PGTO > '1900-01-01', R.DATA_PGTO, NULL))",
	BASE_EFETIVA: 'CP.BASE',
	// "Venda/parcela" (desktop, rdgExibirBaseComo = 1): por faturamento, o total da nota; por parcela, o valor da parcela
	// (proporcional quando o título é de outra nota, ex.: devolução referenciada). Decidido pela linha (COD_REC > 0 = por
	// parcela), para os dois formatos conviverem quando o parâmetro mudou; a devolução fica negativa.
	BASE_VENDA: "(IF(CP.COD_REC > 0 AND R.CODIGO IS NOT NULL, IF(CP.COD_NF <> R.CHAVE_MVTO AND IFNULL(NR.TOTAL_NF, 0) <> 0, R.VALOR * (N.TOTAL_NF / NR.TOTAL_NF), R.VALOR), IFNULL(N.TOTAL_NF, 0)) * IF(T.ENT_SAI = 'E', -1, 1))",
	TRANSACAO_TIPO: "CASE T.TIPO WHEN 'L' THEN 'Complemento' WHEN 'C' THEN 'Compra' WHEN 'H' THEN 'Conhecimento' WHEN 'D' THEN 'Devolução' WHEN 'O' THEN 'Outra' WHEN 'T' THEN 'Transferência' WHEN 'V' THEN 'Venda' WHEN 'P' THEN 'Permuta' ELSE NULL END",
	VENDEDOR_NOME: "COALESCE(NULLIF(TRIM(V.NOME), ''), TRIM(V.APELIDO))",
	CLIENTE_NOME: "COALESCE(NULLIF(TRIM(C.NOME), ''), TRIM(C.APELIDO))",
	PERCENTUAL: (base) => `IF(ROUND(${base}, 2) <> 0, CP.COMISSAO * 100 / ${base}, 0)`,
};

const sn = (cond) => `IF(${cond}, 'S', 'N')`;
const data = (expr) => `IF(${expr} > '1900-01-01', ${expr}, NULL)`;

// FROM comum (listagem, totais, exportação e prévia)
const FROM = () => `FROM ${PRI()}.comis_pgto CP
	LEFT JOIN ${FIN()}.ct_receb R ON R.CODIGO = CP.COD_REC AND CP.COD_REC > 0
	LEFT JOIN ${PRI()}.cad_nf NR ON NR.CODIGO = R.CHAVE_MVTO AND R.CHAVE_MVTO > 0
	LEFT JOIN ${PRI()}.cad_nf N ON N.CODIGO = CP.COD_NF
	LEFT JOIN ${PRI()}.transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
	LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE
	LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR
	LEFT JOIN ${PUB()}.cad_vend V ON V.CODIGO = CP.VEND`;

const TIPOS_TRANSACAO = [
	{ valor: 'V', texto: 'Venda' }, { valor: 'D', texto: 'Devolução' }, { valor: 'L', texto: 'Complemento' }, { valor: 'O', texto: 'Outra' },
	{ valor: 'T', texto: 'Transferência' }, { valor: 'C', texto: 'Compra' }, { valor: 'H', texto: 'Conhecimento' }, { valor: 'P', texto: 'Permuta' },
];
const TIPOS_LIBERACAO = [{ valor: 'A', texto: 'Automática' }, { valor: 'M', texto: 'Manual' }];
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		// Comissão
		codigo: { rotulo: 'Código da comissão', grupo: 'Comissão', tipo: 'numero', sql: 'CP.CODIGO' },
		vendedor: { rotulo: 'Vendedor/indicação', grupo: 'Comissão', tipo: 'lista', sql: 'CP.VEND', busca: { endpoint: '/colaborador/', titulo: 'Selecionar colaborador' } },
		indicacao: { rotulo: 'É indicação', grupo: 'Comissão', tipo: 'sn', sql: sn("V.TIPO = 'I'") },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Comissão', tipo: 'data', sql: data('CP.DATA_CADASTRO') },
		vencimento: { rotulo: 'Vencimento', grupo: 'Comissão', tipo: 'data', sql: data('CP.VENCIMENTO') },
		base: { rotulo: 'Base de cálculo efetiva', grupo: 'Comissão', tipo: 'numero', unidade: 'R$', sql: 'CP.BASE', permissao: '072.05' },
		comissao: { rotulo: 'Valor da comissão', grupo: 'Comissão', tipo: 'numero', unidade: 'R$', sql: 'CP.COMISSAO', permissao: RESTRITOS },
		percentual: { rotulo: '% da comissão (sobre a base efetiva)', grupo: 'Comissão', tipo: 'numero', unidade: '%', sql: SQL.PERCENTUAL('CP.BASE'), permissao: RESTRITOS },
		paga: { rotulo: 'Pagamento gerado', grupo: 'Comissão', tipo: 'sn', sql: sn(SQL.PAGA), ajuda: 'Comissão com o título já gerado no contas a pagar (como no MaestriaTech desktop, "paga" quer dizer pagamento gerado).' },
		data_pgto: { rotulo: 'Pagamento gerado em', grupo: 'Comissão', tipo: 'data', sql: data('CP.DATA_PGTO') },
		comissao_paga: { rotulo: 'Valor pago', grupo: 'Comissão', tipo: 'numero', unidade: 'R$', sql: 'CP.comis_paga', permissao: RESTRITOS },
		liberada: { rotulo: 'Liberada', grupo: 'Liberação', tipo: 'sn', sql: sn(SQL.LIBERADA) },
		tipo_liberacao: { rotulo: 'Tipo de liberação', grupo: 'Liberação', tipo: 'lista', valorTexto: true, sql: 'CP.TIPO_LIB' },
		data_liberacao: { rotulo: 'Data de liberação', grupo: 'Liberação', tipo: 'data', sql: data('CP.DATA_LIB') },
		devolucao: { rotulo: 'Devolução (valor negativo)', grupo: 'Comissão', tipo: 'sn', sql: sn(SQL.DEVOLUCAO) },
		por_parcela: { rotulo: 'Comissão por parcela', grupo: 'Comissão', tipo: 'sn', sql: sn('CP.COD_REC > 0'), ajuda: '"Sim": uma comissão por parcela do contas a receber; "Não": uma pelo faturamento inteiro.' },
		cartao: { rotulo: 'Dividida por transação de cartão', grupo: 'Comissão', tipo: 'sn', sql: sn('IFNULL(CP.cartao_mvtos_id, 0) > 0') },
		filha: { rotulo: 'Gerada por baixa parcial (comissão filha)', grupo: 'Comissão', tipo: 'sn', sql: sn('CP.comis_pgto_pai_id IS NOT NULL') },
		orfa: { rotulo: 'Faturamento ou título excluído', grupo: 'Comissão', tipo: 'sn', sql: sn(`(${SQL.ORFAO_NOTA} OR ${SQL.ORFAO_TITULO})`) },

		// Faturamento
		empresa: { rotulo: 'Empresa', grupo: 'Faturamento', tipo: 'lista', sql: SQL.FILIAL },
		numero_nf: { rotulo: 'Número do faturamento', grupo: 'Faturamento', tipo: 'numero', sql: 'N.NUMERO_NF', permissao: RESTRITOS },
		data_emissao: { rotulo: 'Emissão do faturamento', grupo: 'Faturamento', tipo: 'data', sql: data('N.DATA_EMISSAO') },
		transacao: { rotulo: 'Transação', grupo: 'Faturamento', tipo: 'lista', sql: 'N.TRANSACAO', permissao: RESTRITOS },
		tipo_transacao: { rotulo: 'Tipo da transação', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: 'T.TIPO', permissao: RESTRITOS },
		pedido: { rotulo: 'Pedido', grupo: 'Faturamento', tipo: 'numero', sql: 'N.PEDIDO' },
		total_nf: { rotulo: 'Total do faturamento', grupo: 'Faturamento', tipo: 'numero', unidade: 'R$', sql: 'N.TOTAL_NF' },
		cancelada: { rotulo: 'Faturamento cancelado', grupo: 'Faturamento', tipo: 'sn', sql: sn("N.CANCELADA = 'S'") },
		get placa() { return { rotulo: 'Placa do veículo', grupo: 'Faturamento', tipo: 'texto', sql: `(SELECT CV.PLACA FROM ${PUB()}.cad_veic CV WHERE CV.CODIGO = N.VEICULO AND N.VEICULO > 0)` }; },

		// Cliente
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'lista', sql: 'N.CODIGO_CLI_FOR', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		cliente_nome: { rotulo: 'Nome / razão social do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'C.NOME' },
		cliente_fantasia: { rotulo: 'Nome fantasia / apelido', grupo: 'Cliente', tipo: 'texto', sql: 'C.APELIDO' },
		cliente_cidade: { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'C.CIDADE' },
		cliente_uf: { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: 'C.ESTADO' },
		atacado_varejo: { rotulo: 'Atacado ou varejo (cliente)', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: 'C.ATAC_VAREJO', ajuda: 'Classificação do cliente no cadastro (Atacado ou Varejo), como o filtro do relatório de comissões do MaestriaTech desktop.' },

		// Título a receber
		parcela: { rotulo: 'Nº da parcela', grupo: 'Título a receber', tipo: 'numero', sql: 'R.PARCELA' },
		titulo_vencimento: { rotulo: 'Vencimento do título', grupo: 'Título a receber', tipo: 'data', sql: data('R.VENCIMENTO') },
		pgto_titulo: { rotulo: 'Pagamento do título', grupo: 'Título a receber', tipo: 'data', sql: SQL.PGTO_TITULO },
		titulo_pago: { rotulo: 'Título recebido', grupo: 'Título a receber', tipo: 'sn', sql: sn("R.DATA_PGTO > '1900-01-01'") },
		tipo_recebimento: { rotulo: 'Tipo de recebimento do título', grupo: 'Título a receber', tipo: 'lista', sql: 'R.TIPO_RECEBIMENTO', semValor: '(IFNULL(R.TIPO_RECEBIMENTO, 0) = 0)' },
		centro_custo: { rotulo: 'Centro de custo do título', grupo: 'Título a receber', tipo: 'lista', sql: 'R.DEPART', semValor: '(IFNULL(R.DEPART, 0) = 0)' },
		projeto: { rotulo: 'Projeto do título', grupo: 'Título a receber', tipo: 'lista', sql: 'R.ID_PROJETO', semValor: '(IFNULL(R.ID_PROJETO, 0) = 0)' },
	};
}

/*
 * Colunas da grid. As padrão reproduzem a grid do desktop: cadastro, faturamento (série-número com o cliente abaixo),
 * parcela, transação, vencimento, base, %, comissão, paga, "pagamento gerado em" e liberação (selo + tipo + data).
 * Tipos próprios da tela (desenhados no front): faturamento, vendedor, parcela, liberacao, situacao.
 * `permissao` esconde a coluna de quem não tem a função (a API também devolve o dado vazio).
 */
function colunas() {
	return {
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Comissão', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		faturamento: { rotulo: 'Faturamento', grupo: 'Faturamento', tipo: 'faturamento', fixa: true, padrao: true, dado: 'numero_nf', ordem: 'faturamento' },
		vendedor: { rotulo: 'Vendedor/indicação', grupo: 'Comissão', tipo: 'vendedor', padrao: true, dado: 'vendedor_nome', ordem: 'vendedor' },
		parcela: { rotulo: 'Parcela', grupo: 'Título a receber', tipo: 'parcela', padrao: true, dado: 'parcela_texto', ordem: 'parcela' },
		transacao: { rotulo: 'Transação', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'transacao_tipo', ordem: 'transacao', permissao: RESTRITOS },
		vencimento: { rotulo: 'Vencimento', grupo: 'Comissão', tipo: 'data', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		base: { rotulo: 'Base de cálculo', grupo: 'Comissão', tipo: 'moeda', padrao: true, dado: 'base', ordem: 'base' },
		percentual: { rotulo: 'Comis. (%)', grupo: 'Comissão', tipo: 'numero', padrao: true, dado: 'percentual', ordem: 'percentual', permissao: RESTRITOS },
		comissao: { rotulo: 'Comissão', grupo: 'Comissão', tipo: 'moeda', padrao: true, dado: 'comissao', ordem: 'comissao', permissao: RESTRITOS },
		comissao_paga: { rotulo: 'Comissão paga', grupo: 'Comissão', tipo: 'moeda', padrao: true, dado: 'comissao_paga', ordem: 'comissao_paga', permissao: RESTRITOS },
		data_pgto: { rotulo: 'Pagamento gerado em', grupo: 'Comissão', tipo: 'data', padrao: true, dado: 'data_pgto', ordem: 'data_pgto' },
		liberacao: { rotulo: 'Liberação', grupo: 'Liberação', tipo: 'liberacao', padrao: true, dado: 'liberado', ordem: 'liberacao' },

		empresa: { rotulo: 'Empresa', grupo: 'Faturamento', tipo: 'numero', dado: 'filial', ordem: 'empresa' },
		cliente_fantasia: { rotulo: 'Cliente (nome fantasia)', grupo: 'Cliente', tipo: 'texto', dado: 'cliente_fantasia', ordem: 'cliente_fantasia' },
		cidade: { rotulo: 'Cidade/UF', grupo: 'Cliente', tipo: 'texto', dado: 'cidade_uf', ordem: 'cidade' },
		atacado_varejo: { rotulo: 'Atacado/varejo', grupo: 'Cliente', tipo: 'texto', sql: "CASE C.ATAC_VAREJO WHEN 'A' THEN 'Atacado' WHEN 'V' THEN 'Varejo' ELSE NULL END" },
		total_produtos: { rotulo: 'Total de produtos (c/ desc.)', grupo: 'Faturamento', tipo: 'moeda', dado: 'total_produtos', ordem: 'total_produtos' },
		total_servicos: { rotulo: 'Total de serviços (c/ desc.)', grupo: 'Faturamento', tipo: 'moeda', dado: 'total_servicos', ordem: 'total_servicos' },
		pedido: { rotulo: 'Pedido', grupo: 'Faturamento', tipo: 'numero', dado: 'pedido', ordem: 'pedido' },
		pgto_titulo: { rotulo: 'Pagamento do título', grupo: 'Título a receber', tipo: 'data', dado: 'pgto_titulo', ordem: 'pgto_titulo' },
		prazo_medio: { rotulo: 'Prazo médio', grupo: 'Faturamento', tipo: 'numero', dado: 'prazo_medio', ordem: 'prazo_medio' },
		get placa() { return { rotulo: 'Placa', grupo: 'Faturamento', tipo: 'texto', sql: `(SELECT CV.PLACA FROM ${PUB()}.cad_veic CV WHERE CV.CODIGO = N.VEICULO AND N.VEICULO > 0)` }; },
		get tipo_recebimento() { return { rotulo: 'Tipo de recebimento', grupo: 'Título a receber', tipo: 'texto', sql: `(SELECT TRIM(TR.NOME) FROM ${FIN()}.tip_rece TR WHERE TR.CODIGO = R.TIPO_RECEBIMENTO AND R.TIPO_RECEBIMENTO > 0)` }; },
		get centro_custo() { return { rotulo: 'Centro de custo do título', grupo: 'Título a receber', tipo: 'texto', sql: `(SELECT TRIM(CC.NOME) FROM ${PRI()}.centro_custo CC WHERE CC.CODIGO = R.DEPART AND R.DEPART > 0)` }; },
		get projeto() { return { rotulo: 'Projeto do título', grupo: 'Título a receber', tipo: 'texto', sql: `(SELECT TRIM(PJ.DESCRICAO) FROM ${PUB()}.projeto PJ WHERE PJ.ID_PROJETO = R.ID_PROJETO AND R.ID_PROJETO > 0)` }; },
		codigo: { rotulo: 'Código', grupo: 'Comissão', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Liberadas e ainda sem pagamento', definicao: { op: 'E', itens: [{ campo: 'liberada', operador: 'sim' }, { campo: 'paga', operador: 'nao' }] } },
	{ nome: 'Bloqueadas', definicao: { op: 'E', itens: [{ campo: 'liberada', operador: 'nao' }] } },
	{ nome: 'Devoluções', definicao: { op: 'E', itens: [{ campo: 'devolucao', operador: 'sim' }] } },
	{ nome: 'Liberadas à mão', definicao: { op: 'E', itens: [{ campo: 'tipo_liberacao', operador: 'em', valor: ['M'] }] } },
	{ nome: 'Faturamento ou título excluído', definicao: { op: 'E', itens: [{ campo: 'orfa', operador: 'sim' }] } },
];

/** Funções do usuário que mudam o que ele vê: { restritos (072.04), baseEfetiva (072.05), totalDesconto (072.07), outrosVendedores (072.02), itensRelatorio (072.06) }. Guardado no req. */
async function acessos(req) {
	if (req._acessosComissao) return req._acessosComissao;
	const [restritos, baseEfetiva, totalDesconto, outrosVendedores, itensRelatorio] = await Promise.all([
		helper.verificarPermissao('072.04', req.userId), helper.verificarPermissao('072.05', req.userId),
		helper.verificarPermissao('072.07', req.userId), helper.verificarPermissao('072.02', req.userId),
		helper.verificarPermissao('072.06', req.userId),
	]);
	req._acessosComissao = {
		restritos: !!restritos, baseEfetiva: !!baseEfetiva, totalDesconto: !!totalDesconto, outrosVendedores: !!outrosVendedores,
		// 072.06 Exibir produtos e serviços (relatório): itens de cada comissão no relatório em PDF
		itensRelatorio: !!itensRelatorio,
	};
	return req._acessosComissao;
}

/** Quem pode usar cada campo/coluna: os de `permissao` só com a função. */
async function permitido(req) {
	const a = await acessos(req);
	return (chave, c) => !c.permissao || (c.permissao === RESTRITOS ? a.restritos : c.permissao === '072.05' ? a.baseEfetiva : true);
}

/*
 * Empresas com o nome pelo parâmetro EXIBIR_NOME_FILIAL (R razão social, F fantasia, senão nome reduzido; vazio cai no
 * fantasia e na razão), como as outras telas do SAX Web. Usado no filtro "Empresa" e na prévia (o mesmo texto nos dois).
 * filial: só essa empresa. Devolve [{ valor, texto, nome }].
 */
async function empresasComNome(filial = null) {
	let coluna = 'NOME_REDUZ';
	try {
		const [p] = await consultar(`SELECT EXIBIR_NOME_FILIAL e FROM ${PRI()}.parametros LIMIT 1`);
		coluna = { R: 'RAZAO_SOCIAL', F: 'NOME_FANTASIA' }[String((p && p.e) || '').trim().toUpperCase()] || 'NOME_REDUZ';
	} catch (e) { /* sem o parâmetro: nome reduzido */ }
	const nome = `TRIM(COALESCE(NULLIF(TRIM(${coluna}), ''), NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(RAZAO_SOCIAL), ''), NOME_REDUZ))`;
	const lista = await consultar(`SELECT FILIAL valor, ${nome} nome FROM ${PRI()}.empresas ${filial === null ? '' : 'WHERE FILIAL = :filial'} ORDER BY FILIAL`,
		{ filial: Number(filial) || 0 });
	return lista.map((e) => ({ valor: e.valor, texto: `${e.valor} - ${e.nome || ''}`.trim(), nome: e.nome || '' }));
}

/** GET /comissao_gerenciador/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const liberadas = await filiais.permitidas(req);
		const [empresas, transacoes, tipos, centros, projetos] = await Promise.all([
			empresasComNome().then((l) => l.map(({ valor, texto }) => ({ valor, texto }))).catch(() => []),
			consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(MIN(NOME))) texto FROM ${PRI()}.transacoes WHERE TRIM(NOME) <> '' GROUP BY CODIGO ORDER BY CODIGO`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${FIN()}.tip_rece WHERE TRIM(NOME) <> '' ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM ${PRI()}.centro_custo WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`).catch(() => []),
			consultar(`SELECT ID_PROJETO valor, TRIM(DESCRICAO) texto FROM ${PUB()}.projeto WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`).catch(() => []),
		]);
		const opcoes = {
			// O filtro de empresa só oferece as liberadas ao usuário
			empresa: liberadas === null ? empresas : empresas.filter((e) => liberadas.includes(Number(e.valor))),
			transacao: transacoes, tipo_transacao: TIPOS_TRANSACAO, tipo_liberacao: TIPOS_LIBERACAO, tipo_recebimento: tipos,
			centro_custo: centros, projeto: projetos, cliente_uf: UFS.map((uf) => ({ valor: uf, texto: uf })), atacado_varejo: [{ valor: 'A', texto: 'Atacado' }, { valor: 'V', texto: 'Varejo' }],
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do gerenciador de comissões:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, acessos, catalogo, empresasComNome, SQL, FROM, RESTRITOS, TIPOS_TRANSACAO, TIPOS_LIBERACAO };
