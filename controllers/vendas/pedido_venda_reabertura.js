const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { lerData } = require('../../services/contabil/inventario');
const estoque = require('../../services/estoque/movimento');
const lotesServico = require('../../services/estoque/lotes');
const { PERMISSAO, SITUACOES, LOG, pode, semPermissao, dataBr, numero, paraLatin1, ehContrato } = require('./pedido_venda').interno;
const { registroDaRota, ehPedido, nomeRegistro } = require('./pedido_venda_acoes').interno;

/*
 * Pedido de venda depois de aprovado: entrega, lotes/séries e reabertura (menu de contexto de VENDAS/ORCAMENTOS.pas):
 *
 *   PUT  /pedidos_venda/:id/entrega   019.17  "Entregue": { data, hora, receptor } (DATA_ENTREGA, HORA_ENTREGA e RECEPTOR);
 *                                             receptor vazio desfaz a entrega, como o desktop
 *   GET  /pedidos_venda/:id/entrega           a entrega gravada e o setor do pedido
 *   GET  /pedidos_venda/:id/lotes_series      "Lotes/Séries": lotes separados e movimentados de cada produto (lotes_series_orca)
 *   POST /pedidos_venda/:id/reabrir   019.14  "Reabrir pedido": FI, FP ou BM volta a pedido a faturar
 *
 * Reabrir, diferenças de propósito do desktop (que zera as quantidades faturadas e apaga o vínculo com as notas mesmo
 * com nota válida, deixando faturar o pedido duas vezes):
 *   - faturado (FI/FP) com nota não cancelada: não reabre; cancele, exclua ou devolva a nota antes;
 *   - baixado manualmente (BM) com nota não cancelada: volta a "faturado em parte" (FP) e mantém o que já foi faturado;
 *   - faturado sem nenhum vínculo com nota (itens_ped_fatur): não reabre, porque não há como saber se a nota existe;
 *   - volta sem separação (o pedido é separado de novo); o desktop separava sozinho com SEPAR_AUTO_VENDA.
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const DATA_VAZIA = '1899-12-30';
const PERMISSOES = {
	entregue: { codigo: '019.17', nome: 'Entregue', caminho: PERMISSAO.estornar.caminho },
	reabrir: { codigo: '019.14', nome: 'Reabrir pedido', caminho: PERMISSAO.estornar.caminho },
};

const consultar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** Valida o corpo da entrega. Devolve { data, hora, receptor, limpar, erros }. */
function lerEntrega(corpo = {}, dia = hoje()) {
	const receptor = String(corpo.receptor ?? '').replace(/[\0\r\n\t]+/g, ' ').trim();
	if (!receptor) return { limpar: true, data: DATA_VAZIA, hora: '00:00:00', receptor: '', erros: [] };
	const erros = [];
	const data = lerData(corpo.data);
	const hora = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(corpo.hora || '')) ? `${corpo.hora}:00` : '';
	if (!data) erros.push('Informe a data da entrega.');
	else if (data > dia) erros.push('A data da entrega não pode ser posterior à data de hoje.');
	if (!hora) erros.push('Informe a hora da entrega (HH:MM).');
	if (receptor.length > 100) erros.push('O nome de quem recebeu deve ter até 100 caracteres.');
	return { limpar: false, data, hora, receptor, erros };
}

/**
 * Para onde vai o pedido reaberto. dados = { situacao, notasAtivas, vinculos, faturado, recusados }.
 * Devolve { para, manterFaturado } ou { impedimento }.
 */
function destinoReabertura({ situacao, notasAtivas = 0, vinculos = 0, faturado = 0, recusados = 0 }) {
	if (!['FI', 'FP', 'BM'].includes(situacao)) return { impedimento: 'Só pedidos faturados ou baixados podem ser reabertos.' };
	if (notasAtivas > 0) {
		if (situacao === 'BM') return { para: 'FP', manterFaturado: true };
		return { impedimento: 'O pedido tem nota fiscal válida. Cancele, exclua ou devolva a nota antes de reabrir, para não faturar duas vezes.' };
	}
	if (faturado > 0 && !vinculos) {
		return { impedimento: 'O pedido tem quantidade faturada, mas sem o vínculo com a nota. Confira no MaestriaTech desktop se a nota existe antes de reabrir.' };
	}
	return { para: recusados > 0 ? 'AP' : 'AI', manterFaturado: false };
}

