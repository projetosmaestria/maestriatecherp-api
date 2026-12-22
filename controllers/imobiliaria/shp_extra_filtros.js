const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Shopping > Extras (controllers/imobiliaria/shp_extra.js). A listagem é SQL sobre
 * principal.shp_extras com o apelido "X", ligada a boxes "B", cad_serv "S", à locação ativa do box na empresa do extra
 * ("LL") com o locatário "C", e à nota "N" (cad_nf). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const { publico, dataSql, dataValida } = locacaoFiltros;

const nomeEmpresa = "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL))";

const TIPOS = { C: 'Condomínio', P: 'Publicidade', M: 'Individual' };
const SITUACOES = { A: 'Em aberto', O: 'Em ordem', F: 'Faturado' };

const SQL = {
	empresa: () => `(SELECT ${nomeEmpresa} FROM empresas e WHERE e.FILIAL = X.ID_FILIAL)`,
	box: () => "IF(X.TIPO_IMOVEL = 'S', (SELECT TRIM(sx.IDENTIFICACAO) FROM box_subbox sx WHERE sx.ID_SUBBOX = X.LIG_ID_IMOVEL), TRIM(B.NUMERO))",
	// Situação: F (já está numa nota), O (numa ordem ainda não faturada) ou A (em aberto)
	situacao: () => "IF(COALESCE(X.ID_FATUR, 0) > 0, 'F', IF(COALESCE(X.ID_ORDEMFATUR, 0) > 0, 'O', 'A'))",
	// O desktop tem dois códigos para a mesma coisa (I e M); só grava M
	tipo: () => "IF(X.TIPO_FATURAMENTO = 'I', 'M', X.TIPO_FATURAMENTO)",
	// Crédito abate
	saldo: () => "IF(X.DEB_CRE = 'C', -X.VALOR, X.VALOR)",
	semVencimento: () => `IF(${dataValida('X.VENCIMENTO')}, 'N', 'S')`,
	proprietario: () => `(SELECT TRIM(f.RAZAO_SOCIAL) FROM box_socios s JOIN ${publico()}.cad_forn f ON f.CODIGO = s.LIG_CODIGO_SOCIO
		WHERE s.LIG_ID_BOX = X.LIG_ID_IMOVEL AND X.TIPO_IMOVEL = 'B' AND s.PRINCIPAL = 'True' ORDER BY s.ID_CONTROLE LIMIT 1)`,
	proprietarioCodigo: () => `COALESCE((SELECT s.LIG_CODIGO_SOCIO FROM box_socios s
		WHERE s.LIG_ID_BOX = X.LIG_ID_IMOVEL AND X.TIPO_IMOVEL = 'B' AND s.PRINCIPAL = 'True' ORDER BY s.ID_CONTROLE LIMIT 1), 0)`,
	usuario: () => `(SELECT COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) FROM ${publico()}.cad_vend v WHERE v.CODIGO = X.ID_USUARIO)`,
	coeficiente: (coluna) => `COALESCE(B.${coluna}, 0)`,
};

