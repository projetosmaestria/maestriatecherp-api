const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Contratos de locação (controllers/imobiliaria/locacao.js).
 * A listagem é SQL sobre principal.locacoes com o apelido "L". Os imóveis do contrato ficam em locacao_imoveis
 * (box 'B' ou sub-box antigo 'S'); as parcelas em locacao_parcelas (A aberta, P prévia, F faturada, C cancelada).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const publico = () => `${bancoEmpresa.prefixo()}_publico`;
const financeiro = () => `${bancoEmpresa.prefixo()}_financeiro`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const dataValida = (expr) => `(${expr} IS NOT NULL AND ${expr} > '1900-01-01')`;

const nomeImovel = "IF(li.TIPO_IMOVEL = 'S', (SELECT TRIM(s.IDENTIFICACAO) FROM box_subbox s WHERE s.ID_SUBBOX = li.LIG_ID_IMOVEL), (SELECT TRIM(b.NUMERO) FROM boxes b WHERE b.ID_BOX = li.LIG_ID_IMOVEL))";

// Expressões (o apelido da tabela principal é "L")
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = L.LIG_ID_FILIAL)",
	locatarioNome: () => `(SELECT TRIM(c.NOME) FROM ${publico()}.cad_clie c WHERE c.CODIGO = L.LIG_ID_LOCATARIO)`,
	locatarioFantasia: () => `(SELECT TRIM(c.APELIDO) FROM ${publico()}.cad_clie c WHERE c.CODIGO = L.LIG_ID_LOCATARIO)`,
	locatarioDocumento: () => `(SELECT TRIM(c.CPF) FROM ${publico()}.cad_clie c WHERE c.CODIGO = L.LIG_ID_LOCATARIO)`,
	cliente: (coluna) => `(SELECT TRIM(c.NOME) FROM ${publico()}.cad_clie c WHERE c.CODIGO = ${coluna})`,
	imoveis: () => `(SELECT GROUP_CONCAT(${nomeImovel} ORDER BY li.ID_CONTROLE SEPARATOR ', ') FROM locacao_imoveis li WHERE li.LIG_ID_LOCACAO = L.ID_LOCACAO)`,
	qtdImoveis: () => '(SELECT COUNT(*) FROM locacao_imoveis li WHERE li.LIG_ID_LOCACAO = L.ID_LOCACAO)',
	parcelas: (situacao) => `(SELECT COUNT(*) FROM locacao_parcelas p WHERE p.LIG_ID_LOCACAO = L.ID_LOCACAO AND p.SITUACAO ${situacao})`,
	valorAberto: () => "(SELECT COALESCE(SUM(p.VALOR), 0) FROM locacao_parcelas p WHERE p.LIG_ID_LOCACAO = L.ID_LOCACAO AND p.SITUACAO = 'A')",
	proximaVencimento: () => "(SELECT MIN(p.VENCIMENTO) FROM locacao_parcelas p WHERE p.LIG_ID_LOCACAO = L.ID_LOCACAO AND p.SITUACAO = 'A')",
	proximaValor: () => `(SELECT COALESCE(SUM(p.VALOR), 0) FROM locacao_parcelas p WHERE p.LIG_ID_LOCACAO = L.ID_LOCACAO AND p.SITUACAO = 'A'
		AND p.VENCIMENTO = (SELECT MIN(p2.VENCIMENTO) FROM locacao_parcelas p2 WHERE p2.LIG_ID_LOCACAO = L.ID_LOCACAO AND p2.SITUACAO = 'A'))`,
	descontos: () => '(SELECT COUNT(*) FROM locacao_descontos d WHERE d.LIG_ID_LOCACAO = L.ID_LOCACAO)',
	anexos: () => '(SELECT COUNT(*) FROM anexos_locacao x WHERE x.LIG_ID_LOCACAO = L.ID_LOCACAO)',
	luvasAbertas: () => "(SELECT COUNT(*) FROM locacao_luvas u WHERE u.LIG_ID_LOCACAO = L.ID_LOCACAO AND u.SITUACAO = 'A')",
	indice: () => `(SELECT TRIM(i.DESCRICAO) FROM ${financeiro()}.indice_financeiro i WHERE i.ID = L.LIG_ID_INDICE_FINANCEIRO)`,
	tipoRecebimento: () => `(SELECT TRIM(t.NOME) FROM ${financeiro()}.tip_rece t WHERE t.CODIGO = L.LIG_ID_TIPO_RECEBIMENTO)`,
	ativo: () => "IF(L.ATIVO = 'True', 'S', 'N')",
	cancelado: () => `IF(${dataValida('L.DATA_CANCELAMENTO')}, 'S', 'N')`,
	aprovado: () => `IF(${dataValida('L.DATA_APROVACAO')}, 'S', 'N')`,
	// Situação na grid: C (cancelado), I (inativo), A (ativo)
	situacao: () => `IF(${dataValida('L.DATA_CANCELAMENTO')}, 'C', IF(L.ATIVO = 'True', 'A', 'I'))`,
	diasParaVencer: () => 'DATEDIFF(L.DATA_VIGENCIA_FINAL, CURDATE())',
	// Dias desde o fim da vigência (0 enquanto não venceu ou sem fim de vigência) — Contratos de locação vencidos
	diasVencida: () => `IF(${dataValida('L.DATA_VIGENCIA_FINAL')} AND L.DATA_VIGENCIA_FINAL < CURDATE(), DATEDIFF(CURDATE(), L.DATA_VIGENCIA_FINAL), 0)`,
	// Último reajuste dos imóveis do contrato (gravado em locacao_imoveis pelo reajuste de aluguel)
	ultimoReajuste: () => `(SELECT MAX(li.DATA_ULTIMO_REAJUSTE) FROM locacao_imoveis li WHERE li.LIG_ID_LOCACAO = L.ID_LOCACAO AND ${dataValida('li.DATA_ULTIMO_REAJUSTE')})`,
};

