const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Parâmetros > Empresas (GET /empresa/lista).
 * A listagem usa SQL próprio sobre principal.empresas (apelido "e"). Nenhum segredo (senhas, tokens, chaves de
 * integração, certificado) entra aqui: nem como campo de filtro nem como coluna.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const REGIMES = { S: 'Simples Nacional', SE: 'Simples Nacional (excesso de sublimite)', N: 'Regime normal' };
const ATIVIDADES = { D: 'Distribuidora', I: 'Indústria', O: 'O.N.G.', M: 'Órgão público municipal', E: 'Órgão público estadual', F: 'Órgão público federal', P: 'Prestadora de serviços', R: 'Revendedora', U: '(Outro)' };
const LUCROS = { P: 'Presumido', R: 'Real' };
const AMBIENTES = { 0: 'Produção', 1: 'Homologação' };

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const textoSql = (coluna) => `NULLIF(TRIM(${coluna}), '')`;
const AMBIENTE = () => `(SELECT n.AMBIENTE FROM ${P()}_principal.param_nfe n WHERE n.FILIAL = e.FILIAL ORDER BY n.CODIGO LIMIT 1)`;
const USUARIOS = () => `(SELECT COUNT(*) FROM ${P()}_principal.usuario_filial uf WHERE uf.LIG_ID_FILIAL = e.FILIAL)`;
const SERIES = () => `(SELECT COUNT(*) FROM ${P()}_principal.series s WHERE s.FILIAL = e.FILIAL)`;
const TRANSACOES = () => `(SELECT COUNT(*) FROM ${P()}_principal.transacoes t WHERE t.FILIAL = e.FILIAL)`;
const DIAS_CERTIFICADO = 'DATEDIFF(e.DATA_VENCIMENTO_CERTIFICADO, CURDATE())';

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'e.FILIAL' },
		razao_social: { rotulo: 'Razão social', grupo: 'Identificação', tipo: 'texto', sql: 'e.RAZAO_SOCIAL' },
		nome_fantasia: { rotulo: 'Nome fantasia', grupo: 'Identificação', tipo: 'texto', sql: 'e.NOME_FANTASIA' },
		nome_reduz: { rotulo: 'Nome reduzido', grupo: 'Identificação', tipo: 'texto', sql: 'e.NOME_REDUZ' },
		ativ_empr: { rotulo: 'Tipo da empresa', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'e.ATIV_EMPR' },
		situacao: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: "IF(e.SITUACAO = 'A' AND COALESCE(e.ATIVO, 'S') <> 'N', 'S', 'N')" },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: 'e.DATA_CADASTRO' },

		// Fiscal
		cnpj: { rotulo: 'CNPJ', grupo: 'Fiscal', tipo: 'texto', normalizar: 'documento', sql: "REPLACE(REPLACE(REPLACE(e.CNPJ, '.', ''), '/', ''), '-', '')" },
		inscricao: { rotulo: 'Inscrição estadual', grupo: 'Fiscal', tipo: 'texto', sql: 'e.INSCRICAO' },
		cmc: { rotulo: 'Inscrição municipal', grupo: 'Fiscal', tipo: 'texto', sql: 'e.CMC' },
		contrib: { rotulo: 'Contribuinte de ICMS', grupo: 'Fiscal', tipo: 'sn', sql: 'e.CONTRIB' },
		regime_tribut: { rotulo: 'Regime tributário', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: 'e.REGIME_TRIBUT' },
		regime_tribut_servico: { rotulo: 'Regime tributário (serviços)', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: 'e.REGIME_TRIBUT_SERVICO' },
		lucro: { rotulo: 'Lucro', grupo: 'Fiscal', tipo: 'lista', valorTexto: true, sql: 'e.LUCRO' },
		cnae: { rotulo: 'CNAE', grupo: 'Fiscal', tipo: 'texto', normalizar: 'digitos', sql: "REPLACE(REPLACE(e.CNAE, '-', ''), '/', '')" },
		suframa: { rotulo: 'SUFRAMA', grupo: 'Fiscal', tipo: 'texto', sql: 'e.SUFRAMA' },

		// Endereço e contato
		cidade: { rotulo: 'Cidade', grupo: 'Endereço e contato', tipo: 'texto', sql: 'e.CIDADE' },
		estado: { rotulo: 'UF', grupo: 'Endereço e contato', tipo: 'lista', valorTexto: true, sql: 'e.ESTADO' },
		bairro: { rotulo: 'Bairro', grupo: 'Endereço e contato', tipo: 'texto', sql: 'e.BAIRRO' },
		cep: { rotulo: 'CEP', grupo: 'Endereço e contato', tipo: 'texto', normalizar: 'digitos', sql: "REPLACE(e.CEP, '-', '')" },
		telefone: { rotulo: 'Telefone', grupo: 'Endereço e contato', tipo: 'texto', normalizar: 'digitos', sql: "REPLACE(REPLACE(REPLACE(REPLACE(e.TELEFONE, '(', ''), ')', ''), '-', ''), ' ', '')" },
		email: { rotulo: 'E-mail', grupo: 'Endereço e contato', tipo: 'texto', sql: 'e.EMAIL' },
		site: { rotulo: 'Site', grupo: 'Endereço e contato', tipo: 'texto', sql: 'e.SITE' },

		// Certificado e documentos
		vencimento_certificado: { rotulo: 'Vencimento do certificado', grupo: 'Certificado e documentos', tipo: 'data', sql: 'e.DATA_VENCIMENTO_CERTIFICADO' },
		dias_certificado: { rotulo: 'Dias para vencer o certificado', grupo: 'Certificado e documentos', tipo: 'numero', sql: DIAS_CERTIFICADO },
		avisa_certificado: { rotulo: 'Avisa o vencimento do certificado', grupo: 'Certificado e documentos', tipo: 'sn', sql: 'e.AVISA_VENCIMENTO_CERTIFICADO' },
		ambiente_nfe: { rotulo: 'Ambiente da NF-e', grupo: 'Certificado e documentos', tipo: 'lista', get sql() { return AMBIENTE(); } },
		series: { rotulo: 'Séries cadastradas', grupo: 'Certificado e documentos', tipo: 'numero', get sql() { return SERIES(); } },
		transacoes: { rotulo: 'Transações cadastradas', grupo: 'Certificado e documentos', tipo: 'numero', get sql() { return TRANSACOES(); } },

		// Contador e usuários
		nome_con: { rotulo: 'Contador', grupo: 'Contador e usuários', tipo: 'texto', sql: 'e.NOME_CON' },
		crc_con: { rotulo: 'CRC do contador', grupo: 'Contador e usuários', tipo: 'texto', sql: 'e.CRC_CON' },
		usuarios: { rotulo: 'Usuários liberados', grupo: 'Contador e usuários', tipo: 'numero', get sql() { return USUARIOS(); } },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): empresa (fantasia + razão), cnpj, cidade, situacao. */