/** O locatário é o da locação ativa do box NA EMPRESA DO EXTRA (boxes.ID_LOJA não serve: é o número da locação). */
const FROM = () => `shp_extras X LEFT JOIN boxes B ON B.ID_BOX = X.LIG_ID_IMOVEL AND X.TIPO_IMOVEL = 'B'
	LEFT JOIN ${publico()}.cad_serv S ON S.CODIGO = X.LIG_ID_SERVICO
	LEFT JOIN (SELECT sb.ID_BOX, sl.ID_FILIAL, MAX(sl.ID_LOCACAO) ID_LOCACAO FROM shp_locacoes_box sb JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO
		WHERE sl.ATIVO = 'S' GROUP BY sb.ID_BOX, sl.ID_FILIAL) LA ON LA.ID_BOX = B.ID_BOX AND LA.ID_FILIAL = X.ID_FILIAL
	LEFT JOIN shp_locacoes LL ON LL.ID_LOCACAO = LA.ID_LOCACAO
	LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = LL.ID_LOCATARIO
	LEFT JOIN cad_nf N ON N.CODIGO = X.ID_FATUR AND X.ID_FATUR > 0`;

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do extra', grupo: 'Extra', tipo: 'numero', sql: 'X.ID' },
		filial: { rotulo: 'Empresa', grupo: 'Extra', tipo: 'lista', sql: 'X.ID_FILIAL' },
		tipo: { rotulo: 'Tipo de cobrança', grupo: 'Extra', tipo: 'lista', valorTexto: true, sql: SQL.tipo() },
		credito: { rotulo: 'É crédito (abate)', grupo: 'Extra', tipo: 'sn', sql: "IF(X.DEB_CRE = 'C', 'S', 'N')" },
		valor: { rotulo: 'Valor', grupo: 'Extra', tipo: 'numero', sql: 'X.VALOR' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Extra', tipo: 'data', sql: 'X.VENCIMENTO' },
		sem_vencimento: { rotulo: 'Sem vencimento', grupo: 'Extra', tipo: 'sn', sql: SQL.semVencimento() },
		parcela: { rotulo: 'Parcela', grupo: 'Extra', tipo: 'numero', sql: 'X.PARCELA' },
		lote: { rotulo: 'Lote', grupo: 'Extra', tipo: 'numero', sql: 'COALESCE(X.ID_LOTE, 0)' },
		observacao: { rotulo: 'Observação', grupo: 'Extra', tipo: 'texto', sql: "COALESCE(X.OBSERVACAO, '')" },
		servico: { rotulo: 'Serviço', grupo: 'Serviço', tipo: 'texto', sql: "COALESCE(S.APLICACAO, '')" },
		servico_codigo: { rotulo: 'Código do serviço', grupo: 'Serviço', tipo: 'numero', sql: 'X.LIG_ID_SERVICO' },
		box: { rotulo: 'Box (identificação)', grupo: 'Box', tipo: 'texto', sql: `COALESCE(${SQL.box()}, '')` },
		box_codigo: { rotulo: 'Código do box', grupo: 'Box', tipo: 'numero', sql: 'X.LIG_ID_IMOVEL' },
		box_ativo: { rotulo: 'Box ativo', grupo: 'Box', tipo: 'sn', sql: "IF(B.ATIVO = 'True', 'S', 'N')" },
		proprietario: { rotulo: 'Proprietário principal', grupo: 'Box', tipo: 'texto', sql: `COALESCE(${SQL.proprietario()}, '')` },
		locatario: { rotulo: 'Locatário atual (nome ou fantasia)', grupo: 'Locatário', tipo: 'texto', sql: "CONCAT_WS(' ', COALESCE(C.NOME, ''), COALESCE(C.APELIDO, ''))" },
		locatario_codigo: { rotulo: 'Código do locatário atual', grupo: 'Locatário', tipo: 'numero', sql: 'COALESCE(LL.ID_LOCATARIO, 0)' },
		com_locacao: { rotulo: 'Box com locação ativa na empresa', grupo: 'Locatário', tipo: 'sn', sql: "IF(LL.ID_LOCACAO IS NULL, 'N', 'S')" },
		situacao: { rotulo: 'Situação', grupo: 'Faturamento', tipo: 'lista', valorTexto: true, sql: SQL.situacao() },
		nota: { rotulo: 'Número da nota', grupo: 'Faturamento', tipo: 'numero', sql: 'COALESCE(N.NUMERO_NF, 0)' },
		ordem: { rotulo: 'Ordem de faturamento', grupo: 'Faturamento', tipo: 'numero', sql: 'COALESCE(X.ID_ORDEMFATUR, 0)' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'X.DATA_CADASTRO' },
		usuario: { rotulo: 'Usuário que lançou', grupo: 'Datas', tipo: 'texto', sql: `COALESCE(${SQL.usuario()}, '')` },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, box, servico, valor_dc, tipo_extra, situacao_extra, vencimento, nota e empresa. */
function colunas() {
	return {
		vencimento: { rotulo: 'Vencimento', grupo: 'Extra', tipo: 'vencimento', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
		box: { rotulo: 'Box', grupo: 'Box', tipo: 'box', fixa: true, padrao: true, dado: 'box_nome', ordem: 'box' },
		servico: { rotulo: 'Serviço', grupo: 'Serviço', tipo: 'servico', padrao: true, dado: 'servico_nome', ordem: 'servico' },
		valor: { rotulo: 'Valor', grupo: 'Extra', tipo: 'valor_dc', padrao: true, dado: 'valor', ordem: 'valor' },
		tipo: { rotulo: 'Tipo', grupo: 'Extra', tipo: 'tipo_extra', padrao: true, dado: 'tipo', ordem: 'tipo' },
		empresa: { rotulo: 'Empresa', grupo: 'Extra', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		situacao: { rotulo: 'Situação', grupo: 'Faturamento', tipo: 'situacao_extra', padrao: true, dado: 'situacao', ordem: 'situacao' },
		codigo: { rotulo: 'Extra', grupo: 'Extra', tipo: 'codigo', dado: 'numero', ordem: 'codigo' },
		parcela: { rotulo: 'Parcela', grupo: 'Extra', tipo: 'numero', dado: 'parcela', ordem: 'parcela' },
		lote: { rotulo: 'Lote', grupo: 'Extra', tipo: 'numero', dado: 'lote', ordem: 'lote' },
		nota: { rotulo: 'Nota', grupo: 'Faturamento', tipo: 'nota', dado: 'nota', ordem: 'nota' },
		ordem: { rotulo: 'Ordem', grupo: 'Faturamento', tipo: 'numero', dado: 'ordem', ordem: 'ordem' },
		locatario: { rotulo: 'Locatário atual', grupo: 'Locatário', tipo: 'texto', sql: 'TRIM(C.NOME)' },
		locatario_codigo: { rotulo: 'Cód. locatário', grupo: 'Locatário', tipo: 'numero', sql: 'LL.ID_LOCATARIO' },
		proprietario: { rotulo: 'Proprietário', grupo: 'Box', tipo: 'texto', sql: SQL.proprietario() },
		box_ativo: { rotulo: 'Box ativo', grupo: 'Box', tipo: 'sn', sql: "IF(B.ATIVO = 'True', 'S', 'N')" },
		coef_condominio: { rotulo: 'Coef. condomínio', grupo: 'Box', tipo: 'coeficiente', sql: SQL.coeficiente('COEF_CONDOMINIO') },
		coef_publicidade: { rotulo: 'Coef. publicidade', grupo: 'Box', tipo: 'coeficiente', sql: SQL.coeficiente('COEF_PUBLICIDADE') },
		observacao: { rotulo: 'Observação', grupo: 'Extra', tipo: 'texto', sql: "COALESCE(X.OBSERVACAO, '')" },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('X.DATA_CADASTRO') },
		usuario: { rotulo: 'Usuário', grupo: 'Datas', tipo: 'texto', sql: SQL.usuario() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Em aberto sem vencimento, com valor', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'], rotulos: { A: SITUACOES.A } }, { campo: 'sem_vencimento', operador: 'sim' }, { campo: 'valor', operador: 'maior', valor: 0 }] } },
	{ nome: 'Créditos em aberto', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'], rotulos: { A: SITUACOES.A } }, { campo: 'credito', operador: 'sim' }] } },
	{ nome: 'Em aberto de box sem locação ativa', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'], rotulos: { A: SITUACOES.A } }, { campo: 'com_locacao', operador: 'nao' }] } },
	{ nome: 'Individuais em aberto', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'], rotulos: { A: SITUACOES.A } }, { campo: 'tipo', operador: 'em', valor: ['M'], rotulos: { M: TIPOS.M } }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 179.01). */
async function permitido() {
	return () => true;
}

/** GET /shp_extra/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const daLista = (itens) => Object.entries(itens).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			tipo: daLista(TIPOS),
			situacao: daLista(SITUACOES),
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos extras do Shopping:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL, FROM, TIPOS, SITUACOES, publico, dataSql, dataValida, empresasLiberadas: locacaoFiltros.empresasLiberadas };