/** Campos do filtro avançado. */
function campos() {
	return {
		numero: { rotulo: 'Número do contrato', grupo: 'Contrato', tipo: 'numero', sql: 'L.ID_LOCACAO' },
		filial: { rotulo: 'Empresa', grupo: 'Contrato', tipo: 'lista', sql: 'L.LIG_ID_FILIAL' },
		ativo: { rotulo: 'Ativo', grupo: 'Contrato', tipo: 'sn', sql: SQL.ativo() },
		cancelado: { rotulo: 'Cancelado', grupo: 'Contrato', tipo: 'sn', sql: SQL.cancelado() },
		data_cancelamento: { rotulo: 'Data do cancelamento', grupo: 'Contrato', tipo: 'data', sql: 'L.DATA_CANCELAMENTO' },
		aprovado: { rotulo: 'Aprovado', grupo: 'Contrato', tipo: 'sn', sql: SQL.aprovado() },
		data_aprovacao: { rotulo: 'Data da aprovação', grupo: 'Contrato', tipo: 'data', sql: 'L.DATA_APROVACAO' },
		data_duplicacao: { rotulo: 'Data da duplicação', grupo: 'Contrato', tipo: 'data', sql: 'L.DATA_DUPLICACAO' },
		locatario: { rotulo: 'Locatário (nome)', grupo: 'Pessoas', tipo: 'texto', sql: `COALESCE(${SQL.locatarioNome()}, '')` },
		locatario_codigo: { rotulo: 'Código do locatário', grupo: 'Pessoas', tipo: 'numero', sql: 'L.LIG_ID_LOCATARIO' },
		representante: { rotulo: 'Representante legal', grupo: 'Pessoas', tipo: 'texto', sql: `COALESCE(${SQL.cliente('L.LIG_ID_REPRESENTANTE')}, '')` },
		fiador1: { rotulo: 'Primeiro fiador', grupo: 'Pessoas', tipo: 'texto', sql: `COALESCE(${SQL.cliente('L.LIG_ID_FIADOR1')}, '')` },
		fiador2: { rotulo: 'Segundo fiador', grupo: 'Pessoas', tipo: 'texto', sql: `COALESCE(${SQL.cliente('L.LIG_ID_FIADOR2')}, '')` },
		sem_fiador: { rotulo: 'Sem fiador', grupo: 'Pessoas', tipo: 'sn', sql: "IF(COALESCE(L.LIG_ID_FIADOR1, 0) = 0 AND COALESCE(L.LIG_ID_FIADOR2, 0) = 0, 'S', 'N')" },
		vigencia_inicial: { rotulo: 'Início da vigência', grupo: 'Vigência', tipo: 'data', sql: 'L.DATA_VIGENCIA_INICIAL' },
		vigencia_final: { rotulo: 'Fim da vigência', grupo: 'Vigência', tipo: 'data', sql: 'L.DATA_VIGENCIA_FINAL' },
		dias_para_vencer: { rotulo: 'Dias para o fim da vigência', grupo: 'Vigência', tipo: 'numero', sql: SQL.diasParaVencer() },
		dias_vencida: { rotulo: 'Dias desde o fim da vigência (vencido há)', grupo: 'Vigência', tipo: 'numero', sql: SQL.diasVencida() },
		ultimo_reajuste: { rotulo: 'Data do último reajuste dos imóveis', grupo: 'Imóveis', tipo: 'data', sql: SQL.ultimoReajuste() },
		duracao: { rotulo: 'Duração (anos)', grupo: 'Vigência', tipo: 'numero', sql: 'L.DURACAO_CONTRATO' },
		imovel: { rotulo: 'Imóvel (identificação)', grupo: 'Imóveis', tipo: 'texto', sql: `COALESCE(${SQL.imoveis()}, '')` },
		qtd_imoveis: { rotulo: 'Quantidade de imóveis', grupo: 'Imóveis', tipo: 'numero', sql: SQL.qtdImoveis() },
		valor_total: { rotulo: 'Valor total da locação', grupo: 'Valores', tipo: 'numero', sql: 'L.TOTAL_LOCACAO' },
		valor_res_sperata: { rotulo: 'Valor da Res Sperata', grupo: 'Valores', tipo: 'numero', sql: 'L.VALOR_RES_SPERATA' },
		valor_multa: { rotulo: 'Valor da multa (12 meses)', grupo: 'Valores', tipo: 'numero', sql: 'COALESCE(L.VALOR_MULTA, 0)' },
		valor_minimo_fatur: { rotulo: 'Valor mínimo do faturamento da loja', grupo: 'Valores', tipo: 'numero', sql: 'COALESCE(L.VALOR_MINIMO_FATUR, 0)' },
		perc_fatur: { rotulo: '% sobre o faturamento da loja', grupo: 'Valores', tipo: 'numero', sql: 'COALESCE(L.PERC_FATUR, 0)' },
		dia_vencimento: { rotulo: 'Dia de vencimento', grupo: 'Parcelas', tipo: 'numero', sql: 'L.DIA_VENCIMENTO' },
		dia_fechamento: { rotulo: 'Dia de fechamento', grupo: 'Parcelas', tipo: 'numero', sql: 'L.DIA_FECHAMENTO' },
		parcelas_abertas: { rotulo: 'Parcelas em aberto', grupo: 'Parcelas', tipo: 'numero', sql: SQL.parcelas("= 'A'") },
		parcelas_faturadas: { rotulo: 'Parcelas faturadas', grupo: 'Parcelas', tipo: 'numero', sql: SQL.parcelas("= 'F'") },
		valor_aberto: { rotulo: 'Valor das parcelas em aberto', grupo: 'Parcelas', tipo: 'numero', sql: SQL.valorAberto() },
		calcular_13: { rotulo: 'Calcula 13º', grupo: 'Parcelas', tipo: 'sn', sql: "IF(L.CALCULAR_13_SALARIO = 'S', 'S', 'N')" },
		agrupar_boleto: { rotulo: 'Agrupar boleto', grupo: 'Parcelas', tipo: 'sn', sql: "IF(L.AGRUPAR_BOLETO = 'S', 'S', 'N')" },
		calcular_irrf: { rotulo: 'Calcula IRRF', grupo: 'Parcelas', tipo: 'sn', sql: "IF(L.CALCULAR_IRRF = 'S', 'S', 'N')" },
		indice: { rotulo: 'Índice de reajuste', grupo: 'Parcelas', tipo: 'texto', sql: `COALESCE(${SQL.indice()}, '')` },
		descontos: { rotulo: 'Quantidade de descontos', grupo: 'Outros', tipo: 'numero', sql: SQL.descontos() },
		luvas_abertas: { rotulo: 'Parcelas de Res Sperata em aberto', grupo: 'Outros', tipo: 'numero', sql: SQL.luvasAbertas() },
		anexos: { rotulo: 'Quantidade de anexos', grupo: 'Outros', tipo: 'numero', sql: SQL.anexos() },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'L.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'L.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): contrato (número + cadastro), locatario (nome +
 * fantasia/documento), imoveis, vigencia (período com selo de vencido/a vencer), situacao_locacao
 * (Ativo/Inativo/Cancelado), aprovacao (data ou "pendente"), proxima_parcela (vencimento + valor), empresa e contagem.
 */
function colunas() {
	return {
		contrato: { rotulo: 'Contrato', grupo: 'Contrato', tipo: 'contrato', fixa: true, padrao: true, dado: 'numero', ordem: 'numero' },
		locatario: { rotulo: 'Locatário', grupo: 'Pessoas', tipo: 'locatario', padrao: true, dado: 'locatario_nome', ordem: 'locatario' },
		imoveis: { rotulo: 'Imóveis', grupo: 'Imóveis', tipo: 'imoveis', padrao: true, dado: 'imoveis_texto', ordem: 'imoveis' },
		vigencia: { rotulo: 'Vigência', grupo: 'Vigência', tipo: 'vigencia', padrao: true, dado: 'vigencia_final', ordem: 'vigencia_final' },
		valor_total: { rotulo: 'Valor', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_total', ordem: 'valor_total' },
		proxima_parcela: { rotulo: 'Próxima parcela', grupo: 'Parcelas', tipo: 'proxima_parcela', padrao: true, dado: 'proxima_parcela_vencimento', ordem: 'proxima_parcela' },
		situacao: { rotulo: 'Situação', grupo: 'Contrato', tipo: 'situacao_locacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		data_aprovacao: { rotulo: 'Aprovação', grupo: 'Contrato', tipo: 'aprovacao', dado: 'data_aprovacao', ordem: 'data_aprovacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Contrato', tipo: 'empresa', dado: 'empresa_nome', ordem: 'filial' },
		dia_vencimento: { rotulo: 'Dia de vencimento', grupo: 'Parcelas', tipo: 'numero', dado: 'dia_vencimento', ordem: 'dia_vencimento' },
		vigencia_inicial: { rotulo: 'Início da vigência', grupo: 'Vigência', tipo: 'data', dado: 'vigencia_inicial', ordem: 'vigencia_inicial' },
		dias_vencida: { rotulo: 'Vencido há (dias)', grupo: 'Vigência', tipo: 'numero', sql: SQL.diasVencida() },
		ultimo_reajuste: { rotulo: 'Último reajuste', grupo: 'Imóveis', tipo: 'data', sql: dataSql(SQL.ultimoReajuste()) },
		duracao: { rotulo: 'Duração (anos)', grupo: 'Vigência', tipo: 'numero', sql: 'L.DURACAO_CONTRATO' },
		qtd_imoveis: { rotulo: 'Qtde. imóveis', grupo: 'Imóveis', tipo: 'contagem', sql: SQL.qtdImoveis() },
		parcelas_abertas: { rotulo: 'Parcelas em aberto', grupo: 'Parcelas', tipo: 'contagem', sql: SQL.parcelas("= 'A'") },
		parcelas_faturadas: { rotulo: 'Parcelas faturadas', grupo: 'Parcelas', tipo: 'contagem', sql: SQL.parcelas("= 'F'") },
		valor_aberto: { rotulo: 'Em aberto (R$)', grupo: 'Parcelas', tipo: 'moeda', sql: SQL.valorAberto() },
		dia_fechamento: { rotulo: 'Dia de fechamento', grupo: 'Parcelas', tipo: 'numero', sql: 'L.DIA_FECHAMENTO' },
		calcular_13: { rotulo: 'Calcula 13º', grupo: 'Parcelas', tipo: 'sn', sql: "IF(L.CALCULAR_13_SALARIO = 'S', 'S', 'N')" },
		indice: { rotulo: 'Índice de reajuste', grupo: 'Parcelas', tipo: 'texto', sql: `COALESCE(${SQL.indice()}, '')` },
		tipo_recebimento: { rotulo: 'Tipo de recebimento', grupo: 'Parcelas', tipo: 'texto', sql: `COALESCE(${SQL.tipoRecebimento()}, '')` },
		fiador1: { rotulo: 'Primeiro fiador', grupo: 'Pessoas', tipo: 'texto', sql: `COALESCE(${SQL.cliente('L.LIG_ID_FIADOR1')}, '')` },
		representante: { rotulo: 'Representante legal', grupo: 'Pessoas', tipo: 'texto', sql: `COALESCE(${SQL.cliente('L.LIG_ID_REPRESENTANTE')}, '')` },
		valor_res_sperata: { rotulo: 'Res Sperata', grupo: 'Valores', tipo: 'moeda', sql: 'L.VALOR_RES_SPERATA' },
		valor_multa: { rotulo: 'Multa (12 meses)', grupo: 'Valores', tipo: 'moeda', sql: 'COALESCE(L.VALOR_MULTA, 0)' },
		descontos: { rotulo: 'Descontos', grupo: 'Outros', tipo: 'contagem', sql: SQL.descontos() },
		anexos: { rotulo: 'Anexos', grupo: 'Outros', tipo: 'contagem', sql: SQL.anexos() },
		data_cancelamento: { rotulo: 'Cancelamento', grupo: 'Contrato', tipo: 'data', sql: dataSql('L.DATA_CANCELAMENTO') },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('L.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('L.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Ativos que vencem nos próximos 90 dias', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'dias_para_vencer', operador: 'entre', valor: [0, 90] }] } },
	{ nome: 'Ativos com a vigência vencida', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'dias_para_vencer', operador: 'menor', valor: 0 }] } },
	{ nome: 'Ativos sem aprovação', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'aprovado', operador: 'nao' }] } },
	{ nome: 'Ativos sem parcelas em aberto', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'parcelas_abertas', operador: 'igual', valor: 0 }] } },
	{ nome: 'Ativos sem fiador', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'sem_fiador', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 449.01). */
