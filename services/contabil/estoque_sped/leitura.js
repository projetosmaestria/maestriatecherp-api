const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const unidades = require('../../estoque/unidades');
const { tipoItem, doBlocoK, MAQUINA } = require('../../sped_fiscal/tipo_item');
const { n } = require('./regras');

/*
 * Estoque do bloco K: leitura (docs/sped_fiscal/bloco_k.md). Tudo na unidade base do produto, a UNID_INV do 0200.
 *   estoque numa data   estoque de hoje nos setores da empresa − os movimentos depois da data, a mesma conta do Extrato de
 *                       produtos e da Movimentação de estoque (o histórico antigo não está todo nos movimentos);
 *   fora da conta       setor de dropship (a mercadoria está no fornecedor), movimento cancelado, o que não mexe no estoque
 *                       (X) e o TIPO I (diferença do inventário, que não muda o saldo).
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const dataSql = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
const DO_SETOR = "s.FILIAL = :filial AND IFNULL(s.DROPSHIP, 'N') <> 'S'";
const mesDe = (data) => Number(data.slice(0, 4)) * 100 + Number(data.slice(5, 7));

async function lerEmpresa(filial, transaction) {
	const [e] = await b.consultar(`SELECT e.FILIAL filial, e.CNAE cnae, e.REGIME_TRIBUT regime, (SELECT ep.sped_bloco_k FROM ${PRI}.empresa_parametros ep WHERE ep.empresa_id = e.FILIAL LIMIT 1) leiaute
		FROM ${PRI}.empresas e WHERE e.FILIAL = :filial`, { filial }, transaction);
	return e ? { filial: n(e.filial), cnae: String(e.cnae || '').trim(), simples: ['S', 'SE'].includes(String(e.regime || '').trim().toUpperCase()), leiaute: e.leiaute } : null;
}

/** Produtos do bloco K: Map código → TIPO_ITEM; maquinas = Set dos Máquina/Ferramenta sem o "Tipo no SPED". */
async function lerProdutos(transaction) {
	const linhas = await b.consultar(`SELECT CODIGO codigo, TIPO, TIPO_ITEM_SPED FROM ${PUB}.cad_prod WHERE CODIGO > 0`, {}, transaction);
	const tipos = new Map();
	const maquinas = new Set();
	for (const l of linhas) {
		if (doBlocoK(l)) tipos.set(n(l.codigo), tipoItem(l));
		else if (n(l.TIPO) === MAQUINA && !l.TIPO_ITEM_SPED) maquinas.add(n(l.codigo));
	}
	return { tipos, maquinas };
}

/** Estoque da empresa em cada data (fim de mês, AAAA-MM-DD): Map data → Map produto → quantidade. */
async function lerEstoques(filial, datas, transaction) {
	const atual = await b.consultar(`SELECT ps.PRODUTO produto, SUM(${unidades.sql.saldoBase('ps', 'ups')}) quantidade FROM ${PRI}.prod_setor ps
		JOIN ${PRI}.setores s ON s.CODIGO = ps.SETOR LEFT JOIN ${PUB}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
		WHERE ${DO_SETOR} AND ps.LIG_COD_REFERENCIA = 0 AND ps.PRODUTO > 0 GROUP BY ps.PRODUTO`, { filial }, transaction);
	const depois = await b.consultar(`SELECT m.PRODUTO produto, YEAR(m.DATA_MVTO) * 100 + MONTH(m.DATA_MVTO) mes, SUM(IF(m.ENT_SAI = 'E', m.QUANTIDADE, -m.QUANTIDADE)) quantidade
		FROM ${PRI}.mvto_produtos m JOIN ${PRI}.setores s ON s.CODIGO = m.SETOR
		WHERE ${DO_SETOR} AND m.DATA_MVTO > :primeira AND m.ENT_SAI IN ('E', 'S') AND IFNULL(m.CANCELADA, 'N') <> 'S' AND m.TIPO <> 'I' AND m.PRODUTO > 0
		GROUP BY m.PRODUTO, YEAR(m.DATA_MVTO) * 100 + MONTH(m.DATA_MVTO)`, { filial, primeira: [...datas].sort()[0] }, transaction);
	const saida = new Map();
	for (const data of datas) {
		const saldo = new Map(atual.map((l) => [n(l.produto), n(l.quantidade)]));
		for (const l of depois) if (n(l.mes) > mesDe(data)) saldo.set(n(l.produto), n(saldo.get(n(l.produto))) - n(l.quantidade));
		saida.set(data, saldo);
	}
	return saida;
}

