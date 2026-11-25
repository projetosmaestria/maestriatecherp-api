const { catalogoPublico } = require('../../utils/filtro_avancado');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Recibos > Consulta recibos do proprietário
 * (services/imobiliaria/recibo_proprietario.js; desktop: IMOBILIARIA/forms_consulta/u_consultaRecibosProprietario.pas).
 * Uma linha por título a pagar + ordem de repasse (principal.contrato_adm_ct_pagar, apelido "A"), com o título
 * (financeiro.ct_pagar "P"), a pré-nota da ligação ("PN", que dá o proprietário), a ordem ("O"), o proprietário
 * (publico.cad_forn "F") e o colaborador que emitiu o recibo (publico.cad_vend "V").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const publico = locacaoFiltros.publico;
const financeiro = locacaoFiltros.financeiro;
const dataSql = locacaoFiltros.dataSql;
const dataValida = locacaoFiltros.dataValida;

const TIPOS_LANCAMENTO = "('RA', 'RE', 'RF', 'RR')";
// Movimento definitivo de repasse da mesma ordem e da mesma pré-nota da ligação (consulta do desktop corrigida)
const temMovimento = (a) => `EXISTS (SELECT 1 FROM mvto_contrato_adm M WHERE M.LIG_ID_PRENOTA = ${a}.LIG_ID_PRENOTA
	AND M.LIG_ID_ORDEM_ADM = ${a}.LIG_ID_ORDEM_ADM AND M.DEFINITIVO = 'S' AND M.TIPO_LANCAMENTO IN ${TIPOS_LANCAMENTO})`;

const FROM = () => `contrato_adm_ct_pagar A
	JOIN ${financeiro()}.ct_pagar P ON P.CODIGO = A.LIG_CODIGO_CT_PAGAR
	JOIN prenota_servico PN ON PN.ID = A.LIG_ID_PRENOTA
	LEFT JOIN ordens_contrato_adm O ON O.ID_ORDEM = A.LIG_ID_ORDEM_ADM
	LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = PN.LIG_ID_PROPRIETARIO
	LEFT JOIN ${publico()}.cad_vend V ON V.CODIGO = A.ID_USUARIO_EMISSOR_RECIBO`;

/*
 * Condição base: ligação com pré-nota e movimento definitivo de repasse; o título aparece uma vez por ordem (se o mesmo
 * título tiver mais de uma ligação válida na ordem, vale a de menor ID_LIGACAO). O desktop usava DISTINCT sobre o
 * movimento e repetia o título por competência.
 */
const BASE = () => `A.LIG_ID_PRENOTA > 0 AND ${temMovimento('A')}
	AND NOT EXISTS (SELECT 1 FROM contrato_adm_ct_pagar A2 WHERE A2.LIG_CODIGO_CT_PAGAR = A.LIG_CODIGO_CT_PAGAR
		AND A2.LIG_ID_ORDEM_ADM = A.LIG_ID_ORDEM_ADM AND A2.LIG_ID_PRENOTA > 0 AND A2.ID_LIGACAO < A.ID_LIGACAO AND ${temMovimento('A2')})`;

const SITUACOES_ORDEM = { A: 'Em aberto', P: 'Prévia', F: 'Faturada', C: 'Cancelada' };
const TIPOS_PESSOA = { J: 'Jurídica', F: 'Física' };

// Expressões
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = P.FILIAL)",
	emitido: () => `IF(${dataValida('A.DATA_EMISSAO_RECIBO')}, 'S', 'N')`,
	enviado: () => `IF(${dataValida('A.DATA_ENVIO_EMAIL')}, 'S', 'N')`,
	pago: () => `IF(${dataValida('P.DATA_PGTO')}, 'S', 'N')`,
	mesReferencia: () => `IF(${dataValida('O.DATA_REFER_FATUR')}, DATE_FORMAT(O.DATA_REFER_FATUR, '%m/%Y'), '')`,
	// Competência (mês/ano) mais recente do movimento definitivo da ligação, como as colunas Mês/Ano do desktop
	competencia: () => `(SELECT CONCAT(LPAD(M.COMPETENCIA, 2, '0'), '/', M.EXERCICIO) FROM mvto_contrato_adm M WHERE M.LIG_ID_PRENOTA = A.LIG_ID_PRENOTA
		AND M.LIG_ID_ORDEM_ADM = A.LIG_ID_ORDEM_ADM AND M.DEFINITIVO = 'S' AND M.TIPO_LANCAMENTO IN ${TIPOS_LANCAMENTO} AND M.EXERCICIO > 0
		ORDER BY M.EXERCICIO DESC, M.COMPETENCIA DESC LIMIT 1)`,
	documentoDigitos: () => "REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(F.CNPJ, ''), '.', ''), '/', ''), '-', ''), ' ', '')",
};

