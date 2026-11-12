const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid das localidades. A listagem é SQL direto sobre publico.municipios
 * (apelido "m") com publico.estados ("e"). `distancia` diz se o banco tem a coluna DISTANCIA_KM (os mais antigos não
 * têm). O uso (clientes, fornecedores...) não vira coluna: as colunas de IBGE dessas tabelas não têm índice.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const FROM = () => `FROM ${PUB()}.municipios m LEFT JOIN ${PUB()}.estados e ON e.CODIGO = m.UF`;

/** Campos do filtro avançado. */
function campos({ distancia = true } = {}) {
	return {
		ibge: { rotulo: 'Código IBGE', grupo: 'Localidade', tipo: 'texto', sql: 'm.CODIGO_IBGE' },
		nome: { rotulo: 'Nome', grupo: 'Localidade', tipo: 'texto', sql: 'm.NOME' },
		uf: { rotulo: 'Estado', grupo: 'Localidade', tipo: 'lista', valorTexto: true, sql: 'e.SIGLA' },
		capital: { rotulo: 'Capital', grupo: 'Localidade', tipo: 'sn', sql: "IF(m.CAPITAL_INTERIOR = 'CAPITAL', 'S', 'N')" },
		...(distancia ? { distancia_km: { rotulo: 'Distância (km)', grupo: 'Localidade', tipo: 'numero', sql: 'IFNULL(m.DISTANCIA_KM, 0)' } } : {}),
		ibge_valido: { rotulo: 'Código IBGE no formato certo', grupo: 'Conferência', tipo: 'sn', ajuda: '7 dígitos começando pelo código do estado.',
			sql: "IF(m.CODIGO_IBGE REGEXP '^[0-9]{7}$' AND (LEFT(m.CODIGO_IBGE, 2) = m.UF OR m.CODIGO_IBGE = '9999999'), 'S', 'N')" },
	};
}

function colunas({ distancia = true } = {}) {
	return {
		nome: { rotulo: 'Nome', grupo: 'Localidade', tipo: 'localidade', padrao: true, fixa: true, dado: 'nome', ordem: 'nome' },
		uf: { rotulo: 'Estado', grupo: 'Localidade', tipo: 'texto', padrao: true, dado: 'uf', ordem: 'uf' },
		ibge: { rotulo: 'Código IBGE', grupo: 'Localidade', tipo: 'texto', padrao: true, dado: 'ibge', ordem: 'ibge' },
		localidade: { rotulo: 'Capital / interior', grupo: 'Localidade', tipo: 'localidade_tipo', padrao: true, dado: 'localidade', ordem: 'localidade' },
		...(distancia ? { distancia_km: { rotulo: 'Distância (km)', grupo: 'Localidade', tipo: 'numero', padrao: true, dado: 'distancia_km', ordem: 'distancia_km' } } : {}),
		id: { rotulo: 'Nº', grupo: 'Localidade', tipo: 'numero', dado: 'id', ordem: 'id' },
	};
}

const ORDENACOES = { nome: 'm.NOME', uf: 'e.SIGLA', ibge: 'm.CODIGO_IBGE', localidade: 'm.CAPITAL_INTERIOR', distancia_km: 'm.DISTANCIA_KM', id: 'm.ID' };

const ATALHOS = [
	{ nome: 'Capitais', definicao: { op: 'E', itens: [{ campo: 'capital', operador: 'sim' }] } },
	{ nome: 'Código IBGE fora do formato', definicao: { op: 'E', itens: [{ campo: 'ibge_valido', operador: 'nao' }] } },
];

/*
 * Onde o código IBGE do município é usado. As tabelas variam conforme a versão do banco: as que não existem são
 * puladas (consulta.js confere uma vez por empresa).
 */
const USOS = () => [
	{ rotulo: 'Clientes', banco: 'publico', tabela: 'cad_clie', colunas: ['COD_CIDADE_IBGE', 'COD_CIDADE_IBGE_COB', 'COD_CIDADE_IBGE_ENT'] },
	{ rotulo: 'Prospects', banco: 'publico', tabela: 'cad_clie_prospect', colunas: ['COD_CIDADE_IBGE', 'COD_CIDADE_IBGE_COB', 'COD_CIDADE_IBGE_ENT'] },
	{ rotulo: 'Fornecedores', banco: 'publico', tabela: 'cad_forn', colunas: ['COD_CIDADE_IBGE'] },
	{ rotulo: 'Colaboradores', banco: 'publico', tabela: 'cad_vend', colunas: ['COD_CIDADE_IBGE'] },
	{ rotulo: 'Contatos de clientes', banco: 'publico', tabela: 'cli_cont', colunas: ['CODIGO_CIDADE_IBGE'] },
	{ rotulo: 'Regras de ISS', banco: 'publico', tabela: 'cidades_regra_issqn', colunas: ['CODIGO_IBGE'] },
	{ rotulo: 'Subregiões', banco: 'publico', tabela: 'subregiao_cidades', colunas: ['IBGE'] },
	{ rotulo: 'Projetos', banco: 'publico', tabela: 'projeto_cidades', colunas: ['CODIGO_IBGE'] },
	{ rotulo: 'Empresas', banco: 'principal', tabela: 'empresas', colunas: ['COD_CIDADE_IBGE', 'COD_CIDCON_IBGE'] },
	{ rotulo: 'Cidades atendidas (clientes)', banco: 'principal', tabela: 'cidades_cliente', colunas: ['CODIGO_IBGE'] },
	{ rotulo: 'Faturamento por cidade de serviço', banco: 'principal', tabela: 'fatur_cidade_servico', colunas: ['CODIGO_IBGE'] },
];

module.exports = { PUB, PRI, FROM, campos, colunas, ORDENACOES, ATALHOS, USOS };