async function permitido() {
	return () => true;
}

/** Empresas liberadas ao usuário (Colaboradores > Liberação de filial), para o filtro e o formulário. */
async function empresasLiberadas(req) {
	const cond = await filiais.condicao(req, 'FILIAL');
	const linhas = await principal.query(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome
		FROM empresas WHERE COALESCE(ATIVO, 'S') <> 'N' ${cond} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
	return linhas.map((l) => ({ filial: Number(l.filial), nome: String(l.nome || '').trim() }));
}

/** GET /locacao/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await empresasLiberadas(req);
		const opcoes = { filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })) };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de contratos de locação:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

/*
 * Colunas de Imobiliária > Contratos de locação vencidos (mesma listagem, GET /locacao?situacao=A&vencida_ate=...):
 * o mesmo catálogo, com outro padrão inicial (o que a consulta do desktop mostra: contrato, locatário, imóveis,
 * vigência e há quantos dias venceu, último reajuste, valor e empresa).
 */
const PADRAO_VENCIDAS = ['contrato', 'locatario', 'imoveis', 'vigencia', 'dias_vencida', 'ultimo_reajuste', 'valor_total', 'empresa'];
function colunasVencidas() {
	const todas = colunas();
	const ordem = [...PADRAO_VENCIDAS, ...Object.keys(todas).filter((k) => !PADRAO_VENCIDAS.includes(k))];
	return Object.fromEntries(ordem.map((chave) => [chave, { ...todas[chave], padrao: PADRAO_VENCIDAS.includes(chave) }]));
}

module.exports = { campos, colunas, colunasVencidas, permitido, catalogo, empresasLiberadas, SQL, dataSql, dataValida, publico, financeiro, nomeImovel };
