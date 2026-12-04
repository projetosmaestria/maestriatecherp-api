const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Compras > Cadastros > Departamentos (controllers/compra/departamento.js).
 * A listagem usa o Sequelize sobre departamento (banco principal, apelido "departamento"). Quem usa o departamento:
 * colaboradores (cad_vend.DEPARTAMENTO_ID, banco público), tarefas e lotes de tarefas do CRM e metas por departamento
 * (banco principal). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * Desktop: VENDAS/view/uFrmDepartamento.pas (consulta por código, descrição, data de cadastro, ativo/inativo; sem
 * parâmetros ZCAD_PARA/ZCAD_EMPR, sem menu de contexto e sem relatório: o botão Imprimir está oculto e vazio).
 */

const T = 'departamento';
const PUB = () => bancoEmpresa.banco('publico');

const DATA_CADASTRO = `NULLIF(${T}.DATA_CADASTRO, '0000-00-00')`;
const ATIVO = `IF(${T}.ATIVO = 0, 'N', 'S')`;
const COLABORADORES = () => `(SELECT COUNT(*) FROM ${PUB()}.cad_vend v WHERE v.DEPARTAMENTO_ID = ${T}.ID)`;
const COLABORADORES_ATIVOS = () => `(SELECT COUNT(*) FROM ${PUB()}.cad_vend v WHERE v.DEPARTAMENTO_ID = ${T}.ID AND v.ATIVO = 'S')`;
const NOMES_COLABORADORES = () => `COALESCE((SELECT GROUP_CONCAT(TRIM(v.NOME) ORDER BY v.NOME SEPARATOR ', ') FROM ${PUB()}.cad_vend v WHERE v.DEPARTAMENTO_ID = ${T}.ID), '')`;
const TAREFAS = `(SELECT COUNT(*) FROM crm_tarefa t WHERE t.DEPARTAMENTO_ID = ${T}.ID)`;
const LOTES = `(SELECT COUNT(*) FROM crm_lotes_tarefa l WHERE l.DEPARTAMENTO_ID_MODELO = ${T}.ID)`;
const METAS = `(SELECT COUNT(*) FROM metas_departamento m WHERE m.LIG_ID_DEPARTAMENTO = ${T}.ID)`;
// Equipe do XKEYchat vinculada ao departamento (HELENA_ID no banco)
const XKEYCHAT = `IF(TRIM(COALESCE(CONVERT(${T}.HELENA_ID USING utf8), '')) = '', 'N', 'S')`;
// Cor sem definição: o desktop grava 0 (preto)
const COR_DEFINIDA = `IF(${T}.COR = 0, 'N', 'S')`;

/** Campos do filtro avançado (todos os campos do cadastro, inclusive os que não aparecem na grid). */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: `${T}.DESCRICAO` },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.ID` },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ATIVO },
		cor_definida: { rotulo: 'Cor escolhida', grupo: 'Identificação', tipo: 'sn', sql: COR_DEFINIDA, ajuda: 'Departamentos com uma cor diferente da padrão (preto).' },
		xkeychat: { rotulo: 'Com equipe no MaestriaTech Chat', grupo: 'Identificação', tipo: 'sn', sql: XKEYCHAT },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: DATA_CADASTRO },
		colaboradores: {
			rotulo: 'Quantidade de colaboradores', grupo: 'Uso', tipo: 'numero', sql: COLABORADORES(),
			ajuda: 'Colaboradores com o departamento no cadastro (departamento em uso não pode ser excluído).',
		},
		colaboradores_ativos: { rotulo: 'Colaboradores ativos', grupo: 'Uso', tipo: 'numero', sql: COLABORADORES_ATIVOS() },
		colaborador: { rotulo: 'Nome de um colaborador', grupo: 'Uso', tipo: 'texto', sql: NOMES_COLABORADORES(), ajuda: 'Nomes dos colaboradores do departamento.' },
		tarefas: { rotulo: 'Tarefas do CRM', grupo: 'Uso', tipo: 'numero', sql: TAREFAS },
		lotes: { rotulo: 'Lotes de tarefas do CRM', grupo: 'Uso', tipo: 'numero', sql: LOTES },
		metas: { rotulo: 'Metas do departamento', grupo: 'Uso', tipo: 'numero', sql: METAS },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, departamento (selo com a cor),
 * contagem ("Nenhum" quando zero), situacao (selo Ativo/Inativo) e cor (amostra + código).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Departamento', grupo: 'Identificação', tipo: 'departamento', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		qtd_colaboradores: { rotulo: 'Colaboradores', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'qtd_colaboradores', ordem: 'qtd_colaboradores' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		cor: { rotulo: 'Cor', grupo: 'Identificação', tipo: 'cor', dado: 'cor', ordem: false },
		xkeychat: { rotulo: 'Equipe no MaestriaTech Chat', grupo: 'Identificação', tipo: 'sn', sql: XKEYCHAT },
		colaboradores_ativos: { rotulo: 'Colaboradores ativos', grupo: 'Uso', tipo: 'contagem', sql: COLABORADORES_ATIVOS() },
		colaboradores: { rotulo: 'Nomes dos colaboradores', grupo: 'Uso', tipo: 'texto', sql: NOMES_COLABORADORES() },
		tarefas: { rotulo: 'Tarefas do CRM', grupo: 'Uso', tipo: 'contagem', sql: TAREFAS },
		lotes: { rotulo: 'Lotes de tarefas', grupo: 'Uso', tipo: 'contagem', sql: LOTES },
		metas: { rotulo: 'Metas', grupo: 'Uso', tipo: 'contagem', sql: METAS },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem colaboradores', definicao: { op: 'E', itens: [{ campo: 'colaboradores', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem uso (pode ser excluído)', definicao: { op: 'E', itens: [
		{ campo: 'colaboradores', operador: 'igual', valor: 0 }, { campo: 'tarefas', operador: 'igual', valor: 0 },
		{ campo: 'lotes', operador: 'igual', valor: 0 }, { campo: 'metas', operador: 'igual', valor: 0 },
	] } },
	{ nome: 'Sem equipe no MaestriaTech Chat', definicao: { op: 'E', itens: [{ campo: 'xkeychat', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /departamento/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de departamentos:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS };
