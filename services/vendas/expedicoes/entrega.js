const b = require('../../financeiro/baixa/banco');
const estoque = require('../../estoque/movimento');
const { situacaoSeparacao } = require('../separacao_faturamento/regras');
const { previsaoDoPedido } = require('../ocoren/importacao');
const t = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Mudança de situação da expedição (Entregue1Click e Aguardando1Click do TForm_Expedicoes e o TForm_ExpedicoesPendentes
 * do desktop), cada uma numa transação só (o desktop gravava comando a comando, sem transação).
 *
 * Entregar:
 *   1. as notas pendentes escolhidas recebem a data da entrega no rastreio ("Entregar todos" do desktop);
 *   2. as que continuam sem entrega saem da expedição, se o usuário confirmou (o desktop perguntava ao fechar a tela);
 *   3. a expedição passa a "Entregue", o separado das notas passa a expedido (prod_fatur_exped guarda o que foi expedido),
 *      a situação de expedição e de separação de cada nota é recalculada, o rastreio é gerado/atualizado (coleta,
 *      código = número da nota, previsão do pedido) com o histórico, e as integrações são avisadas (Precode e AnyMarket);
 *   4. os itens que baixam estoque só na expedição (ENT_SAI 'X') ganham a linha TIPO 'E' com a saída do setor, pela
 *      rotina única de estoque.
 * Voltar a aguardar desfaz 3 (menos o rastreio, como o desktop) e 4.
 *
 * Diferenças de propósito do desktop:
 *   - nota marcada como entregue atualiza o rastreio que já existe (o desktop criava outro a cada vez, e a nota podia
 *     aparecer como entregue e pendente ao mesmo tempo);
 *   - a coleta só é preenchida quando está vazia (o desktop sobrescrevia a coleta informada pela transportadora);
 *   - a expedição não termina sem nenhuma nota entregue (o desktop tirava todas e marcava "Entregue" vazia);
 *   - as notas tiradas na entrega saem só desta expedição (o desktop apagava a nota de qualquer expedição);
 *   - a separação de caixas, quando o parâmetro está ligado, continua sendo feita no SAX desktop;
 *   - Skyhub não é avisado (nenhum banco tem a integração ativa; fica no desktop).
 */

const agora = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };
const ZERO = '0000-00-00 00:00:00';
const dataBr = (iso) => String(iso || '').slice(0, 10).split('-').reverse().join('/');

/* ---------- rastreio ---------- */

async function rastreioAtual(nota, tr) {
	const [r] = await b.consultar(`SELECT CODIGO AS codigo, COD_ORCAMENTO AS pedido, TRIM(COD_RASTREIO) AS cod_rastreio,
			IF(DATA_COLETA IS NULL OR DATA_COLETA < '1900-01-01', NULL, DATE_FORMAT(DATA_COLETA, '%Y-%m-%d %H:%i:%s')) AS coleta,
			IF(DATA_ENTREGA IS NULL OR DATA_ENTREGA < '1900-01-01', NULL, DATE_FORMAT(DATA_ENTREGA, '%Y-%m-%d %H:%i:%s')) AS entrega,
			IF(DATA_PREVISAO_ENTREGA IS NULL OR DATA_PREVISAO_ENTREGA < '1900-01-01', NULL, DATE_FORMAT(DATA_PREVISAO_ENTREGA, '%Y-%m-%d %H:%i:%s')) AS previsao
		FROM ${b.PRI()}.codigo_rastreamento WHERE COD_NF = :nota ORDER BY CODIGO DESC LIMIT 1 FOR UPDATE`, { nota }, tr);
	return r || null;
}

/**
 * Grava o rastreio da nota (inclui ou atualiza o atual): `entrega` e `coleta` só preenchem o que está vazio; o código de
 * rastreio vazio vira o número da nota e a previsão vazia vem do pedido. Grava o histórico com `descricao`.
 * Devolve { codigo, mudou }.
 */