/**
 * Movimentos de mercadoria em poder de terceiros até a data. O acerto manual não tem empresa: entra quando há uma empresa
 * só; com várias, fica de fora e é contado em semEmpresa.
 */
async function lerTerceiros(filial, ate, transaction) {
	const [ativas] = await b.consultar(`SELECT COUNT(*) total FROM ${PRI}.empresas WHERE FILIAL > 0 AND COALESCE(ATIVO, 'S') <> 'N'`, {}, transaction);
	const unica = n(ativas && ativas.total) <= 1;
	const linhas = await b.consultar(`SELECT ms.CHAVE_MVTO nota, ms.PRODUTO produto, CONCAT(IF(ms.CLI_FOR = 'F', 'F', 'C'), ms.COD_CLI_FOR) participante, ms.QUANTIDADE quantidade, ${dataSql('ms.DATA_MVTO')} data,
			IF(ms.CHAVE_MVTO > 0 AND t.ENT_SAI IN ('E', 'S'), t.ENT_SAI, ms.ENT_SAI) sentido, m.CFOP cfop, IF(m.CANCELADA = 'S', 'X', m.ENT_SAI) no_estoque, m.QUANTIDADE qtd_estoque
		FROM ${PRI}.mvto_saldos ms
		LEFT JOIN ${PRI}.cad_nf nf ON ms.CHAVE_MVTO > 0 AND nf.CODIGO = ms.CHAVE_MVTO
		LEFT JOIN ${PRI}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL
		LEFT JOIN ${PRI}.mvto_produtos m ON ms.CHAVE_MVTO > 0 AND m.CHAVE_MVTO = ms.CHAVE_MVTO AND m.TIPO = 'F' AND m.ITEM = ms.ITEM AND m.PRODUTO = ms.PRODUTO
		WHERE ms.DATA_MVTO <= :ate AND ms.PRODUTO > 0 AND ms.COD_CLI_FOR > 0
			AND (ms.CHAVE_MVTO = 0 OR (nf.FILIAL = :filial AND IFNULL(nf.CANCELADA, 'N') <> 'S'))`, { filial, ate }, transaction);
	const manuais = linhas.filter((l) => !n(l.nota));
	return {
		movimentos: (unica ? linhas : linhas.filter((l) => n(l.nota))).map((l) => ({
			produto: n(l.produto), participante: l.participante, sentido: l.sentido, quantidade: n(l.quantidade), data: l.data, cfop: l.cfop,
			no_estoque: l.no_estoque === 'E' ? n(l.qtd_estoque) : l.no_estoque === 'S' ? -n(l.qtd_estoque) : 0,
		})),
		semEmpresa: unica ? 0 : manuais.length,
	};
}

/** Inventário encerrado da empresa com a data final pedida; null se não houver. */
async function lerInventario(filial, data, transaction) {
	const [i] = await b.consultar(`SELECT CODIGO codigo FROM ${PRI}.inventarios WHERE FILIAL = :filial AND SITUACAO = 'E' AND CODIGO > 0 AND DATA_FINAL = :data ORDER BY ID DESC LIMIT 1`, { filial, data }, transaction);
	if (!i) return null;
	const itens = await b.consultar(`SELECT PRODUTO produto, SUM(QUANTIDADE) quantidade FROM ${PRI}.itens_inventario WHERE FILIAL = :filial AND INVENTARIO = :codigo AND PRODUTO > 0 GROUP BY PRODUTO`, { filial, codigo: i.codigo }, transaction);
	return { codigo: n(i.codigo), itens: new Map(itens.map((l) => [n(l.produto), n(l.quantidade)])) };
}

/** O SPED Fiscal transmitido do mês levou o bloco K desta apuração? */
async function transmitidas(filial, transaction) {
	const linhas = await b.consultar(`SELECT ANO ano, MES mes, TOTAIS totais FROM ${PRI}.sped_geracao WHERE FILIAL = :filial AND SITUACAO = 'T'`, { filial }, transaction);
	const ids = new Set();
	for (const l of linhas) {
		let k = null;
		try { k = JSON.parse(l.totais || '{}').resumo.blocoK; } catch (e) { /* geração sem totais: não levou o bloco K */ }
		if (k && k.apuracao) ids.add(n(k.apuracao));
	}
	return ids;
}

module.exports = { PRI, PUB, dataSql, lerEmpresa, lerProdutos, lerEstoques, lerTerceiros, lerInventario, transmitidas };
