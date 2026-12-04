const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Versão do orçamento/pedido de venda (cad_orca + pro_orca + ser_orca + par_orca), para a proteção contra alteração
 * simultânea (decisões de 16/11/2026: SAX Web, aplicativo, SAX desktop ou outro usuário aprovando enquanto alguém edita).
 *
 *   GET /pedidos_venda/:id devolve `versao`; o PUT recebe a mesma `versao` e, dentro da transação (com a linha de
 *   cad_orca travada por FOR UPDATE), recalcula e compara. Diferente = 409 sem gravar nada.
 *
 * Formato: "<SITUACAO>.<hash>" (ex.: "EA.3f2a9c01b7d4e8aa"). A situação à vista permite separar "outra pessoa alterou"
 * (mesma situação) de "mudou de situação" (ex.: aprovado e virou pedido). O hash (SHA-1, 16 caracteres) cobre:
 *   - cad_orca.ULTIMA_ATUALIZACAO (timestamp "on update CURRENT_TIMESTAMP": qualquer UPDATE do cabeçalho, inclusive
 *     pelo desktop) e a situação;
 *   - pro_orca: sequência, produto, quantidade, unitário e desconto;
 *   - ser_orca: sequência, serviço, quantidade, unitário e desconto;
 *   - par_orca: parcela, vencimento, valor e tipo de recebimento.
 * O conteúdo dos itens entra porque o desktop grava itens e parcelas sem tocar no cabeçalho, e o timestamp tem
 * resolução de segundos. Banco antigo sem ULTIMA_ATUALIZACAO: vale só o conteúdo.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const cacheColuna = bancoEmpresa.porEmpresa(() => ({}));
async function temUltimaAtualizacao() {
	const cache = cacheColuna();
	if (cache.ultima === undefined) {
		const [c] = await consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela AND COLUMN_NAME = 'ULTIMA_ATUALIZACAO'`,
			{ banco: `${P()}_principal`, tabela: 'cad_orca' });
		cache.ultima = !!c;
	}
	return cache.ultima;
}

const n = (v) => {
	const x = Number(v);
	return Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 : 0;
};
const t = (v) => String(v ?? '').trim();

/** Versão a partir dos dados lidos (pura). */
function montar({ situacao, atualizacao = '', produtos = [], servicos = [], parcelas = [] }) {
	const conteudo = JSON.stringify({
		s: t(situacao),
		u: t(atualizacao),
		p: produtos.map((i) => [n(i.s), n(i.p), n(i.q), n(i.u), n(i.d)]),
		v: servicos.map((i) => [n(i.s), n(i.v), n(i.q), n(i.u), n(i.d)]),
		x: parcelas.map((i) => [n(i.parcela), t(i.vencimento), n(i.valor), n(i.tipo)]),
	});
	return `${t(situacao)}.${crypto.createHash('sha1').update(conteudo).digest('hex').slice(0, 16)}`;
}

/** Situação embutida na versão ("EA.xxxx" → "EA"); null se o texto não for uma versão. */
function situacaoDaVersao(versao) {
	const m = /^([A-Z]{2})\.[0-9a-f]{16}$/.exec(String(versao || '').trim());
	return m ? m[1] : null;
}

/**
 * Lê e calcula a versão do registro `codigo`. Com `transaction`, trava a linha de cad_orca (FOR UPDATE) antes de ler os
 * itens. Devolve { versao, situacao, atualizacao } ou null se o registro não existir.
 */
async function calcular(codigo, transaction) {
	const ultima = await temUltimaAtualizacao();
	const [c] = await consultar(`
		SELECT /* versao */ SITUACAO AS versao_situacao, ${ultima ? "DATE_FORMAT(ULTIMA_ATUALIZACAO, '%Y-%m-%d %H:%i:%s')" : "''"} AS versao_atualizacao
		  FROM ${P()}_principal.cad_orca WHERE CODIGO = :codigo
		 ${transaction ? 'FOR UPDATE' : ''}`, { codigo }, transaction);
	if (!c) return null;
	const [produtos, servicos, parcelas] = [
		await consultar(`SELECT /* versao */ SEQUENCIA s, PRODUTO p, QUANTIDADE q, UNITARIO u, DESCONTO d FROM ${P()}_principal.pro_orca WHERE ORCAMENTO = :codigo ORDER BY SEQUENCIA`,
			{ codigo }, transaction),
		await consultar(`SELECT /* versao */ SEQUENCIA s, SERVICO v, QUANTIDADE q, UNITARIO u, DESCONTO d FROM ${P()}_principal.ser_orca WHERE ORCAMENTO = :codigo ORDER BY SEQUENCIA`,
			{ codigo }, transaction),
		await consultar(`SELECT /* versao */ PARCELA parcela, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') vencimento, VALOR valor, TIPO_RECEB tipo FROM ${P()}_principal.par_orca WHERE ORCAMENTO = :codigo ORDER BY PARCELA`,
			{ codigo }, transaction),
	];
	const situacao = t(c.versao_situacao);
	const atualizacao = t(c.versao_atualizacao);
	return { versao: montar({ situacao, atualizacao, produtos, servicos, parcelas }), situacao, atualizacao };
}