async function gravarRastreio(tr, nota, { entrega = null, coleta = null, descricao }, usuarioId) {
	const atual = await rastreioAtual(nota.codigo, tr);
	const antes = atual || { pedido: 0, cod_rastreio: '', coleta: null, entrega: null, previsao: null };
	const depois = {
		pedido: nota.pedido || Number(antes.pedido) || 0,
		cod_rastreio: String(antes.cod_rastreio || '').trim() || String(nota.numero_nf || '').trim(),
		coleta: antes.coleta || coleta, entrega: antes.entrega || entrega,
		previsao: antes.previsao || (await previsaoDoPedido(nota.pedido, tr)) || null,
	};
	const repl = {
		pedido: depois.pedido, nota: nota.codigo, cod: depois.cod_rastreio.slice(0, 20), coleta: depois.coleta || ZERO, entrega: depois.entrega || ZERO,
		previsao: depois.previsao || ZERO, agora: agora(),
	};
	let codigo;
	if (!atual) {
		codigo = Number(await b.inserir(`INSERT INTO ${b.PRI()}.codigo_rastreamento (COD_ORCAMENTO, COD_NF, COD_RASTREIO, DATA_COLETA, DATA_PREVISAO_ENTREGA, DATA_ENTREGA, DATA_CADASTRO, OBSERVACOES)
			VALUES (:pedido, :nota, :cod, :coleta, :previsao, :entrega, :agora, '')`, repl, tr));
	} else {
		codigo = Number(atual.codigo);
		await b.executar(`UPDATE ${b.PRI()}.codigo_rastreamento SET COD_ORCAMENTO = :pedido, COD_RASTREIO = :cod, DATA_COLETA = :coleta, DATA_ENTREGA = :entrega,
			DATA_PREVISAO_ENTREGA = :previsao WHERE CODIGO = :codigo`, { ...repl, codigo }, tr);
	}
	if ((await consulta.estrutura(tr)).historicoRastreio) {
		await b.inserir(`INSERT INTO ${b.PRI()}.historico_codigo_rastreamento (CODIGO_RASTREAMENTO_ID, USUARIO_ID, DATA_HORA_ACAO, DATA_HORA_ARQUIVO, ORIGEM_ACAO, TIPO_ACAO, DESCRICAO)
			VALUES (:r, :u, :agora, :agora, 'SAX_MANUAL', 'Expedição', :descricao)`, { r: codigo, u: Number(usuarioId) || 0, agora: agora(), descricao: String(descricao).slice(0, 500) }, tr);
	}
	return { codigo, mudou: !atual || depois.entrega !== antes.entrega || depois.coleta !== antes.coleta };
}

/* ---------- integrações ---------- */

/** Ignora a integração que o banco não tem (tabela ou coluna ausente), como o desktop, que só registrava no log. */
async function seExistir(rotina) {
	try {
		return await rotina();
	} catch (erro) {
		if (/doesn't exist|Unknown column|ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR/i.test(String(erro.message) + String(erro.original && erro.original.code))) return false;
		throw erro;
	}
}

async function pendencia(tr, { api, objeto, prioridade }, idObjeto, filial) {
	await b.executar(`INSERT INTO ${b.PRI()}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
		VALUES (:id, :objeto, :api, :agora, :filial, :prioridade, '', 0, '') ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`,
	{ id: idObjeto, objeto, api, agora: agora(), filial, prioridade }, tr);
	return `${api}:${objeto}`;
}

/**
 * Pendências das integrações na entrega (InserePendenciaIntegracaoPrecode/AnyMarket do desktop): Precode (expedição
 * da nota) quando a empresa integra a expedição e o pedido veio da Precode; AnyMarket (rastreio) quando a integração
 * da empresa está ativa e o pedido veio do AnyMarket.
 */
async function avisarIntegracoes(tr, nota, rastreioId) {
	if (!nota.pedido) return [];
	const geradas = [];
	const i = t.INTEGRACOES;
	if ((await consulta.estrutura(tr)).precode) {
		const ok = await seExistir(async () => (await b.consultar(`SELECT 1 FROM ${b.PRI()}.empresas e JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = :pedido
			WHERE e.FILIAL = :filial AND e.INTEGRACAO_PRECODE = 'ATIVO' AND IFNULL(e.SINCRONIZAR_NOTA_FISCAL_PRECODE, 'S') <> 'N'
				AND IFNULL(e.INTEGRAR_EXPEDICAO_PRECODE, 'N') <> 'N' AND IFNULL(o.COD_EXTERNO, 0) <> 0 AND o.PRECODE = 'S' LIMIT 1`,
		{ pedido: nota.pedido, filial: nota.filial }, tr)).length > 0);
		if (ok) geradas.push(await pendencia(tr, i.precode, nota.codigo, nota.filial));
	}
	if (rastreioId) {
		const ok = await seExistir(async () => (await b.consultar(`SELECT 1 FROM ${b.PRI()}.integracao_anymarket a JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = :pedido
			WHERE a.EMPRESA_ID = :filial AND a.ATIVO = 'S' AND IFNULL(o.COD_EXTERNO, 0) <> 0 AND o.ANYMARKET = 'S' LIMIT 1`,
		{ pedido: nota.pedido, filial: nota.filial }, tr)).length > 0);
		if (ok) geradas.push(await pendencia(tr, i.anymarket, rastreioId, nota.filial));
	}
	return geradas;
}

/* ---------- situação das notas ---------- */

async function itensDaNota(nota, tr) {
	return b.consultar(`SELECT ITEM AS item, QUANTIDADE AS quantidade, QTDE_SEPARADA AS qtde_separada, QTDE_EXPEDIDA AS qtde_expedida
		FROM ${b.PRI()}.mvto_produtos WHERE TIPO = 'F' AND CHAVE_MVTO = :nota`, { nota }, tr);
}

/** Notas da expedição com o que a entrega precisa (travadas). */
async function notasParaEntrega(codigo, tr) {
	return b.consultar(`SELECT N.CODIGO AS codigo, N.FILIAL AS filial, N.NUMERO_NF AS numero_nf, N.PEDIDO AS pedido, N.SIT_EXPED AS sit_exped, N.SIT_SEPAR AS sit_separ
		FROM ${b.PRI()}.fatur_exped FE JOIN ${b.PRI()}.cad_nf N ON N.CODIGO = FE.FATUR WHERE FE.EXPED = :codigo ORDER BY N.CODIGO FOR UPDATE`, { codigo }, tr)
		.then((l) => l.map((n) => ({ ...n, codigo: Number(n.codigo), filial: Number(n.filial) || 0, pedido: Number(n.pedido) || 0 })));
}

/** Itens com baixa de estoque na expedição (ENT_SAI 'X') e o setor que baixa: o do item ou, sem ele, o da transação. */
async function itensComBaixa(notas, tipo, tr) {
	if (!notas.length) return [];
	return b.consultar(`SELECT MP.CODIGO AS codigo, IF(IFNULL(MP.SETOR, 0) > 0, MP.SETOR, IFNULL(T.SETOR, 0)) AS setor
		FROM ${b.PRI()}.mvto_produtos MP JOIN ${b.PRI()}.cad_nf N ON N.CODIGO = MP.CHAVE_MVTO
		LEFT JOIN ${b.PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
		WHERE MP.CHAVE_MVTO IN (:notas) AND MP.TIPO = :tipo ${tipo === 'F' ? "AND MP.ENT_SAI = 'X'" : ''} ORDER BY MP.PRODUTO, MP.CODIGO`, { notas, tipo }, tr);
}

/* ---------- entregar ---------- */

/**
 * Entrega a expedição. `dados`: { data_entrega, entregar_notas: [códigos das pendentes que foram entregues],
 * retirar_pendentes: true quando o usuário confirmou tirar as que continuam sem entrega }. Sem a confirmação e com
 * pendentes, recusa com 409 e a lista (`pendentes`). Devolve { antes, entregues, retiradas, integracoes, estoque }.
 */
async function entregar(codigo, dados, { req, transacao = null }) {
	const pedido = regras.pedidoEntrega(dados);
	const usuarioId = Number(req && req.userId) || 0;
	return b.emTransacao(transacao, async (tr) => {
		const e = await consulta.estrutura(tr);
		const x = await consulta.bruta(codigo, tr, { travar: true });
		if (!x) throw regras.erro(404, `Expedição ${codigo} não encontrada.`);
		regras.exigir('entregar', x);
		// Só bloqueia quando há caixa por separar: o desktop bloqueava também a expedição sem caixa nenhuma, que nunca saía
		const exigeCaixas = (await consulta.parametros(tr)).separar_caixas;
		const caixas = exigeCaixas ? await consulta.caixasDa(codigo, tr) : { total: 0, pendentes: 0 };
		if (caixas.pendentes) {
			throw regras.erro(409, `Você deve separar as caixas para alterar a situação dessa expedição: falta(m) ${caixas.pendentes} de ${caixas.total} (a separação de caixas é feita no MaestriaTech desktop).`);
		}
		if (!e.rastreio) throw regras.erro(422, 'Este banco não tem o rastreio das notas (codigo_rastreamento). Atualize o MaestriaTech desktop.');
		const notas = await notasParaEntrega(codigo, tr);
		if (!notas.length) throw regras.erro(422, 'A expedição não tem notas.');

		// 1. Pendentes marcadas como entregues na data informada
		const rastreios = await consulta.rastreiosDas(notas.map((n) => n.codigo), tr);
		const estranhas = pedido.notas.filter((c) => !notas.some((n) => n.codigo === c));
		if (estranhas.length) throw regras.erro(422, `Nota(s) ${estranhas.join(', ')} não está(ão) nesta expedição.`);
		const marcadas = [];
		for (const n of notas.filter((nota) => pedido.notas.includes(nota.codigo) && !(rastreios.get(nota.codigo) || {}).entrega)) {
			const entrega = `${pedido.dataEntrega} 00:00:00`;
			const r = await gravarRastreio(tr, n, { entrega, descricao: `ENTREGA INFORMADA AO MARCAR A EXPEDIÇÃO ${codigo} COMO ENTREGUE - DATA ENTREGA: ${dataBr(entrega)}` }, usuarioId);
			rastreios.set(n.codigo, { codigo: r.codigo, entrega });
			marcadas.push(n.codigo);
		}

		// 2. As que continuam sem entrega saem da expedição (com a confirmação do usuário)
		const pendentes = notas.filter((n) => !(rastreios.get(n.codigo) || {}).entrega);
		if (pendentes.length && !pedido.retirarPendentes) {
			throw regras.erro(409, `Há ${pendentes.length} nota(s) sem a entrega informada. Ao finalizar, elas serão retiradas da expedição e uma nova expedição deverá ser feita com ela(s).`,
				{ pendentes: pendentes.map((n) => n.codigo) });
		}
		const entregues = notas.filter((n) => !pendentes.includes(n));
		if (!entregues.length) throw regras.erro(422, 'Nenhuma nota da expedição tem a entrega informada: informe a data da entrega das notas entregues.');
		if (pendentes.length) {
			await b.executar(`DELETE FROM ${b.PRI()}.fatur_exped WHERE EXPED = :codigo AND FATUR IN (:pendentes)`, { codigo, pendentes: pendentes.map((n) => n.codigo) }, tr);
		}

		// 3. Situação, quantidades expedidas, notas, rastreio e integrações
		const ids = entregues.map((n) => n.codigo);
		await b.executar(`UPDATE ${b.PRI()}.expedicoes SET SITUACAO = 'E' WHERE CODIGO = :codigo`, { codigo }, tr);
		await b.executar(`INSERT INTO ${b.PRI()}.prod_fatur_exped (EXPED, FATUR, ITEM, QTDE_EXPEDIDA)
			SELECT :codigo, CHAVE_MVTO, ITEM, QTDE_SEPARADA FROM ${b.PRI()}.mvto_produtos WHERE QTDE_SEPARADA > 0 AND TIPO = 'F' AND CHAVE_MVTO IN (:ids)
			ON DUPLICATE KEY UPDATE QTDE_EXPEDIDA = VALUES(QTDE_EXPEDIDA)`, { codigo, ids }, tr);
		await estoque.expedirSeparadoFaturamentos({ faturamentos: ids }, { transaction: tr, req });
		const integracoes = [];
		for (const n of entregues) {
			await b.executar(`DELETE FROM ${b.PRI()}.fatur_exped WHERE FATUR = :nota AND EXPED <> :codigo
				AND EXPED IN (SELECT CODIGO FROM ${b.PRI()}.expedicoes WHERE SITUACAO = 'A')`, { nota: n.codigo, codigo }, tr);
			const itens = await itensDaNota(n.codigo, tr);
			const sitExped = regras.situacaoExpedicaoNota(itens);
			const sitSepar = itens.length ? situacaoSeparacao(itens) : 'I';
			await b.executar(`UPDATE ${b.PRI()}.cad_nf SET SIT_EXPED = :e, SIT_SEPAR = :s WHERE CODIGO = :nota`, { e: sitExped, s: sitSepar, nota: n.codigo }, tr);
			const r = await gravarRastreio(tr, n, { coleta: agora(), descricao: 'RASTREIO GERADO/ATUALIZADO AO MARCAR EXPEDIÇÃO COMO ENTREGUE' }, usuarioId);
			integracoes.push(...await avisarIntegracoes(tr, n, r.codigo));
		}

		// 4. Estoque dos itens que baixam na expedição
		const movimentos = [];
		for (const item of await itensComBaixa(ids, 'F', tr)) {
			const m = await estoque.expedirItemFaturamento({ codigoMvto: item.codigo, setor: Number(item.setor), expedicao: codigo }, { transaction: tr, req });
			if (m) movimentos.push(m);
		}
		return { antes: x, entregues: ids, marcadas, retiradas: pendentes.map((n) => n.codigo), integracoes, estoque: movimentos.length, semCaixas: exigeCaixas && !caixas.total };
	});
}

/* ---------- voltar a aguardar ---------- */

/**
 * Volta a expedição entregue para "Aguardando entrega": devolve ao separado o que ela expediu, apaga o registro dos
 * produtos expedidos, devolve o estoque das linhas TIPO 'E' e recalcula a situação das notas. O rastreio e as notas
 * tiradas na entrega não voltam (como o desktop). Devolve { antes, notas, estoque }.
 */
async function aguardar(codigo, { req, transacao = null }) {
	return b.emTransacao(transacao, async (tr) => {
		const x = await consulta.bruta(codigo, tr, { travar: true });
		if (!x) throw regras.erro(404, `Expedição ${codigo} não encontrada.`);
		regras.exigir('aguardar', x);
		const notas = await notasParaEntrega(codigo, tr);
		const ids = notas.map((n) => n.codigo);
		const expedidos = await b.consultar(`SELECT FATUR AS faturamento, ITEM AS item, QTDE_EXPEDIDA AS quantidade FROM ${b.PRI()}.prod_fatur_exped WHERE EXPED = :codigo`, { codigo }, tr);
		for (const p of expedidos) await estoque.devolverExpedidoItemFaturamento(p, { transaction: tr, req });
		await b.executar(`DELETE FROM ${b.PRI()}.prod_fatur_exped WHERE EXPED = :codigo`, { codigo }, tr);
		let devolvidos = 0;
		for (const item of await itensComBaixa(ids, 'E', tr)) {
			if (await estoque.estornarExpedicaoItem({ codigoMvto: item.codigo, setorDesktop: Number(item.setor), expedicao: codigo }, { transaction: tr, req })) devolvidos += 1;
		}
		for (const n of notas) {
			const itens = await itensDaNota(n.codigo, tr);
			const sitExped = regras.situacaoExpedicaoEstorno(itens);
			const sitSepar = itens.length ? situacaoSeparacao(itens) : 'I';
			await b.executar(`UPDATE ${b.PRI()}.cad_nf SET SIT_EXPED = :e, SIT_SEPAR = :s WHERE CODIGO = :nota`, { e: sitExped, s: sitSepar, nota: n.codigo }, tr);
		}
		await b.executar(`UPDATE ${b.PRI()}.expedicoes SET SITUACAO = 'A' WHERE CODIGO = :codigo`, { codigo }, tr);
		return { antes: x, notas: ids, estoque: devolvidos };
	});
}

module.exports = { entregar, aguardar, gravarRastreio, avisarIntegracoes };