/** PUT /pedidos_venda/:id/entrega { data, hora, receptor } */
module.exports.entregar = async function (req, res) {
	try {
		if (!(await pode(PERMISSOES.entregue, req))) return semPermissao(res, 'informar a entrega de pedidos de venda', PERMISSOES.entregue);
		const e = lerEntrega(req.body);
		if (e.erros.length) return res.status(422).json({ message: e.erros.join(' '), erros: e.erros });
		const resultado = await db_principal.transaction(async (transaction) => {
			const r = await registroDaRota(req, res, transaction);
			if (!r) return null;
			if (!ehPedido(r) || r.situacao === 'CA') return { status: 409, message: `Só pedidos de venda recebem a entrega: ${nomeRegistro(r)} está ${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()}.` };
			const [antes] = await consultar(`SELECT IF(DATA_ENTREGA > '1900-01-01', DATE_FORMAT(DATA_ENTREGA, '%Y-%m-%d'), '') data, TIME_FORMAT(HORA_ENTREGA, '%H:%i') hora, TRIM(RECEPTOR) receptor
				FROM ${PRI()}.cad_orca WHERE CODIGO = :codigo`, { codigo: r.codigo }, transaction);
			await executar(`UPDATE ${PRI()}.cad_orca SET DATA_ENTREGA = :data, HORA_ENTREGA = :hora, RECEPTOR = :receptor WHERE CODIGO = :codigo`,
				{ data: e.data, hora: e.hora, receptor: paraLatin1(e.receptor), codigo: r.codigo }, transaction);
			return { status: 200, r, antes };
		});
		if (!resultado) return;
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });
		const { r, antes } = resultado;
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, data_entrega: 'Data da entrega', hora_entrega: 'Hora da entrega', receptor: 'Recebido por' }, entidade: 'Pedido de venda', registroId: r.codigo, acao: 'A',
			antes: { data_entrega: antes.data ? dataBr(antes.data) : '', hora_entrega: antes.data ? antes.hora : '', receptor: antes.receptor || '' },
			depois: { data_entrega: e.limpar ? '' : dataBr(e.data), hora_entrega: e.limpar ? '' : e.hora.slice(0, 5), receptor: e.receptor },
			descricao: `nº ${r.codigo} - ${e.limpar ? 'entrega desfeita' : 'entregue'}`,
		});
		res.json({ message: e.limpar ? `Entrega do pedido ${r.codigo} desfeita.` : `Pedido ${r.codigo} entregue em ${dataBr(e.data)}, recebido por ${e.receptor}.`, codigo: r.codigo });
	} catch (erro) {
		console.error('Erro ao informar a entrega do pedido:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao informar a entrega. Nada foi gravado.' });
	}
};

/** GET /pedidos_venda/:id/entrega — a entrega gravada (para abrir a janela preenchida) e o setor do pedido (lote de montagem). */
module.exports.entrega = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const [e] = await consultar(`SELECT IF(DATA_ENTREGA > '1900-01-01', DATE_FORMAT(DATA_ENTREGA, '%Y-%m-%d'), NULL) data, TIME_FORMAT(HORA_ENTREGA, '%H:%i') hora, TRIM(RECEPTOR) receptor
			FROM ${PRI()}.cad_orca WHERE CODIGO = :codigo`, { codigo: r.codigo });
		res.json({ codigo: r.codigo, setor: Number(r.setor) || 0, data: e.data, hora: e.data ? e.hora : null, receptor: e.receptor || '' });
	} catch (erro) {
		console.error('Erro ao consultar a entrega do pedido:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar a entrega.' });
	}
};

/** GET /pedidos_venda/:id/lotes_series */
module.exports.lotesSeries = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const linhas = await consultar(`SELECT a.SEQUENCIA sequencia, a.QTDE_SEPARADA separada, a.QTDE_MOV movimentada, TRIM(b.LOTE) lote, TRIM(b.SERIE) serie,
				IF(b.DATA_VALID > '1900-01-01', DATE_FORMAT(b.DATA_VALID, '%Y-%m-%d'), NULL) validade,
				b.PRODUTO produto, TRIM(c.DESCRICAO) descricao
			FROM ${PRI()}.lotes_series_orca a
			LEFT JOIN ${PUB()}.lotes_series b ON b.CODIGO = a.LOTE_SERIE
			LEFT JOIN ${PUB()}.cad_prod c ON c.CODIGO = b.PRODUTO
			WHERE a.ORCAMENTO = :codigo ORDER BY a.SEQUENCIA, b.LOTE, b.SERIE`, { codigo: r.codigo });
		res.json({
			codigo: r.codigo,
			data: linhas.map((l) => ({ ...l, sequencia: Number(l.sequencia), produto: Number(l.produto) || 0, separada: numero(l.separada), movimentada: numero(l.movimentada), lote: l.lote || '', serie: l.serie || '', descricao: l.descricao || '' })),
		});
	} catch (erro) {
		console.error('Erro ao consultar os lotes/séries da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar os lotes/séries.' });
	}
};

/** POST /pedidos_venda/:id/reabrir */
module.exports.reabrir = async function (req, res) {
	try {
		if (!(await pode(PERMISSOES.reabrir, req))) return semPermissao(res, 'reabrir pedidos de venda', PERMISSOES.reabrir);
		const resultado = await db_principal.transaction(async (transaction) => {
			const r = await registroDaRota(req, res, transaction);
			if (!r) return null;
			if (ehContrato(r)) return { status: 409, message: 'Contratos não são reabertos por aqui: use as ações do contrato.' };
			const { codigo } = r;
			const vinculos = await consultar(`SELECT i.FATUR nota, MAX(n.NUMERO_NF) numero, MAX(IF(n.CODIGO IS NOT NULL AND n.CANCELADA <> 'S', 1, 0)) ativa
				FROM ${PRI()}.itens_ped_fatur i LEFT JOIN ${PRI()}.cad_nf n ON n.CODIGO = i.FATUR
				WHERE i.PEDIDO = :codigo AND i.COMP_VEND = 'V' GROUP BY i.FATUR`, { codigo }, transaction);
			const ativas = vinculos.filter((v) => Number(v.ativa) === 1);
			const [q] = await consultar(`SELECT
					(SELECT COUNT(*) FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :codigo) produtos,
					(SELECT COUNT(*) FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :codigo AND APROVADO = 'R') + (SELECT COUNT(*) FROM ${PRI()}.ser_orca WHERE ORCAMENTO = :codigo AND APROVADO = 'R') recusados,
					(SELECT COALESCE(SUM(QTDE_FATURADA), 0) FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :codigo) + (SELECT COALESCE(SUM(QTDE_FATURADA), 0) FROM ${PRI()}.ser_orca WHERE ORCAMENTO = :codigo) faturado`, { codigo }, transaction);
			const destino = destinoReabertura({ situacao: r.situacao, notasAtivas: ativas.length, vinculos: vinculos.length, faturado: numero(q.faturado), recusados: Number(q.recusados) });
			if (destino.impedimento) {
				const notas = ativas.length ? ` Notas: ${ativas.map((v) => v.numero || v.nota).join(', ')}.` : '';
				return { status: 409, message: `O pedido ${codigo} não foi reaberto. ${destino.impedimento}${notas}` };
			}
			if (!destino.manterFaturado) {
				for (const v of vinculos) await lotesServico.estornarLotesPedido({ pedido: codigo, nota: Number(v.nota), transaction });
				await executar(`UPDATE ${PRI()}.pro_orca SET QTDE_MOV = 0, QTDE_FATURADA = 0 WHERE ORCAMENTO = :codigo`, { codigo }, transaction);
				await executar(`UPDATE ${PRI()}.ser_orca SET QTDE_MOV = 0, QTDE_FATURADA = 0 WHERE ORCAMENTO = :codigo`, { codigo }, transaction);
				await executar(`DELETE FROM ${PRI()}.itens_ped_fatur WHERE PEDIDO = :codigo AND COMP_VEND = 'V'`, { codigo }, transaction);
				await estoque.apagarReservaLotesOrca({ orcamento: codigo }, { transaction, req });
			}
			await executar(`UPDATE ${PRI()}.pro_orca SET QTDE_SEPARADA = 0 WHERE ORCAMENTO = :codigo`, { codigo }, transaction);
			await executar(`UPDATE ${PRI()}.cad_orca SET SITUACAO = :para, SIT_SEPAR = :separ, DATA_ENTREGA = :vazia, HORA_ENTREGA = 0, DATA_BAIXA = :vazia, HORA_BAIXA = 0
				WHERE CODIGO = :codigo AND SITUACAO = :de`, { para: destino.para, separ: Number(q.produtos) ? 'N' : 'I', vazia: DATA_VAZIA, codigo, de: r.situacao }, transaction);
			return { status: 200, r, destino };
		});
		if (!resultado) return;
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });
		const { r, destino } = resultado;
		await auditoria.registrar(req, {
			...LOG, entidade: 'Pedido de venda', registroId: r.codigo, acao: 'A',
			antes: { situacao: SITUACOES[r.situacao] }, depois: { situacao: SITUACOES[destino.para] }, descricao: `REABERTURA DE PEDIDO DE VENDA - Cód.: ${r.codigo}`,
		});
		const produtos = destino.manterFaturado ? ' O que já foi faturado continua faturado.' : '';
		res.json({ message: `Pedido ${r.codigo} reaberto: ${String(SITUACOES[destino.para]).toLowerCase()}.${produtos} Separe os produtos de novo antes de faturar.`, codigo: r.codigo, situacao: destino.para });
	} catch (erro) {
		console.error('Erro ao reabrir pedido de venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao reabrir o pedido. Nada foi gravado.' });
	}
};

module.exports._interno = { lerEntrega, destinoReabertura };
