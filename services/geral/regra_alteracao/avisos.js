const { QueryTypes } = require('sequelize');
const auditoria = require('../../../utils/auditoria');

/* Avisos no sino das alterações de regra de imposto. Uma falha no aviso nunca desfaz nem impede a alteração. */

const TIPO = 'REGRA_IMPOSTO';

const semColuna = (e) => /Unknown column/i.test(String(e && e.message));

/** Supervisores ativos, menos quem fez a alteração. */
async function supervisores(menos = 0) {
	const publico = require('../../../databases/sq_publico');
	const sql = (extra) => `SELECT CODIGO codigo FROM cad_vend WHERE SUPERVISOR = 'S' AND ATIVO = 'S' AND ACESSO = 'S' AND BLOQUEADO <> 'S' ${extra}`;
	const consultar = (extra) => publico.query(sql(extra), { type: QueryTypes.SELECT });
	const linhas = await consultar("AND TIPO_ACESSO <> 'CONTADOR'").catch((e) => { if (semColuna(e)) return consultar(''); throw e; });
	return linhas.map((l) => Number(l.codigo)).filter((c) => c !== Number(menos));
}

async function nomeUsuario(codigo) {
	const u = await auditoria.usuarioDaAuditoria({ userId: codigo });
	return u.nome || u.apelido || `Usuário ${codigo}`;
}

/** "PIS/Pasep: de → para", uma por linha. */
function textoDiferencas(lista, maximo = 12) {
	const curto = (t) => { const s = String(t || '(vazio)'); return s.length > 200 ? `${s.slice(0, 199)}…` : s; };
	const linhas = lista.slice(0, maximo).map((c) => `${c.rotulo}: ${curto(c.de)} → ${curto(c.para)}`);
	if (lista.length > maximo) linhas.push(`E mais ${lista.length - maximo} campo(s).`);
	return linhas.join('\n');
}

async function enviar(usuarios, { titulo, mensagem, link, registroTabela, registroId }) {
	const notificacao = require('../../../utils/notificacao');
	for (const u of [...new Set(usuarios)]) {
		try {
			await notificacao.criar(u, { tipo: TIPO, titulo, mensagem, link, registroTabela, registroId });
		} catch (e) {
			console.error('[Regras de imposto] aviso:', e.message || e);
		}
	}
}

module.exports = { TIPO, supervisores, nomeUsuario, textoDiferencas, enviar };
