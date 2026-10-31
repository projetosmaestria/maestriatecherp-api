const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Clientes (services/geral/cliente.js).
 * A listagem usa o Sequelize sobre cad_clie (apelido "cad_clie"); as subconsultas usam cad_clie.CODIGO.
 * A carteira do vendedor (001.18) continua sendo aplicada pela listagem. Primeira e última compra vêm do próprio
 * cadastro (o SAX desktop as atualiza ao faturar). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

const PESSOAS = { J: 'Jurídica', F: 'Física' };
const ATIVIDADES = {
	D: 'Distribuidora', I: 'Indústria', R: 'Revendedora', P: 'Prestadora de serviços', O: 'O.N.G.',
	M: 'Órgão público municipal', E: 'Órgão público estadual', F: 'Órgão público federal', U: 'Outro',
};
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const casos = (coluna, mapa) => `CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE NULL END`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const textoSql = (coluna) => `NULLIF(TRIM(${coluna}), '')`;
const digitos = (coluna) => `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${coluna}, '(', ''), ')', ''), '-', ''), ' ', ''), '.', '')`;

// Títulos em aberto do cliente (sem os agrupados em outro título)
const EM_ABERTO = "(cr.DATA_PGTO IS NULL OR cr.DATA_PGTO <= '1900-01-01') AND IFNULL(cr.AGRUP_DESTINO, 0) = 0";
const A_RECEBER = () => `(SELECT COALESCE(SUM(cr.VALOR), 0) FROM ${FIN()}.ct_receb cr WHERE cr.CLIENTE = cad_clie.CODIGO AND ${EM_ABERTO})`;
const VENCIDO = () => `(SELECT COALESCE(SUM(cr.VALOR), 0) FROM ${FIN()}.ct_receb cr WHERE cr.CLIENTE = cad_clie.CODIGO AND ${EM_ABERTO} AND cr.VENCIMENTO < CURDATE())`;
const descricaoCrm = (tabela, coluna) => `(SELECT TRIM(x.descricao) FROM ${P()}_principal.${tabela} x WHERE x.id = ${coluna} AND ${coluna} > 0)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_clie.CODIGO' },
		nome: { rotulo: 'Razão social / nome', grupo: 'Identificação', tipo: 'texto', sql: 'cad_clie.NOME' },
		apelido: { rotulo: 'Nome fantasia / apelido', grupo: 'Identificação', tipo: 'texto', sql: 'cad_clie.APELIDO' },
		tipo: { rotulo: 'Pessoa', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'cad_clie.FIS_JUR' },
		doc: { rotulo: 'CPF/CNPJ', grupo: 'Identificação', tipo: 'texto', normalizar: 'digitos', sql: "REPLACE(REPLACE(REPLACE(cad_clie.CPF, '.', ''), '/', ''), '-', '')" },
		rg: { rotulo: 'IE / RG', grupo: 'Identificação', tipo: 'texto', sql: 'cad_clie.RG' },
		ativ_empr: { rotulo: 'Atividade', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'cad_clie.ATIV_EMPR' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: 'cad_clie.ATIVO' },
		bloqueado: { rotulo: 'Bloqueado', grupo: 'Identificação', tipo: 'sn', sql: "IF(cad_clie.BLOQUEADO = 'S', 'S', 'N')" },
		contrib: { rotulo: 'Contribuinte de ICMS', grupo: 'Identificação', tipo: 'sn', sql: 'cad_clie.CONTRIB' },
		consumidor_final: { rotulo: 'Consumidor final', grupo: 'Identificação', tipo: 'sn', sql: "IF(cad_clie.CONSUMIDOR_FINAL = 'S', 'S', 'N')" },

		// Contato e endereço
		telefone: { rotulo: 'Telefone', grupo: 'Contato e endereço', tipo: 'texto', normalizar: 'digitos', sql: `CONCAT_WS(' ', ${digitos('cad_clie.TELEFONE_COM')}, ${digitos('cad_clie.TELEFONE_RES')})` },
		celular: { rotulo: 'Celular', grupo: 'Contato e endereço', tipo: 'texto', normalizar: 'digitos', sql: digitos('cad_clie.CELULAR') },
		email: { rotulo: 'E-mail', grupo: 'Contato e endereço', tipo: 'texto', sql: 'cad_clie.EMAIL' },
		email_fiscal: { rotulo: 'E-mail fiscal', grupo: 'Contato e endereço', tipo: 'texto', sql: 'cad_clie.EMAIL_FISCAL' },
		cidade: { rotulo: 'Cidade', grupo: 'Contato e endereço', tipo: 'texto', sql: 'cad_clie.CIDADE' },
		estado: { rotulo: 'UF', grupo: 'Contato e endereço', tipo: 'lista', valorTexto: true, sql: 'cad_clie.ESTADO' },
		bairro: { rotulo: 'Bairro', grupo: 'Contato e endereço', tipo: 'texto', sql: 'cad_clie.BAIRRO' },
		cep: { rotulo: 'CEP', grupo: 'Contato e endereço', tipo: 'texto', normalizar: 'digitos', sql: "REPLACE(cad_clie.CEP, '-', '')" },

		// Comercial (o desktop grava 0 para "sem vínculo")
		vendedor: { rotulo: 'Vendedor', grupo: 'Comercial', tipo: 'lista', sql: 'cad_clie.VENDEDOR', semValor: '(cad_clie.VENDEDOR = 0)' },
		rede_grupo: { rotulo: 'Rede/grupo', grupo: 'Comercial', tipo: 'lista', sql: 'cad_clie.REDE_GRUPO', semValor: '(cad_clie.REDE_GRUPO = 0)' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Comercial', tipo: 'lista', sql: 'cad_clie.TRANSPORTADORA', semValor: '(cad_clie.TRANSPORTADORA = 0)', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar transportadora' } },
		forma_pagamento: { rotulo: 'Forma de pagamento padrão', grupo: 'Comercial', tipo: 'lista', sql: 'cad_clie.FORMA_PAGAMENTO_PADRAO_ID', semValor: '(COALESCE(cad_clie.FORMA_PAGAMENTO_PADRAO_ID, 0) = 0)' },
		midia: { rotulo: 'Mídia (CRM)', grupo: 'Comercial', tipo: 'lista', sql: 'cad_clie.MIDIA_CRM_ID', semValor: '(COALESCE(cad_clie.MIDIA_CRM_ID, 0) = 0)' },
		campanha: { rotulo: 'Campanha (CRM)', grupo: 'Comercial', tipo: 'lista', sql: 'cad_clie.CAMPANHA_CRM_ID', semValor: '(COALESCE(cad_clie.CAMPANHA_CRM_ID, 0) = 0)' },
		evento: { rotulo: 'Evento (CRM)', grupo: 'Comercial', tipo: 'lista', sql: 'cad_clie.EVENTO_CRM_ID', semValor: '(COALESCE(cad_clie.EVENTO_CRM_ID, 0) = 0)' },

		// Compras e financeiro
		primeira_compra: { rotulo: 'Primeira compra', grupo: 'Compras e financeiro', tipo: 'data', sql: 'cad_clie.PRIMEIRA_COMPRA' },
		ultima_compra: { rotulo: 'Última compra', grupo: 'Compras e financeiro', tipo: 'data', sql: 'cad_clie.ULTIMA_COMPRA' },
		valor_ult_compra: { rotulo: 'Valor da última compra', grupo: 'Compras e financeiro', tipo: 'numero', unidade: 'R$', sql: 'cad_clie.VALOR_ULT_COMPRA' },
		a_receber: { rotulo: 'A receber em aberto', grupo: 'Compras e financeiro', tipo: 'numero', unidade: 'R$', get sql() { return A_RECEBER(); } },
		vencido: { rotulo: 'Vencido em aberto', grupo: 'Compras e financeiro', tipo: 'numero', unidade: 'R$', get sql() { return VENCIDO(); } },

		// Datas e observações
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas e observações', tipo: 'data', sql: 'cad_clie.DATA_CADASTRO' },
		data_nasc: { rotulo: 'Data de nascimento / fundação', grupo: 'Datas e observações', tipo: 'data', sql: 'cad_clie.DATA_NASC' },
		observacoes: { rotulo: 'Observações', grupo: 'Datas e observações', tipo: 'texto', sql: 'cad_clie.OBSERVACOES' },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front): cliente,
 * documento, cidade, telefone e situacao.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		cliente: { rotulo: 'Cliente', grupo: 'Identificação', tipo: 'cliente', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		doc: { rotulo: 'CPF/CNPJ', grupo: 'Identificação', tipo: 'documento', padrao: true, dado: 'doc', ordem: 'doc' },
		cidade: { rotulo: 'Cidade/UF', grupo: 'Contato e endereço', tipo: 'cidade', padrao: true, dado: 'cidade', ordem: 'cidade' },
		telefone: { rotulo: 'Telefone', grupo: 'Contato e endereço', tipo: 'telefone', padrao: true, dado: 'telefone', ordem: false },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		vendedor: { rotulo: 'Vendedor', grupo: 'Comercial', tipo: 'texto', dado: 'vendedor_nome', ordem: 'vendedor_id' },
		rede_grupo: { rotulo: 'Rede/grupo', grupo: 'Comercial', tipo: 'texto', dado: 'rede_grupo_nome', ordem: false },
		rg: { rotulo: 'IE / RG', grupo: 'Identificação', tipo: 'texto', dado: 'rg', ordem: false },
		ativ_empr: { rotulo: 'Atividade', grupo: 'Identificação', tipo: 'texto', sql: casos('cad_clie.ATIV_EMPR', ATIVIDADES) },
		bloqueado: { rotulo: 'Bloqueado', grupo: 'Identificação', tipo: 'sn', sql: "IF(cad_clie.BLOQUEADO = 'S', 'S', 'N')" },
		celular: { rotulo: 'Celular', grupo: 'Contato e endereço', tipo: 'telefone', dado: 'celular', ordem: false },
		email: { rotulo: 'E-mail', grupo: 'Contato e endereço', tipo: 'texto', dado: 'email', ordem: false },
		endereco: { rotulo: 'Endereço', grupo: 'Contato e endereço', tipo: 'texto', sql: `NULLIF(CONCAT_WS(', ', ${textoSql('cad_clie.ENDERECO')}, ${textoSql('cad_clie.NUMERO')}, ${textoSql('cad_clie.COMPLEMENTO')}), '')` },
		bairro: { rotulo: 'Bairro', grupo: 'Contato e endereço', tipo: 'texto', dado: 'bairro', ordem: false },
		cep: { rotulo: 'CEP', grupo: 'Contato e endereço', tipo: 'texto', dado: 'cep', ordem: false },
		transportadora: { rotulo: 'Transportadora', grupo: 'Comercial', tipo: 'texto', sql: `(SELECT COALESCE(NULLIF(TRIM(t.NOME_FANTASIA), ''), TRIM(t.RAZAO_SOCIAL)) FROM cad_forn t WHERE t.CODIGO = cad_clie.TRANSPORTADORA AND cad_clie.TRANSPORTADORA > 0)` },
		forma_pagamento: { rotulo: 'Forma de pagamento padrão', grupo: 'Comercial', tipo: 'texto', sql: '(SELECT TRIM(fp.DESCRICAO) FROM cad_fpgt fp WHERE fp.CODIGO = cad_clie.FORMA_PAGAMENTO_PADRAO_ID AND cad_clie.FORMA_PAGAMENTO_PADRAO_ID > 0)' },
		get midia() { return { rotulo: 'Mídia (CRM)', grupo: 'Comercial', tipo: 'texto', sql: descricaoCrm('crm_midias', 'cad_clie.MIDIA_CRM_ID') }; },
		get campanha() { return { rotulo: 'Campanha (CRM)', grupo: 'Comercial', tipo: 'texto', sql: descricaoCrm('crm_campanhas', 'cad_clie.CAMPANHA_CRM_ID') }; },
		primeira_compra: { rotulo: 'Primeira compra', grupo: 'Compras e financeiro', tipo: 'data', sql: dataSql('cad_clie.PRIMEIRA_COMPRA') },
		ultima_compra: { rotulo: 'Última compra', grupo: 'Compras e financeiro', tipo: 'data', sql: dataSql('cad_clie.ULTIMA_COMPRA') },
		valor_ult_compra: { rotulo: 'Valor da última compra', grupo: 'Compras e financeiro', tipo: 'moeda', sql: 'NULLIF(cad_clie.VALOR_ULT_COMPRA, 0)' },
		get a_receber() { return { rotulo: 'A receber em aberto', grupo: 'Compras e financeiro', tipo: 'moeda', sql: A_RECEBER() }; },
		get vencido() { return { rotulo: 'Vencido em aberto', grupo: 'Compras e financeiro', tipo: 'moeda', sql: VENCIDO() }; },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas e observações', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_nasc: { rotulo: 'Nascimento / fundação', grupo: 'Datas e observações', tipo: 'data', sql: dataSql('cad_clie.DATA_NASC') },
		observacoes: { rotulo: 'Observações', grupo: 'Datas e observações', tipo: 'texto', sql: `NULLIF(TRIM(CAST(LEFT(cad_clie.OBSERVACOES, 200) AS CHAR)), '')`, ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem compra há mais de 180 dias', definicao: { op: 'E', itens: [{ campo: 'ultima_compra', operador: 'mais_de_dias', valor: 180 }] } },
	{ nome: 'Nunca comprou', definicao: { op: 'E', itens: [{ campo: 'ultima_compra', operador: 'vazio' }] } },
	{ nome: 'Com títulos vencidos', definicao: { op: 'E', itens: [{ campo: 'vencido', operador: 'maior', valor: 0 }] } },
	{ nome: 'Bloqueados', definicao: { op: 'E', itens: [{ campo: 'bloqueado', operador: 'sim' }] } },
	{ nome: 'Sem e-mail', definicao: { op: 'E', itens: [{ campo: 'email', operador: 'vazio' }] } },
	{ nome: 'Sem vendedor', definicao: { op: 'E', itens: [{ campo: 'vendedor', operador: 'vazio' }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela (a carteira do vendedor é aplicada pela listagem). */
async function permitido() {
	return () => true;
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /cliente/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const pub = `${P()}_publico`;
		const crm = (tabela) => consultar(`SELECT id valor, IF(COALESCE(ativo, 1) = 0, CONCAT(TRIM(descricao), ' (inativo)'), TRIM(descricao)) texto
			FROM ${P()}_principal.${tabela} WHERE TRIM(descricao) <> '' ORDER BY COALESCE(ativo, 1) = 0, descricao`).catch(() => []);
		const [vendedores, redes, formas, midias, campanhas, eventos] = await Promise.all([
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)), ' (inativo)'), COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME))) texto
				FROM ${pub}.cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM ${pub}.redes_grupos WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto FROM ${pub}.cad_fpgt ORDER BY ATIVO = 'N', DESCRICAO`).catch(() => []),
			crm('crm_midias'), crm('crm_campanhas'), crm('crm_eventos'),
		]);
		const opcoes = {
			tipo: doMapa(PESSOAS), ativ_empr: doMapa(ATIVIDADES), estado: UFS.map((uf) => ({ valor: uf, texto: uf })),
			vendedor: vendedores, rede_grupo: redes, forma_pagamento: formas, midia: midias, campanha: campanhas, evento: eventos,
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de clientes:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