function colunas() {
	return {
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', fixa: true, padrao: true, dado: 'nome_fantasia', ordem: 'nome' },
		cnpj: { rotulo: 'CNPJ', grupo: 'Fiscal', tipo: 'cnpj', padrao: true, dado: 'cnpj', ordem: 'cnpj' },
		cidade: { rotulo: 'Cidade', grupo: 'Endereço e contato', tipo: 'cidade', padrao: true, dado: 'cidade', ordem: 'cidade' },
		regime: { rotulo: 'Regime tributário', grupo: 'Fiscal', tipo: 'texto', padrao: true, dado: 'regime_texto', ordem: 'regime' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },

		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', dado: 'codigo', ordem: 'codigo' },
		nome_reduz: { rotulo: 'Nome reduzido', grupo: 'Identificação', tipo: 'texto', sql: textoSql('e.NOME_REDUZ') },
		atividade: { rotulo: 'Tipo da empresa', grupo: 'Identificação', tipo: 'texto', dado: 'atividade_texto', ordem: false },
		inscricao: { rotulo: 'Inscrição estadual', grupo: 'Fiscal', tipo: 'texto', sql: textoSql('e.INSCRICAO') },
		cmc: { rotulo: 'Inscrição municipal', grupo: 'Fiscal', tipo: 'texto', sql: textoSql('e.CMC') },
		cnae: { rotulo: 'CNAE', grupo: 'Fiscal', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(e.CNAE), ''), '0000-0/00')" },
		contrib: { rotulo: 'Contribuinte de ICMS', grupo: 'Fiscal', tipo: 'sn', sql: "IF(e.CONTRIB = 'S', 'S', 'N')" },
		telefone: { rotulo: 'Telefone', grupo: 'Endereço e contato', tipo: 'texto', dado: 'telefone', ordem: false },
		email: { rotulo: 'E-mail', grupo: 'Endereço e contato', tipo: 'texto', sql: textoSql('e.EMAIL') },
		bairro: { rotulo: 'Bairro', grupo: 'Endereço e contato', tipo: 'texto', sql: textoSql('e.BAIRRO') },
		cep: { rotulo: 'CEP', grupo: 'Endereço e contato', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(e.CEP), ''), '00000-000')" },
		vencimento_certificado: { rotulo: 'Vencimento do certificado', grupo: 'Certificado e documentos', tipo: 'data', sql: dataSql('e.DATA_VENCIMENTO_CERTIFICADO') },
		get ambiente_nfe() { return { rotulo: 'Ambiente da NF-e', grupo: 'Certificado e documentos', tipo: 'texto', sql: `ELT(${AMBIENTE()} + 1, 'Produção', 'Homologação')`, ordem: false }; },
		get series() { return { rotulo: 'Séries', grupo: 'Certificado e documentos', tipo: 'quantidade', sql: SERIES() }; },
		get transacoes() { return { rotulo: 'Transações', grupo: 'Certificado e documentos', tipo: 'quantidade', sql: TRANSACOES() }; },
		get usuarios() { return { rotulo: 'Usuários liberados', grupo: 'Contador e usuários', tipo: 'quantidade', sql: USUARIOS() }; },
		nome_con: { rotulo: 'Contador', grupo: 'Contador e usuários', tipo: 'texto', sql: textoSql('e.NOME_CON') },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', sql: dataSql('e.DATA_CADASTRO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Certificado vence em até 30 dias', definicao: { op: 'E', itens: [{ campo: 'dias_certificado', operador: 'menor_igual', valor: 30 }] } },
	{ nome: 'Certificado vencido', definicao: { op: 'E', itens: [{ campo: 'dias_certificado', operador: 'menor', valor: 0 }] } },
	{ nome: 'Simples Nacional', definicao: { op: 'E', itens: [{ campo: 'regime_tribut', operador: 'em', valor: ['S', 'SE'] }] } },
	{ nome: 'Sem usuário liberado', definicao: { op: 'E', itens: [{ campo: 'usuarios', operador: 'igual', valor: 0 }] } },
	{ nome: 'NF-e em homologação', definicao: { op: 'E', itens: [{ campo: 'ambiente_nfe', operador: 'em', valor: ['1'] }] } },
];

/** Todos os campos valem para quem consulta a tela (nenhum é restrito). */
async function permitido() {
	return () => true;
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor: String(valor), texto }));

/** GET /empresa/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			ativ_empr: doMapa(ATIVIDADES), regime_tribut: doMapa(REGIMES), regime_tribut_servico: doMapa(REGIMES),
			lucro: doMapa(LUCROS), estado: UFS.map((uf) => ({ valor: uf, texto: uf })), ambiente_nfe: doMapa(AMBIENTES),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de empresas:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, consultar, REGIMES, ATIVIDADES, LUCROS, AMBIENTES, UFS };
