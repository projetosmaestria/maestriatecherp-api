const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Troca do status do pedido/orçamento/OS (cad_orca.STATUS) — rotina única. Toda troca passa por aqui para gravar a
 * linha em ${prefixo}_xlog.log_status (tela "Log de status" do SAX Web e do desktop) dizendo o que mudou, dentro da
 * mesma transação da troca e só quando o status realmente muda.
 *
 * Histórico no formato do desktop (ORCAMENTOS.pas ppStatusClick / Funcoes.pas GravaLogStatus), com o status anterior
 * e a origem acrescentados:
 *   "Alteração de status do Orçamento: 123(5/Separado) - antes: 3/Em separação - separação finalizada no aplicativo"
 *
 *   trocar(t, { codigo, para, apelido, computador, origem })     → { mudou, de, para, descricao, descricao_anterior }
 *   registrar(t, { codigo, de, para, apelido, computador, origem }) só a linha do log (o UPDATE já foi feito)
 *   textoHistorico({ codigo, de, para, descricaoDe, descricaoPara, origem })
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db.query(sql, { replacements, transaction });

// As tabelas do desktop são latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');
const pad2 = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	return { data: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`, hora: `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}` };
}

async function descricaoStatus(codigo, transaction) {
	if (!(Number(codigo) > 0)) return 'Nenhum';
	const [r] = await consultar(`SELECT TRIM(DESCRICAO) AS d FROM ${P()}_publico.cad_status WHERE CODIGO = :c`, { c: Number(codigo) }, transaction);
	return r ? r.d : '';
}

function textoHistorico({ codigo, de, para, descricaoDe, descricaoPara, origem }) {
	const antes = de === null || de === undefined ? '' : ` - antes: ${Number(de) || 0}/${descricaoDe || (Number(de) ? '' : 'Nenhum')}`;
	return `Alteração de status do Orçamento: ${codigo}(${Number(para) || 0}/${descricaoPara || (Number(para) ? '' : 'Nenhum')})${antes}${origem ? ` - ${origem}` : ''}`;
}

/** Só a linha do log_status (para quem já fez o UPDATE, ex.: inclusão do pedido já com status). */
async function registrar(transaction, { codigo, de = null, para, apelido = '', computador = 'MaestriaTech', origem = '', descricaoPara = null, descricaoDe = null }) {
	const quando = agora();
	const dPara = descricaoPara !== null ? descricaoPara : await descricaoStatus(para, transaction);
	const dDe = de === null || de === undefined ? null : (descricaoDe !== null ? descricaoDe : await descricaoStatus(de, transaction));
	await executar(`
		INSERT INTO ${P()}_xlog.log_status (APELIDO, COMPUTADOR, DATA, HORA, STATUS, HISTORICO, ORC_OS_PED)
		VALUES (:apelido, :computador, :data, :hora, :status, :historico, :codigo)`, {
		apelido: paraLatin1(apelido).slice(0, 20), computador: paraLatin1(computador || 'MaestriaTech').slice(0, 30), data: quando.data, hora: quando.hora,
		status: Number(para) || 0, codigo: Number(codigo),
		historico: paraLatin1(textoHistorico({ codigo, de, para, descricaoDe: dDe, descricaoPara: dPara, origem })),
	}, transaction);
	return { descricao: dPara, descricao_anterior: dDe };
}

/**
 * Troca o status com a linha no log (na transação recebida; o pedido é travado com FOR UPDATE). Sem mudança
 * (mesmo status) não grava nada.
 */
async function trocar(transaction, { codigo, para, apelido = '', computador = 'MaestriaTech', origem = '' }) {
	const [r] = await consultar(`SELECT STATUS AS status FROM ${P()}_principal.cad_orca WHERE CODIGO = :c FOR UPDATE`, { c: Number(codigo) }, transaction);
	if (!r) return { mudou: false, inexistente: true };
	const de = Number(r.status) || 0;
	const novo = Number(para) || 0;
	if (de === novo) return { mudou: false, de, para: novo };
	await executar(`UPDATE ${P()}_principal.cad_orca SET STATUS = :s WHERE CODIGO = :c`, { s: novo, c: Number(codigo) }, transaction);
	const d = await registrar(transaction, { codigo, de, para: novo, apelido, computador, origem });
	return { mudou: true, de, para: novo, ...d };
}

/** Apelido (ou nome) do usuário da requisição atual, para o log de quem não tem o usuário em mãos (rota antiga /pedido). */
async function apelidoDaRequisicao(transaction = null) {
	const ctx = require('../../utils/contexto_requisicao').atual();
	const id = ctx && Number(ctx.userId);
	if (!id) return '';
	const [r] = await consultar(`SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) AS a FROM ${P()}_publico.cad_vend WHERE CODIGO = :id`, { id }, transaction);
	return r ? r.a : '';
}

module.exports = { trocar, registrar, textoHistorico, descricaoStatus, paraLatin1, apelidoDaRequisicao };