/** Campos do filtro avançado. */
function campos() {
	return {
		proprietario: {
			rotulo: 'Proprietário', grupo: 'Proprietário', tipo: 'lista', sql: 'PN.LIG_ID_PROPRIETARIO',
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar proprietário' },
		},
		proprietario_nome: { rotulo: 'Proprietário (razão social ou fantasia)', grupo: 'Proprietário', tipo: 'texto', sql: "CONCAT_WS(' ', COALESCE(F.RAZAO_SOCIAL, ''), COALESCE(F.NOME_FANTASIA, ''))" },
		proprietario_documento: { rotulo: 'CPF/CNPJ do proprietário', grupo: 'Proprietário', tipo: 'texto', sql: "COALESCE(F.CNPJ, '')" },
		tipo_pessoa: { rotulo: 'Tipo de pessoa', grupo: 'Proprietário', tipo: 'lista', valorTexto: true, sql: "COALESCE(F.FIS_JUR, '')" },
		email: { rotulo: 'E-mail do proprietário', grupo: 'Proprietário', tipo: 'texto', sql: "COALESCE(F.EMAIL, '')" },
		filial: { rotulo: 'Empresa', grupo: 'Título', tipo: 'lista', sql: 'P.FILIAL' },
		titulo: { rotulo: 'Código do título a pagar', grupo: 'Título', tipo: 'numero', sql: 'P.CODIGO' },
		documento: { rotulo: 'Documento do título', grupo: 'Título', tipo: 'texto', sql: "COALESCE(P.DOCUMENTO, '')" },
		valor: { rotulo: 'Valor do título', grupo: 'Título', tipo: 'numero', sql: 'COALESCE(P.VALOR, 0)' },
		vencimento: { rotulo: 'Vencimento do título', grupo: 'Título', tipo: 'data', sql: 'P.VENCIMENTO' },
		pago: { rotulo: 'Título pago', grupo: 'Título', tipo: 'sn', sql: SQL.pago() },
		data_pagamento: { rotulo: 'Data do pagamento do título', grupo: 'Título', tipo: 'data', sql: 'P.DATA_PGTO' },
		ordem: { rotulo: 'Número da ordem de repasse', grupo: 'Ordem', tipo: 'numero', sql: 'A.LIG_ID_ORDEM_ADM' },
		ordem_descricao: { rotulo: 'Descrição da ordem', grupo: 'Ordem', tipo: 'texto', sql: "COALESCE(O.DESCRICAO, '')" },
		situacao_ordem: { rotulo: 'Situação da ordem', grupo: 'Ordem', tipo: 'lista', valorTexto: true, sql: "COALESCE(O.SITUACAO, 'A')" },
		mes_referencia: { rotulo: 'Mês de referência da ordem (último dia)', grupo: 'Ordem', tipo: 'data', sql: 'O.DATA_REFER_FATUR' },
		emitido: { rotulo: 'Recibo emitido', grupo: 'Recibo', tipo: 'sn', sql: SQL.emitido() },
		data_emissao: { rotulo: 'Data da emissão do recibo', grupo: 'Recibo', tipo: 'data', sql: 'A.DATA_EMISSAO_RECIBO' },
		usuario_emissor: { rotulo: 'Usuário emissor (nome)', grupo: 'Recibo', tipo: 'texto', sql: "COALESCE(V.NOME, '')" },
		email_enviado: { rotulo: 'Recibo enviado por e-mail', grupo: 'Recibo', tipo: 'sn', sql: SQL.enviado() },
		data_envio: { rotulo: 'Data do envio do e-mail', grupo: 'Recibo', tipo: 'data', sql: 'A.DATA_ENVIO_EMAIL' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): proprietario (nome + documento), ordem_recibo
 * (ordem + mês), empresa, titulo (documento + código), emissao (selo emitido/não emitido + usuário) e envio_email (selo).
 */
function colunas() {
	return {
		proprietario: { rotulo: 'Proprietário', grupo: 'Proprietário', tipo: 'proprietario', fixa: true, padrao: true, dado: 'proprietario_nome', ordem: 'proprietario' },
		ordem: { rotulo: 'Ordem / mês', grupo: 'Ordem', tipo: 'ordem_recibo', padrao: true, dado: 'ordem', ordem: 'ordem' },
		documento: { rotulo: 'Título', grupo: 'Título', tipo: 'titulo', padrao: true, dado: 'documento', ordem: 'documento' },
		valor: { rotulo: 'Valor', grupo: 'Título', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		emissao: { rotulo: 'Recibo', grupo: 'Recibo', tipo: 'emissao', padrao: true, dado: 'data_emissao_recibo', ordem: 'data_emissao_recibo' },
		envio_email: { rotulo: 'E-mail', grupo: 'Recibo', tipo: 'envio_email', padrao: true, dado: 'data_envio_email', ordem: 'data_envio_email' },
		empresa: { rotulo: 'Empresa', grupo: 'Título', tipo: 'empresa', dado: 'empresa_nome', ordem: 'filial' },
		proprietario_documento: { rotulo: 'CPF/CNPJ', grupo: 'Proprietário', tipo: 'texto', dado: 'proprietario_documento', ordem: false },
		tipo_pessoa: { rotulo: 'Tipo de pessoa', grupo: 'Proprietário', tipo: 'texto', dado: 'tipo_pessoa_nome', ordem: false },
		email: { rotulo: 'E-mail do proprietário', grupo: 'Proprietário', tipo: 'texto', dado: 'proprietario_email', ordem: false },
		ordem_descricao: { rotulo: 'Descrição da ordem', grupo: 'Ordem', tipo: 'texto', dado: 'ordem_descricao', ordem: 'ordem_descricao' },
		mes_referencia: { rotulo: 'Mês de referência', grupo: 'Ordem', tipo: 'texto', dado: 'mes_referencia', ordem: 'mes_referencia' },
		situacao_ordem: { rotulo: 'Situação da ordem', grupo: 'Ordem', tipo: 'texto', dado: 'ordem_situacao_nome', ordem: false },
		competencia: { rotulo: 'Competência do movimento', grupo: 'Ordem', tipo: 'texto', sql: SQL.competencia() },
		titulo: { rotulo: 'Cód. pagar', grupo: 'Título', tipo: 'numero', dado: 'titulo', ordem: 'titulo' },
		vencimento: { rotulo: 'Vencimento', grupo: 'Título', tipo: 'data', dado: 'vencimento', ordem: 'vencimento' },
		pago: { rotulo: 'Título pago', grupo: 'Título', tipo: 'sn', dado: 'pago', ordem: false },
		data_pagamento: { rotulo: 'Pagamento do título', grupo: 'Título', tipo: 'data', dado: 'data_pagamento', ordem: 'data_pagamento' },
		historico: { rotulo: 'Histórico do título', grupo: 'Título', tipo: 'texto', sql: "TRIM(COALESCE(P.HISTORICO, ''))" },
		data_emissao: { rotulo: 'Emissão do recibo', grupo: 'Recibo', tipo: 'data', dado: 'data_emissao_recibo', ordem: 'data_emissao_recibo' },
		usuario_emissor: { rotulo: 'Usuário emissor', grupo: 'Recibo', tipo: 'texto', dado: 'usuario_emissor_nome', ordem: 'usuario_emissor' },
		data_envio: { rotulo: 'Envio do e-mail', grupo: 'Recibo', tipo: 'data', dado: 'data_envio_email', ordem: 'data_envio_email' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Emitidos e não enviados por e-mail', definicao: { op: 'E', itens: [{ campo: 'emitido', operador: 'sim' }, { campo: 'email_enviado', operador: 'nao' }] } },
	{ nome: 'Proprietário sem e-mail', definicao: { op: 'E', itens: [{ campo: 'email', operador: 'vazio' }] } },
	{ nome: 'Títulos ainda não pagos', definicao: { op: 'E', itens: [{ campo: 'pago', operador: 'nao' }] } },
	{ nome: 'Pessoa física', definicao: { op: 'E', itens: [{ campo: 'tipo_pessoa', operador: 'em', valor: ['F'] }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 457.01). */
async function permitido() {
	return () => true;
}

/** GET /recibo_proprietario/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await locacaoFiltros.empresasLiberadas(req);
		const lista = (objeto) => Object.entries(objeto).map(([valor, texto]) => ({ valor, texto }));
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			situacao_ordem: lista(SITUACOES_ORDEM),
			tipo_pessoa: lista(TIPOS_PESSOA),
		};
		const itens = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: itens, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos recibos do proprietário:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, SQL, FROM, BASE, SITUACOES_ORDEM, TIPOS_PESSOA, TIPOS_LANCAMENTO, publico, financeiro, dataSql, dataValida,
	empresasLiberadas: locacaoFiltros.empresasLiberadas,
};
