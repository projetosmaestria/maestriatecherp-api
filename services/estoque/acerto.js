const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoque = require('./movimento');
const { ErroEstoque } = require('./erro');

/*
 * ACERTO DE ESTOQUE (Compras > Estoque > Acertos de estoque; desktop VENDAS/CADACERTOS.pas).
 *
 * Um acerto é um movimento de um produto num setor (principal.mvto_produtos com TIPO 'A', CHAVE_MVTO 0 e ITEM = nº do
 * acerto) mais o histórico (principal.ace_hist, chave única ITEM + TIPO). O estoque é gravado SEMPRE pela rotina única
 * (services/estoque/movimento.js: saldo do setor, lotes, saldo negativo pelo parâmetro da empresa, log e integrações);
 * aqui ficam só a numeração e o histórico.
 *
 *   await acerto.gravar(itens, { transaction, req, setor, usuario })   grava um acerto por item, tudo na transação
 *     itens: [{ produto, entSai, quantidade, unidade: { sigla, item, fatorQtde, fatorVal }, custoMedio, ultCusto,
 *               grade, lotes, historico (texto já com o sufixo " ENTRADA"/" SAÍDA"), opcaoGrade }]
 *     devolve [{ item, mvto, saldoAntes, saldoDepois, lotes, avisos }]
 *   historicoGravado(texto, entSai)       texto do ace_hist como o desktop grava ("<histórico> ENTRADA" / " SAÍDA")
 *   textoEstorno(item, motivo)            "Estorno do acerto <item>: <motivo>"
 *   estornoDe(historico)                  nº do acerto que o histórico estorna (ou null)
 *
 * Numeração (o desktop usa MAX(ITEM) + 1 de mvto_produtos sem trava): o número é reservado inserindo o ace_hist ANTES
 * do movimento, dentro da transação, com o maior número entre ace_hist e mvto_produtos lido com trava (a chave única
 * ITEM + TIPO de ace_hist impede que duas gravações usem o mesmo número; em duplicidade, tenta o seguinte).
 */

const numero = (v) => Number(v) || 0;
const PREFIXO_ESTORNO = 'Estorno do acerto ';
const TENTATIVAS = 5;

function historicoGravado(texto, entSai) {
	return `${String(texto || '').trim()} ${entSai === 'S' ? 'SAÍDA' : 'ENTRADA'}`;
}

function textoEstorno(item, motivo) {
	return `${PREFIXO_ESTORNO}${numero(item)}: ${String(motivo || '').trim()}`;
}

function estornoDe(historico) {
	const m = String(historico || '').match(/^Estorno do acerto (\d+):/);
	return m ? Number(m[1]) : null;
}

function ambiente(transaction) {
	if (!transaction || !transaction.sequelize) throw new Error('O acerto de estoque exige uma transação.');
	const seq = transaction.sequelize;
	const PRI = `\`${bancoEmpresa.prefixo()}_principal\``;
	return {
		PRI,
		q: (sql, replacements = {}) => seq.query(sql, { replacements, type: QueryTypes.SELECT, transaction }),
		exec: (sql, replacements = {}) => seq.query(sql, { replacements, transaction }),
	};
}

/** Próximo nº de acerto, lido com trava (ace_hist primeiro, depois os movimentos TIPO A, sempre nesta ordem). */
async function proximoNumero(amb) {
	const [a] = await amb.q(`SELECT IFNULL(MAX(ITEM), 0) n FROM ${amb.PRI}.ace_hist WHERE TIPO = 'A' FOR UPDATE`);
	const [m] = await amb.q(`SELECT IFNULL(MAX(ITEM), 0) n FROM ${amb.PRI}.mvto_produtos WHERE CHAVE_MVTO = 0 AND TIPO = 'A' LOCK IN SHARE MODE`);
	return Math.max(numero(a && a.n), numero(m && m.n)) + 1;
}

const duplicado = (erro) => {
	const e = erro && (erro.parent || erro.original || erro);
	return !!e && (e.code === 'ER_DUP_ENTRY' || e.errno === 1062);
};

/** Reserva o número inserindo o histórico (ace_hist); devolve o ITEM. */
async function reservar(amb, { historico, usuario, setor, opcaoGrade }) {
	for (let tentativa = 0; tentativa < TENTATIVAS; tentativa++) {
		const item = await proximoNumero(amb);
		try {
			await amb.exec(`INSERT INTO ${amb.PRI}.ace_hist (ITEM, TIPO, HISTORICO, USUARIO, SETOR, OPCAO_GRADE)
				VALUES (:item, 'A', :historico, :usuario, :setor, :grade)`,
			{ item, historico, usuario: numero(usuario), setor: numero(setor), grade: opcaoGrade ? 'S' : 'N' });
			return item;
		} catch (erro) {
			if (!duplicado(erro)) throw erro;
		}
	}
	throw new ErroEstoque(409, 'Não foi possível reservar o número do acerto agora (outra gravação ao mesmo tempo). Tente de novo.');
}

async function gravar(itens, { transaction, req, setor, usuario } = {}) {
	const amb = ambiente(transaction);
	if (!Array.isArray(itens) || !itens.length) throw new ErroEstoque(422, 'Informe ao menos um produto com quantidade.');
	const movimentos = [];
	for (const it of itens) {
		const item = await reservar(amb, { historico: it.historico, usuario, setor, opcaoGrade: it.opcaoGrade });
		const u = it.unidade || {};
		movimentos.push({
			tipo: 'A', chave: 0, item, entSai: it.entSai, produto: numero(it.produto), setor: numero(setor), quantidade: numero(it.quantidade),
			unidade: u.sigla || 'UND', itemUnid: numero(u.item), fatorQtde: numero(u.fatorQtde) || 1, fatorVal: numero(u.fatorVal) || 1,
			custoMedio: numero(it.custoMedio), ultCusto: numero(it.ultCusto),
			// GRADE do movimento: a grade do produto (cad_prod.GRADE) ou a escolhida no "Carregar grade", como o desktop
			colunas: { GRADE: numero(it.grade) },
			documento: { tipo: 'ACERTO', chave: 0, item },
			...(Array.isArray(it.lotes) ? { lotes: it.lotes } : {}),
		});
	}
	const gravados = await estoque.movimentarVarios(movimentos, { transaction, req });
	return gravados.map((g, i) => ({
		item: movimentos[i].item, produto: movimentos[i].produto, entSai: movimentos[i].entSai, mvto: g.codigo,
		saldoAntes: g.saldoAntes, saldoDepois: g.saldoDepois, lotes: g.lotes || [], avisos: g.avisos || [],
	}));
}

module.exports = { gravar, historicoGravado, textoEstorno, estornoDe, proximoNumero, PREFIXO_ESTORNO };