const ORIGENS = { SAXWEB: 'MaestriaTech', APP: 'aplicativo' };
const NOMES_SITUACAO = {
	EA: 'em aberto', RE: 'reprovado', AI: 'aprovado', AP: 'aprovado parcial', FP: 'faturado parcial', FI: 'faturado', BM: 'baixado', CA: 'cancelado',
};
const dataHoraBr = (d) => {
	const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(d || ''));
	return m ? `${m[3]}/${m[2]} às ${m[4]}:${m[5]}` : '';
};

/**
 * Quem alterou, onde e quando, quando dá para saber: a última linha da auditoria do SAX Web/aplicativo
 * (log_alteracao) e a última troca de status (log_status, que também é gravada pelo desktop), a partir da última
 * atualização do cabeçalho (com 5 s de folga). Sem nada disso, a alteração veio do SAX desktop ou de outra rotina.
 */
async function quemAlterou(codigo, atualizacao) {
	const desde = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(atualizacao || '') ? atualizacao : null;
	const [log] = await consultar(`
		SELECT DATE_FORMAT(DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora, TRIM(APELIDO) apelido, TRIM(ORIGEM) origem FROM ${P()}_xlog.log_alteracao
		 WHERE TABELA = 'cad_orca' AND REGISTRO_ID = :registro ${desde ? 'AND DATA_HORA >= DATE_SUB(:desde, INTERVAL 5 SECOND)' : ''}
		 ORDER BY ID DESC LIMIT 1`, { registro: String(codigo), desde }).catch(() => []);
	if (log) {
		const quem = log.apelido || 'outro usuário';
		const onde = ORIGENS[String(log.origem || '').toUpperCase()] || log.origem || 'MaestriaTech';
		return { quem, onde, quando: dataHoraBr(log.data_hora) };
	}
	const [st] = await consultar(`
		SELECT CONCAT(DATE_FORMAT(DATA, '%Y-%m-%d'), ' ', HORA) data_hora, TRIM(APELIDO) apelido, TRIM(COMPUTADOR) computador FROM ${P()}_xlog.log_status
		 WHERE ORC_OS_PED = :codigo ${desde ? 'AND CONCAT(DATA, \' \', HORA) >= DATE_SUB(:desde, INTERVAL 5 SECOND)' : ''}
		 ORDER BY CODIGO DESC LIMIT 1`, { codigo, desde }).catch(() => []);
	if (st) {
		const pc = String(st.computador || '');
		const onde = /^SAX Web/i.test(pc) ? 'MaestriaTech' : /^SAX App/i.test(pc) ? 'aplicativo' : `MaestriaTech desktop${pc ? ` (${pc})` : ''}`;
		return { quem: st.apelido || 'outro usuário', onde, quando: dataHoraBr(st.data_hora) };
	}
	return { quem: '', onde: 'MaestriaTech desktop ou outra rotina', quando: desde ? dataHoraBr(desde) : '' };
}

/**
 * Confere a versão enviada pelo cliente com a atual. Igual (ou sem versão no corpo) = null; diferente = o corpo do
 * 409: { codigo: 'alterado' | 'situacao', situacao, versao, message }.
 * `nome` = "Orçamento 123" para a mensagem; `transaction` trava a linha (FOR UPDATE).
 */
async function conferir(codigo, versaoCliente, { nome, transaction } = {}) {
	const enviada = String(versaoCliente || '').trim();
	if (!enviada) return null;
	const atual = await calcular(codigo, transaction);
	if (!atual) return { codigo: 'situacao', situacao: null, message: `${nome} não existe mais. Suas alterações não foram gravadas.` };
	if (atual.versao === enviada) return null;
	const q = await quemAlterou(codigo, atual.atualizacao);
	const por = [q.quem ? `por ${q.quem}` : '', q.onde ? `no ${q.onde}` : '', q.quando ? `em ${q.quando}` : ''].filter(Boolean).join(' ');
	const anterior = situacaoDaVersao(enviada);
	// Concordância: "Ordem de serviço ... alterada"
	const o = /^Ordem/i.test(String(nome || '')) ? 'a' : 'o';
	if (anterior && anterior !== atual.situacao) {
		const virou = ['AI', 'AP'].includes(atual.situacao) && anterior === 'EA' ? `foi aprovad${o} e virou pedido`
			: `passou a ${NOMES_SITUACAO[atual.situacao] || atual.situacao}`;
		return {
			codigo: 'situacao', situacao: atual.situacao, versao: atual.versao,
			message: `${nome} ${virou}${por ? ` ${por}` : ''} enquanto você editava. Suas alterações não foram gravadas.`,
		};
	}
	return {
		codigo: 'alterado', situacao: atual.situacao, versao: atual.versao,
		message: `${nome} foi alterad${o}${por ? ` ${por}` : ' por outra pessoa'} enquanto você editava. Suas alterações não foram gravadas: recarregue para ver a versão atual.`,
	};
}

module.exports = { montar, calcular, conferir, quemAlterou, situacaoDaVersao };
