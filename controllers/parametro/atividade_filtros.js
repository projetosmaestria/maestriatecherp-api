const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Clientes > Atividades e profissões
 * (controllers/parametro/atividade.js). A listagem usa o Sequelize sobre cad_ativ (banco público, apelido "cad_ativ").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
// CNAE "0000-0/00" = profissão sem CNAE (o desktop grava assim)
const SEM_CNAE = "'0000-0/00'";
const COM_CNAE = `cad_ativ.CNAE <> ${SEM_CNAE} AND TRIM(cad_ativ.CNAE) <> ''`;

// Cadastros que usam a atividade (sem chave estrangeira: o desktop grava 0 para "sem atividade")
const QTD_CLIENTES = '(SELECT COUNT(*) FROM cli_ativ ca WHERE ca.ATIVIDADE = cad_ativ.CODIGO)';
const QTD_CLIENTES_ATIVOS = "(SELECT COUNT(*) FROM cli_ativ ca JOIN cad_clie c ON c.CODIGO = ca.CLIENTE WHERE ca.ATIVIDADE = cad_ativ.CODIGO AND c.ATIVO = 'S')";
const QTD_FORNECEDORES = '(SELECT COUNT(*) FROM cad_forn f WHERE f.ATIVIDADE = cad_ativ.CODIGO)';
const QTD_REGRAS = () => `((SELECT COUNT(*) FROM regras_ativ r WHERE r.CNAE = cad_ativ.CODIGO)
	+ (SELECT COUNT(*) FROM ${PRINCIPAL()}.atividades_regra_ibscbs ri WHERE ri.CNAE_ID = cad_ativ.CODIGO))`;
// Empresas (filiais) ligadas pelo texto do CNAE
const QTD_EMPRESAS = () => `IF(${COM_CNAE}, (SELECT COUNT(*) FROM ${PRINCIPAL()}.empresas e WHERE e.CNAE = cad_ativ.CNAE), 0)`;
const EM_USO = () => `IF(EXISTS (SELECT 1 FROM cli_ativ ca WHERE ca.ATIVIDADE = cad_ativ.CODIGO)
	OR EXISTS (SELECT 1 FROM cad_forn f WHERE f.ATIVIDADE = cad_ativ.CODIGO)
	OR EXISTS (SELECT 1 FROM regras_ativ r WHERE r.CNAE = cad_ativ.CODIGO)
	OR EXISTS (SELECT 1 FROM ${PRINCIPAL()}.atividades_regra_ibscbs ri WHERE ri.CNAE_ID = cad_ativ.CODIGO)
	OR (${COM_CNAE} AND EXISTS (SELECT 1 FROM ${PRINCIPAL()}.empresas e WHERE e.CNAE = cad_ativ.CNAE)), 'S', 'N')`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_ativ.CODIGO' },
		nome: { rotulo: 'Denominação', grupo: 'Identificação', tipo: 'texto', sql: 'cad_ativ.NOME' },
		cnae: {
			rotulo: 'CNAE', grupo: 'Identificação', tipo: 'texto', sql: 'cad_ativ.CNAE',
			semValor: `(cad_ativ.CNAE = ${SEM_CNAE} OR TRIM(cad_ativ.CNAE) = '')`,
		},
		tem_cnae: { rotulo: 'Tem CNAE', grupo: 'Identificação', tipo: 'sn', sql: `IF(${COM_CNAE}, 'S', 'N')` },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: 'cad_ativ.ATIVO' },

		// Uso
		qtd_clientes: { rotulo: 'Quantidade de clientes', grupo: 'Uso', tipo: 'numero', sql: QTD_CLIENTES },
		qtd_clientes_ativos: { rotulo: 'Quantidade de clientes ativos', grupo: 'Uso', tipo: 'numero', sql: QTD_CLIENTES_ATIVOS },
		qtd_fornecedores: { rotulo: 'Quantidade de fornecedores', grupo: 'Uso', tipo: 'numero', sql: QTD_FORNECEDORES },
		qtd_regras: { rotulo: 'Quantidade de regras fiscais', grupo: 'Uso', tipo: 'numero', sql: QTD_REGRAS() },
		usada_empresa: { rotulo: 'CNAE de uma empresa', grupo: 'Uso', tipo: 'sn', sql: `IF(${QTD_EMPRESAS()} > 0, 'S', 'N')` },
		em_uso: { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: EM_USO() },
	};
}

/*
 * Colunas da grid: as padrão são Denominação (fixa), CNAE, Código, Clientes vinculados e Situação.
 * Tipos próprios da tela (desenhados no front): atividade, cnae e situacao.
 */
function colunas() {
	return {
		nome: { rotulo: 'Denominação', grupo: 'Identificação', tipo: 'atividade', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		cnae: { rotulo: 'CNAE', grupo: 'Identificação', tipo: 'cnae', padrao: true, dado: 'cnae', ordem: 'cnae' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		qtd_clientes: { rotulo: 'Clientes vinculados', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_clientes', ordem: 'qtd_clientes' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		qtd_clientes_ativos: { rotulo: 'Clientes ativos', grupo: 'Uso', tipo: 'numero', sql: QTD_CLIENTES_ATIVOS },
		qtd_fornecedores: { rotulo: 'Fornecedores vinculados', grupo: 'Uso', tipo: 'numero', sql: QTD_FORNECEDORES },
		qtd_regras: { rotulo: 'Regras fiscais', grupo: 'Uso', tipo: 'numero', sql: QTD_REGRAS() },
		em_uso: { rotulo: 'Em uso', grupo: 'Uso', tipo: 'sn', sql: EM_USO() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
	{ nome: 'Usadas por clientes', definicao: { op: 'E', itens: [{ campo: 'qtd_clientes', operador: 'maior', valor: 0 }] } },
	{ nome: 'Inativas', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
	{ nome: 'Sem CNAE (profissões)', definicao: { op: 'E', itens: [{ campo: 'tem_cnae', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /atividade/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de atividades:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, QTD_CLIENTES, QTD_FORNECEDORES, QTD_REGRAS, QTD_EMPRESAS };
