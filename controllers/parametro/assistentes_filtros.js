const helper = require('../../utils/helper.util');
const { NO_PRAZO } = require('../../mcp/conexoes');
const { ASSISTENTES } = require('../../mcp/clientes');
const { FERRAMENTAS } = require('../../mcp/ferramentas');

/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Assistentes conectados (controllers/parametro/
 * assistentes.js). A listagem usa os apelidos "c" (principal.assistente_conexao), "v" (colaborador) e "p" (quem cancelou).
 * Mantenha CAMPOS e COLUNAS alinhados.
 */

// O prazo não é gravado: conexão ativa fora dele aparece como vencida
const SITUACAO = `(CASE WHEN c.SITUACAO = 'ATIVA' AND NOT ${NO_PRAZO} THEN 'VENCIDA' ELSE c.SITUACAO END)`;
const SITUACOES = { ATIVA: 'Ativa', CANCELADA: 'Cancelada', VENCIDA: 'Vencida' };
const MOTIVOS = { PELO_USUARIO: 'Pelo próprio usuário', POR_OUTRO_USUARIO: 'Por outro usuário', PELO_ASSISTENTE: 'Desconectada no assistente', SEGURANCA: 'Bloqueio de segurança' };
const COLABORADOR = "COALESCE(NULLIF(TRIM(v.NOME), ''), NULLIF(TRIM(v.APELIDO), ''), CONCAT('Colaborador ', c.COLABORADOR_ID))";
const CANCELADA_POR = "COALESCE(NULLIF(TRIM(p.NOME), ''), NULLIF(TRIM(p.APELIDO), ''), '')";

const campos = () => ({
	colaborador: { rotulo: 'Colaborador', grupo: 'Conexão', tipo: 'texto', sql: COLABORADOR, permissao: '1073.03' },
	assistente: { rotulo: 'Assistente', grupo: 'Conexão', tipo: 'lista', sql: 'c.ASSISTENTE', valorTexto: true, semValor: '(1 = 0)' },
	situacao: { rotulo: 'Situação', grupo: 'Conexão', tipo: 'lista', sql: SITUACAO, valorTexto: true, semValor: '(1 = 0)' },
	data_autorizacao: { rotulo: 'Data da autorização', grupo: 'Datas', tipo: 'data', sql: 'DATE(c.DATA_AUTORIZACAO)' },
	ultimo_uso: { rotulo: 'Último uso', grupo: 'Datas', tipo: 'data', sql: 'DATE(c.ULTIMO_USO)' },
	validade: { rotulo: 'Vale até', grupo: 'Datas', tipo: 'data', sql: 'DATE(c.VALIDADE)' },
	cancelada_em: { rotulo: 'Data do cancelamento', grupo: 'Cancelamento', tipo: 'data', sql: 'DATE(c.CANCELADA_EM)' },
	motivo: { rotulo: 'Motivo do cancelamento', grupo: 'Cancelamento', tipo: 'lista', sql: 'c.MOTIVO_CANCELAMENTO', valorTexto: true, semValor: '(c.MOTIVO_CANCELAMENTO IS NULL)' },
	cancelada_por: { rotulo: 'Cancelada por', grupo: 'Cancelamento', tipo: 'texto', sql: CANCELADA_POR },
	ip_autorizacao: { rotulo: 'IP da autorização', grupo: 'Acesso', tipo: 'texto', sql: "COALESCE(c.IP_AUTORIZACAO, '')" },
	ultimo_ip: { rotulo: 'IP do último uso', grupo: 'Acesso', tipo: 'texto', sql: "COALESCE(c.ULTIMO_IP, '')" },
});

const coluna = (rotulo, grupo, tipo, dado, padrao = false, extra = {}) => ({ rotulo, grupo, tipo, padrao, dado, ordem: dado, ...extra });
const colunas = () => ({
	colaborador: coluna('Colaborador', 'Conexão', 'colaborador', 'colaborador', true, { fixa: true }),
	assistente: coluna('Assistente', 'Conexão', 'assistente', 'assistente', true),
	situacao: coluna('Situação', 'Conexão', 'situacao', 'situacao', true),
	data_autorizacao: coluna('Autorizada em', 'Datas', 'data_hora', 'data_autorizacao', true),
	ultimo_uso: coluna('Último uso', 'Datas', 'data_hora', 'ultimo_uso', true),
	validade: coluna('Vale até', 'Datas', 'data', 'validade', true),
	cancelada_em: coluna('Cancelada em', 'Cancelamento', 'data_hora', 'cancelada_em'),
	motivo: coluna('Motivo do cancelamento', 'Cancelamento', 'motivo', 'motivo'),
	cancelada_por: coluna('Cancelada por', 'Cancelamento', 'texto', 'cancelada_por'),
	ip_autorizacao: coluna('IP da autorização', 'Acesso', 'texto', 'ip_autorizacao'),
	ultimo_ip: coluna('IP do último uso', 'Acesso', 'texto', 'ultimo_ip'),
});

const ORDENACOES = {
	colaborador: COLABORADOR, assistente: 'c.ASSISTENTE', situacao: SITUACAO, data_autorizacao: 'c.DATA_AUTORIZACAO', ultimo_uso: 'c.ULTIMO_USO', validade: 'c.VALIDADE',
	cancelada_em: 'c.CANCELADA_EM', motivo: 'c.MOTIVO_CANCELAMENTO', cancelada_por: CANCELADA_POR, ip_autorizacao: 'c.IP_AUTORIZACAO', ultimo_ip: 'c.ULTIMO_IP',
};

const ATALHOS = [
	{ nome: 'Sem uso há mais de 15 dias', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['ATIVA'] }, { campo: 'ultimo_uso', operador: 'mais_de_dias', valor: 15 }] } },
	{ nome: 'Canceladas por segurança', definicao: { op: 'E', itens: [{ campo: 'motivo', operador: 'em', valor: ['SEGURANCA'] }] } },
];

/** Campos com permissão (colaborador, 1073.03) só para quem a tem. */
async function permitido(req) {
	const todos = await helper.verificarPermissao('1073.03', req && req.userId);
	return (chave, campo) => !campo.permissao || !!todos;
}

const lista = (o) => Object.entries(o).map(([valor, texto]) => ({ valor, texto }));
const opcoes = { assistente: () => lista(Object.fromEntries(Object.entries(ASSISTENTES).filter(([k]) => k !== 'TESTE').map(([k, a]) => [k, a.nome]))), situacao: () => lista(SITUACOES), motivo: () => lista(MOTIVOS) };
const nomeDaFerramenta = (nome) => (FERRAMENTAS.find((f) => f.nome === nome) || { titulo: nome }).titulo;

module.exports = { SITUACAO, SITUACOES, MOTIVOS, COLABORADOR, CANCELADA_POR, ORDENACOES, ATALHOS, campos, colunas, permitido, opcoes, nomeDaFerramenta };
