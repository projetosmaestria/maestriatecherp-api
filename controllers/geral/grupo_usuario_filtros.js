const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Cadastros > Colaboradores > Grupos de usuários (controllers/geral/grupo_usuario.js).
 * A listagem usa o Sequelize sobre grupo_usuario (banco principal, apelido "grupo_usuario"); as permissões do grupo ficam
 * em permissoes_grupo_usuario (principal) e os colaboradores do grupo em cad_vend.GRUPO_USUARIO_ID (banco público).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * Desktop: VENDAS/view/uFrmGrupoUsuario.pas (consulta por código, descrição, data de cadastro e ativo; sem parâmetros
 * ZCAD_PARA/ZCAD_EMPR e sem relatório: o botão Imprimir está oculto e vazio).
 */

const T = 'grupo_usuario';
const PUB = () => bancoEmpresa.banco('publico');

// O desktop grava "0000-00-00" como data vazia; ATIVO: -1 ativo, 0 inativo
const DATA_CADASTRO = `NULLIF(${T}.DATA_CADASTRO, '0000-00-00')`;
const ATIVO = `IF(${T}.ATIVO = 0, 'N', 'S')`;
const PERMISSOES = `(SELECT COUNT(*) FROM permissoes_grupo_usuario p WHERE p.GRUPO_USUARIO_ID = ${T}.ID)`;
const CODIGOS_PERMISSOES = `COALESCE((SELECT GROUP_CONCAT(TRIM(p.OPCOES) ORDER BY p.OPCOES SEPARATOR ', ') FROM permissoes_grupo_usuario p WHERE p.GRUPO_USUARIO_ID = ${T}.ID), '')`;
const COLABORADORES = () => `(SELECT COUNT(*) FROM ${PUB()}.cad_vend v WHERE v.GRUPO_USUARIO_ID = ${T}.ID)`;
const COLABORADORES_ATIVOS = () => `(SELECT COUNT(*) FROM ${PUB()}.cad_vend v WHERE v.GRUPO_USUARIO_ID = ${T}.ID AND v.ATIVO = 'S')`;
const COM_ACESSO = () => `(SELECT COUNT(*) FROM ${PUB()}.cad_vend v WHERE v.GRUPO_USUARIO_ID = ${T}.ID AND v.ATIVO = 'S' AND v.ACESSO = 'S')`;
const NOMES_COLABORADORES = () => `COALESCE((SELECT GROUP_CONCAT(TRIM(v.NOME) ORDER BY v.NOME SEPARATOR ', ') FROM ${PUB()}.cad_vend v WHERE v.GRUPO_USUARIO_ID = ${T}.ID), '')`;
// Colaboradores do grupo com permissões diferentes das do grupo (o desktop só copia ao "atualizar os colaboradores")
const DIVERGENTES = () => `(SELECT COUNT(*) FROM ${PUB()}.cad_vend v WHERE v.GRUPO_USUARIO_ID = ${T}.ID AND (
	EXISTS (SELECT 1 FROM permissoes_grupo_usuario p WHERE p.GRUPO_USUARIO_ID = ${T}.ID AND NOT EXISTS (SELECT 1 FROM permissoes x WHERE x.VENDEDOR = v.CODIGO AND x.OPCOES = p.OPCOES))
	OR EXISTS (SELECT 1 FROM permissoes x WHERE x.VENDEDOR = v.CODIGO AND NOT EXISTS (SELECT 1 FROM permissoes_grupo_usuario p WHERE p.GRUPO_USUARIO_ID = ${T}.ID AND p.OPCOES = x.OPCOES))))`;

/** Campos do filtro avançado (todos os campos do cadastro, inclusive os que não aparecem na grid). */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: `${T}.DESCRICAO` },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: `${T}.ID` },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ATIVO },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: DATA_CADASTRO },
		permissoes: { rotulo: 'Quantidade de permissões', grupo: 'Permissões', tipo: 'numero', sql: PERMISSOES },
		permissao: {
			rotulo: 'Código de permissão concedida', grupo: 'Permissões', tipo: 'texto', sql: CODIGOS_PERMISSOES,
			ajuda: 'Códigos das permissões do grupo, como 002.01 (Consultar fornecedores). Use "contém" para achar os grupos com uma permissão.',
		},
		colaboradores: {
			rotulo: 'Quantidade de colaboradores', grupo: 'Colaboradores', tipo: 'numero', sql: COLABORADORES(),
			ajuda: 'Colaboradores com o grupo no cadastro (grupo com colaboradores não pode ser excluído).',
		},
		colaboradores_ativos: { rotulo: 'Colaboradores ativos', grupo: 'Colaboradores', tipo: 'numero', sql: COLABORADORES_ATIVOS() },
		com_acesso: { rotulo: 'Colaboradores com acesso ao sistema', grupo: 'Colaboradores', tipo: 'numero', sql: COM_ACESSO() },
		colaborador: {
			rotulo: 'Nome de um colaborador', grupo: 'Colaboradores', tipo: 'texto', sql: NOMES_COLABORADORES(),
			ajuda: 'Nomes dos colaboradores que têm o grupo no cadastro.',
		},
		divergentes: {
			rotulo: 'Colaboradores com permissões diferentes do grupo', grupo: 'Colaboradores', tipo: 'numero', sql: DIVERGENTES(),
			ajuda: 'Colaboradores do grupo cujas permissões não são iguais às do grupo (as do grupo só passam para eles quando você atualiza os colaboradores em "Permissões de acesso").',
		},
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, grupo (descrição + cadastro),
 * contagem ("Nenhum" quando zero) e situacao (selo Ativo/Inativo).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Grupo', grupo: 'Identificação', tipo: 'grupo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		qtd_permissoes: { rotulo: 'Permissões', grupo: 'Permissões', tipo: 'contagem', padrao: true, dado: 'qtd_permissoes', ordem: 'qtd_permissoes' },
		qtd_colaboradores: { rotulo: 'Colaboradores', grupo: 'Colaboradores', tipo: 'contagem', padrao: true, dado: 'qtd_colaboradores', ordem: 'qtd_colaboradores' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		colaboradores_ativos: { rotulo: 'Colaboradores ativos', grupo: 'Colaboradores', tipo: 'contagem', sql: COLABORADORES_ATIVOS() },
		com_acesso: { rotulo: 'Com acesso ao sistema', grupo: 'Colaboradores', tipo: 'contagem', sql: COM_ACESSO() },
		divergentes: { rotulo: 'Permissões diferentes do grupo', grupo: 'Colaboradores', tipo: 'contagem', sql: DIVERGENTES() },
		colaboradores: { rotulo: 'Nomes dos colaboradores', grupo: 'Colaboradores', tipo: 'texto', sql: NOMES_COLABORADORES() },
		permissoes: { rotulo: 'Códigos das permissões', grupo: 'Permissões', tipo: 'texto', sql: CODIGOS_PERMISSOES },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem colaboradores', definicao: { op: 'E', itens: [{ campo: 'colaboradores', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem permissões', definicao: { op: 'E', itens: [{ campo: 'permissoes', operador: 'igual', valor: 0 }] } },
	{ nome: 'Colaboradores com permissões diferentes do grupo', definicao: { op: 'E', itens: [{ campo: 'divergentes', operador: 'maior', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /grupo_usuario/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de grupos de usuários:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS };
