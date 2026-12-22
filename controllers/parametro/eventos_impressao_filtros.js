/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Eventos de impressão de usuário
 * (controllers/parametro/eventos_impressao.js). A listagem usa os apelidos "i" (impressao_relatorios) e "u" (cad_vend).
 * Mantenha CAMPOS e COLUNAS alinhados.
 */

const campos = () => ({
	relatorio: { rotulo: 'Relatório', grupo: 'Impressão', tipo: 'texto', sql: 'i.DESCRICAO_RELATORIO' },
	data: { rotulo: 'Data da impressão', grupo: 'Impressão', tipo: 'data', sql: "DATE_FORMAT(i.DATA_IMPRESSAO, '%Y-%m-%d')" },
	modulo: { rotulo: 'Módulo', grupo: 'Impressão', tipo: 'lista', valorTexto: true, sql: 'i.MODULO' },
	registro: { rotulo: 'Código do registro', grupo: 'Impressão', tipo: 'texto', sql: 'i.REGISTRO_ID' },
	filtro: { rotulo: 'Filtro usado', grupo: 'Impressão', tipo: 'texto', sql: 'i.FILTRO_ID' },
	modelo: { rotulo: 'Código do modelo (FR3)', grupo: 'Impressão', tipo: 'numero', sql: 'i.FR3_ID' },
	codigo: { rotulo: 'Código do evento', grupo: 'Impressão', tipo: 'numero', sql: 'i.ID' },
	usuario: { rotulo: 'Usuário', grupo: 'Quem imprimiu', tipo: 'lista', sql: 'i.USUARIO_ID' },
	computador: { rotulo: 'Computador', grupo: 'Quem imprimiu', tipo: 'texto', sql: 'i.COMPUTADOR' },
});

// Tipo próprio da tela (desenhado no front): data_hora
const colunas = () => ({
	relatorio: { rotulo: 'Relatório', grupo: 'Impressão', tipo: 'texto', fixa: true, padrao: true, dado: 'relatorio', ordem: 'relatorio' },
	data: { rotulo: 'Data/hora', grupo: 'Impressão', tipo: 'data_hora', padrao: true, dado: 'data', ordem: 'data' },
	usuario: { rotulo: 'Usuário', grupo: 'Quem imprimiu', tipo: 'texto', padrao: true, dado: 'usuario_nome', ordem: 'usuario' },
	registro: { rotulo: 'Registro', grupo: 'Impressão', tipo: 'texto', padrao: true, dado: 'registro', ordem: 'registro' },
	modulo: { rotulo: 'Módulo', grupo: 'Impressão', tipo: 'texto', padrao: true, dado: 'modulo', ordem: 'modulo' },
	computador: { rotulo: 'Computador', grupo: 'Quem imprimiu', tipo: 'texto', padrao: true, dado: 'computador', ordem: 'computador' },
	codigo: { rotulo: 'Cód. do evento', grupo: 'Impressão', tipo: 'texto', dado: 'codigo', ordem: 'codigo' },
	filtro: { rotulo: 'Filtro usado', grupo: 'Impressão', tipo: 'texto', sql: 'i.FILTRO_ID' },
	modelo: { rotulo: 'Cód. do modelo (FR3)', grupo: 'Impressão', tipo: 'texto', sql: 'NULLIF(i.FR3_ID, 0)' },
});

const ATALHOS = [
	{ nome: 'Últimos 7 dias', definicao: { op: 'E', itens: [{ campo: 'data', operador: 'ultimos_dias', valor: 7 }] } },
	{ nome: 'Impressos pelo MaestriaTech', definicao: { op: 'E', itens: [{ campo: 'computador', operador: 'igual', valor: 'MaestriaTech' }] } },
];

/** Quem abre a tela (065.01) usa todos os campos. */
const permitido = async () => () => true;

module.exports = { campos, colunas, permitido, ATALHOS };
