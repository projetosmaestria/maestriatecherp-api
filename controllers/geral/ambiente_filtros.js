const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Ambientes (controllers/geral/ambiente.js).
 * A listagem usa o Sequelize sobre ambientes (apelido "ambientes"); as subconsultas usam ambientes.CODIGO.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PRODUCAO = () => bancoEmpresa.banco('producao');

// Setor do estoque (principal.setores) e usos do ambiente (sem chave estrangeira: o desktop grava 0 para "sem ambiente")
const SETOR = () => `(SELECT s.NOME FROM ${PRINCIPAL()}.setores s WHERE s.CODIGO = ambientes.SETOR_ESTOQUE_ID)`;
const ITENS_ORCAMENTO = () => `(SELECT COUNT(*) FROM ${PRINCIPAL()}.pro_orca o WHERE o.AMBIENTE = ambientes.CODIGO)`;
const ITENS_PRODUCAO = () => `(SELECT COUNT(*) FROM ${PRODUCAO()}.ped_prod p WHERE p.AMBIENTE_ID = ambientes.CODIGO)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'ambientes.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'ambientes.CODIGO' },
		setor: { rotulo: 'Setor do estoque', grupo: 'Estoque', tipo: 'texto', sql: `IFNULL(${SETOR()}, '')` },
		itens_orcamento: { rotulo: 'Itens de orçamento com o ambiente', grupo: 'Uso', tipo: 'numero', sql: ITENS_ORCAMENTO() },
		itens_producao: { rotulo: 'Itens de produção com o ambiente', grupo: 'Uso', tipo: 'numero', sql: ITENS_PRODUCAO() },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, ambiente e contagem ("Nenhum" quando zero).
 * As contagens de uso não são padrão: pro_orca é grande e só entram na consulta quando o usuário as escolhe.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Ambiente', grupo: 'Identificação', tipo: 'ambiente', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		setor: { rotulo: 'Setor do estoque', grupo: 'Estoque', tipo: 'texto', padrao: true, dado: 'setor_nome', ordem: 'setor' },
		itens_orcamento: { rotulo: 'Itens de orçamento', grupo: 'Uso', tipo: 'contagem', sql: ITENS_ORCAMENTO() },
		itens_producao: { rotulo: 'Itens de produção', grupo: 'Uso', tipo: 'contagem', sql: ITENS_PRODUCAO() },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem setor do estoque', definicao: { op: 'E', itens: [{ campo: 'setor', operador: 'vazio' }] } },
	{ nome: 'Sem uso em orçamentos', definicao: { op: 'E', itens: [{ campo: 'itens_orcamento', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /ambiente/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de ambientes:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SETOR };
