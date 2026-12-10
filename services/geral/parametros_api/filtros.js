const { catalogoPublico } = require('../../../utils/filtro_avancado');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Parâmetros > Parâmetros da API (consulta.listar, apelido "p" em
 * parametro_api_sax; colaborador de integração em publico.cad_vend, apelido "v"). Mantenha CAMPOS e COLUNAS
 * alinhados ao incluir campos no cadastro. O token nunca entra como coluna nem como campo (é a credencial).
 */

const PUB = () => bancoEmpresa.banco('publico');
const USUARIO_INTEGRACAO = () => `(SELECT TRIM(COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = p.COLABORADOR_ID)`;
const FATURAMENTO = '(SELECT COUNT(*) FROM parametro_api_sax_pedido_compra f WHERE f.PARAMETRO_API_SAX_ID = p.ID)';
const COM_IPS = "IF(TRIM(IFNULL(p.IPS_PERMITIDOS, '')) = '', 'N', 'S')";

const TIPOS = [{ valor: 'APLICACAO', texto: 'Aplicação (com login de usuário)' }, { valor: 'INTEGRACAO', texto: 'Integração (usuário de integração)' }];
const FORMAS = [{ valor: 'JWT', texto: 'Acesso de 1 hora (JWT)' }, { valor: 'DIRETO', texto: 'Token direto' }];

/** Campos do filtro avançado (inclusive os que não aparecem na grid). */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'p.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'p.ID' },
		tipo: { rotulo: 'Tipo do token', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: "IFNULL(p.TIPO, 'APLICACAO')" },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: "IFNULL(p.ATIVO, 'S')" },
		usuario_integracao: { rotulo: 'Usuário de integração', grupo: 'Integração', tipo: 'texto', sql: USUARIO_INTEGRACAO() },
		validade: { rotulo: 'Validade', grupo: 'Segurança', tipo: 'data', sql: 'p.VALIDADE', ajuda: 'Tokens sem validade ficam de fora das comparações de data; use "está vazio" para achá-los.' },
		direto_ate: { rotulo: 'Token direto aceito até', grupo: 'Segurança', tipo: 'data', sql: 'p.ACEITA_TOKEN_DIRETO_ATE' },
		limite_minuto: { rotulo: 'Limite por minuto', grupo: 'Segurança', tipo: 'numero', sql: 'p.LIMITE_MINUTO', ajuda: 'Vazio = padrão da API (120 por minuto).' },
		com_ips: { rotulo: 'Restrito a IPs', grupo: 'Segurança', tipo: 'sn', sql: COM_IPS },
		ultimo_uso: { rotulo: 'Último uso', grupo: 'Uso', tipo: 'data', sql: 'DATE(p.ULTIMO_USO)' },
		ultima_forma: { rotulo: 'Forma do último uso', grupo: 'Uso', tipo: 'lista', valorTexto: true, sql: 'p.ULTIMA_FORMA' },
		ultimo_ip: { rotulo: 'IP do último uso', grupo: 'Uso', tipo: 'texto', sql: 'p.ULTIMO_IP' },
		usuario: { rotulo: 'Usuário do Basic Auth', grupo: 'Fila e API do desktop', tipo: 'texto', sql: 'p.USERNAME' },
		fila_ativa: { rotulo: 'Fila ativa', grupo: 'Fila e API do desktop', tipo: 'sn', sql: "IFNULL(p.FILA_ATIVA, 'N')" },
		faturamento: { rotulo: 'Empresas no faturamento de pedido de compra', grupo: 'Fila e API do desktop', tipo: 'numero', sql: FATURAMENTO },
	};
}

/* Colunas da grid. Tipos próprios: mascarado (começo do token), tipo_token e situacao (selos), uso (data + forma). */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'id', ordem: 'codigo' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'descricao', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo_token', padrao: true, dado: 'tipo', ordem: 'tipo' },
		mascarado: { rotulo: 'Token', grupo: 'Identificação', tipo: 'mascarado', padrao: true, dado: 'mascarado', ordem: false },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		validade: { rotulo: 'Validade', grupo: 'Segurança', tipo: 'validade', padrao: true, dado: 'validade', ordem: 'validade' },
		ultimo_uso: { rotulo: 'Último uso', grupo: 'Uso', tipo: 'uso', padrao: true, dado: 'ultimo_uso', ordem: 'ultimo_uso' },
		direto_ate: { rotulo: 'Token direto até', grupo: 'Segurança', tipo: 'data', dado: 'direto_ate', ordem: 'direto_ate' },
		limite_minuto: { rotulo: 'Limite por minuto', grupo: 'Segurança', tipo: 'numero', dado: 'limite_minuto', ordem: 'limite_minuto' },
		ips_permitidos: { rotulo: 'IPs permitidos', grupo: 'Segurança', tipo: 'texto', dado: 'ips_permitidos', ordem: false },
		ultimo_ip: { rotulo: 'IP do último uso', grupo: 'Uso', tipo: 'texto', dado: 'ultimo_ip', ordem: false },
		usuario: { rotulo: 'Usuário do Basic Auth', grupo: 'Fila e API do desktop', tipo: 'texto', dado: 'usuario', ordem: false },
		fila_ativa: { rotulo: 'Fila', grupo: 'Fila e API do desktop', tipo: 'fila', dado: 'fila_ativa', ordem: false },
		faturamento: { rotulo: 'Empresas no faturamento', grupo: 'Fila e API do desktop', tipo: 'numero', sql: FATURAMENTO },
	};
}

/** Ordenações das colunas que vêm da listagem base. */
const ORDENACOES = {
	codigo: 'p.ID', descricao: 'p.DESCRICAO', tipo: 'p.TIPO', ativo: 'p.ATIVO', validade: 'p.VALIDADE', ultimo_uso: 'p.ULTIMO_USO',
	direto_ate: 'p.ACEITA_TOKEN_DIRETO_ATE', limite_minuto: 'p.LIMITE_MINUTO',
};

const ATALHOS = [
	{ nome: 'Tokens de integração', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['INTEGRACAO'] }] } },
	{ nome: 'Ainda usados com o token direto (sem o acesso de 1 hora)', definicao: { op: 'E', itens: [{ campo: 'ultima_forma', operador: 'em', valor: ['DIRETO'] }] } },
	{ nome: 'Sem uso', definicao: { op: 'E', itens: [{ campo: 'ultimo_uso', operador: 'vazio' }] } },
	{ nome: 'Integração sem restrição de IP', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['INTEGRACAO'] }, { campo: 'com_ips', operador: 'nao' }] } },
];

async function permitido() {
	return () => true;
}

/** GET /parametros_api/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req) {
	const opcoes = { tipo: TIPOS, ultima_forma: FORMAS };
	const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
	return { campos: lista, atalhos: ATALHOS };
}

module.exports = { campos, colunas, permitido, catalogo, ORDENACOES, ATALHOS, TIPOS };
