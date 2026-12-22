const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { dataValida, inteiro, literalLike } = require('../../utils/listagem_sql');

/*
 * Eventos de impressão de usuário (SAX desktop: Configurações > Supervisor, _Shared/uImpressaoUsuarioLOG.pas): cada
 * emissão de relatório registrada em principal.impressao_relatorios, pelo desktop (Funcoes.pas, ImprimeRelatorioLOG) e
 * pelo SAX Web (relatório da ordem de produção). Só leitura.
 */

const PUBLICO = bancoEmpresa.banco('publico');
const USUARIO = "COALESCE(NULLIF(TRIM(u.NOME), ''), NULLIF(TRIM(u.APELIDO), ''), CONCAT('Colaborador ', i.USUARIO_ID))";
const DE = () => `FROM impressao_relatorios i LEFT JOIN ${PUBLICO}.cad_vend u ON u.CODIGO = i.USUARIO_ID`;

const ORDENACOES = {
	codigo: 'i.ID', data: 'i.DATA_IMPRESSAO', usuario: 'usuario_nome', modulo: 'i.MODULO', relatorio: 'i.DESCRICAO_RELATORIO',
	registro: 'i.REGISTRO_ID + 0', computador: 'i.COMPUTADOR',
};

const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const semTabela = (erro) => (erro && (erro.original || erro).errno) === 1146;

/** Bases sem a tabela (o desktop a cria na atualização) valem como sem nenhum evento. */
async function semFalharSemTabela(consulta, vazio) {
	try {
		return await consulta();
	} catch (erro) {
		if (semTabela(erro)) return vazio;
		throw erro;
	}
}

/** Filtros rápidos da tela em SQL: período, módulo, usuário e busca (código do registro pelo início, relatório ou computador). */
function condicoes(q) {
	const where = [];
	const valores = {};
	if (dataValida(q.data_inicio)) { where.push('i.DATA_IMPRESSAO >= :inicio'); valores.inicio = `${q.data_inicio} 00:00:00`; }
	if (dataValida(q.data_fim)) { where.push('i.DATA_IMPRESSAO <= :fim'); valores.fim = `${q.data_fim} 23:59:59`; }
	if (q.modulo) { where.push('i.MODULO = :modulo'); valores.modulo = String(q.modulo).slice(0, 50); }
	if (inteiro(q.usuario)) { where.push('i.USUARIO_ID = :usuario'); valores.usuario = inteiro(q.usuario); }
	const texto = String(q.texto || '').trim().slice(0, 100);
	if (texto) {
		where.push('(i.REGISTRO_ID LIKE :registro OR i.DESCRICAO_RELATORIO LIKE :texto OR i.COMPUTADOR LIKE :texto)');
		valores.registro = `${literalLike(texto)}%`;
		valores.texto = `%${literalLike(texto)}%`;
	}
	return { sql: where.length ? where.join(' AND ') : '1 = 1', valores };
}

async function listar(q, listagem) {
	const filtro = condicoes(q);
	const valores = { ...filtro.valores, ...listagem.valores };
	const where = `WHERE ${filtro.sql}${listagem.condicao}`;
	return semFalharSemTabela(async () => {
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${DE()} ${where}`, valores);
		if (q.somente_total === '1') return { total: Number(total) };
		const data = await consultar(`SELECT i.ID codigo, DATE_FORMAT(i.DATA_IMPRESSAO, '%Y-%m-%d %H:%i:%s') data, i.USUARIO_ID usuario, ${USUARIO} usuario_nome,
				i.MODULO modulo, TRIM(COALESCE(i.DESCRICAO_RELATORIO, '')) relatorio, COALESCE(i.REGISTRO_ID, '') registro, COALESCE(i.COMPUTADOR, '') computador${listagem.extras}
			${DE()} ${where} ORDER BY ${listagem.ordem} LIMIT :limite OFFSET :inicio_pagina`, { ...valores, limite: listagem.limit, inicio_pagina: listagem.offset });
		return { total: Number(total), data };
	}, { total: 0, data: [] });
}

/** Opções dos filtros: só os módulos e os usuários que têm impressões, como no desktop. */
async function opcoes() {
	return semFalharSemTabela(async () => {
		const [modulos, usuarios] = await Promise.all([
			consultar('SELECT DISTINCT MODULO valor, MODULO texto FROM impressao_relatorios ORDER BY MODULO'),
			consultar(`SELECT i.USUARIO_ID valor, ${USUARIO} texto ${DE()} GROUP BY i.USUARIO_ID, u.NOME, u.APELIDO ORDER BY texto`),
		]);
		return { modulos, usuarios };
	}, { modulos: [], usuarios: [] });
}

module.exports = { listar, opcoes, ORDENACOES, USUARIO };
