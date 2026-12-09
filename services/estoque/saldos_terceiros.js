const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Movimentos de saldo/R.M.A. de produtos de um cliente ou fornecedor (principal.mvto_saldos), como a janela do
 * SAX desktop _Shared/SaldoCliFor.pas, aberta pelo menu de contexto da consulta de clientes (001.17) e da de
 * fornecedores (002.11). Usado por GET /cliente/:id/saldos e GET /fornecedor/:id/saldos.
 *
 *   await saldosTerceiros.consultar(req, { cliFor: 'F', codigo: 458, query: req.query })
 *
 * Filtros (query): data_inicial, data_final (AAAA-MM-DD), texto (código ou descrição do produto), limit, offset.
 * A quantidade fica gravada na unidade base (QUANTIDADE); o movimento mostra a da unidade usada (÷ FATOR_QTDE), e o
 * saldo por produto, a soma na unidade base. Movimento de nota segue as empresas liberadas ao usuário; o lançado
 * sem nota (CHAVE_MVTO = 0) não pertence a uma empresa e aparece sempre.
 */

const n = (v) => Number(v) || 0;
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};

async function consultar(req, { cliFor, codigo, query = {} }) {
	const pri = bancoEmpresa.banco('principal');
	const limit = Math.min(Math.max(parseInt(query.limit, 10) || 100, 1), 500);
	const offset = Math.max(parseInt(query.offset, 10) || 0, 0);
	const r = { cliFor: cliFor === 'F' ? 'F' : 'C', codigo: Number(codigo) || 0, limit, offset };

	let where = 'ms.CLI_FOR = :cliFor AND ms.COD_CLI_FOR = :codigo';
	const inicial = dataValida(query.data_inicial);
	const final = dataValida(query.data_final);
	if (inicial) { where += ' AND ms.DATA_MVTO >= :inicial'; r.inicial = inicial; }
	if (final) { where += ' AND ms.DATA_MVTO <= :final'; r.final = final; }
	const texto = String(query.texto || '').trim();
	if (texto) {
		where += /^\d+$/.test(texto) ? ' AND (ms.PRODUTO = :produto OR p.DESCRICAO LIKE :busca)' : ' AND p.DESCRICAO LIKE :busca';
		r.produto = Number(texto) || 0;
		r.busca = `%${texto}%`;
	}
	const condicaoFilial = await filiais.condicao(req, 'nfx.FILIAL');
	if (condicaoFilial) where += ` AND (ms.CHAVE_MVTO = 0 OR EXISTS (SELECT 1 FROM ${pri}.cad_nf nfx WHERE nfx.CODIGO = ms.CHAVE_MVTO${condicaoFilial}))`;

	const base = `FROM ${pri}.mvto_saldos ms LEFT JOIN cad_prod p ON p.CODIGO = ms.PRODUTO WHERE ${where}`;
	const sql = (s) => publico.query(s, { replacements: r, type: QueryTypes.SELECT });
	const [porProduto, [{ total }], movimentos] = await Promise.all([
		sql(`SELECT ms.PRODUTO produto, MAX(TRIM(p.DESCRICAO)) descricao,
				(SELECT TRIM(u.SIGLA) FROM unid_prod u WHERE u.PRODUTO = ms.PRODUTO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1 LIMIT 1) unidade,
				SUM(IF(ms.ENT_SAI = 'E', ms.QUANTIDADE, -ms.QUANTIDADE)) saldo, MAX(ms.DATA_MVTO) ultimo
			${base} GROUP BY ms.PRODUTO HAVING ROUND(saldo, 4) <> 0 ORDER BY descricao LIMIT 500`),
		sql(`SELECT COUNT(*) total ${base}`),
		sql(`SELECT ms.CODIGO codigo, ms.DATA_MVTO data, TIME_FORMAT(ms.HORA_MVTO, '%H:%i') hora, ms.ENT_SAI ent_sai, ms.PRODUTO produto,
				TRIM(p.DESCRICAO) descricao, TRIM(ms.UNIDADE) unidade,
				ms.QUANTIDADE / IF(ms.FATOR_QTDE > 0, ms.FATOR_QTDE, 1) quantidade, ms.VALOR_UNITARIO unitario,
				ms.CUSTO_MEDIO * IF(ms.FATOR_QTDE > 0, ms.FATOR_QTDE, 1) custo_medio,
				ms.CHAVE_MVTO nota_codigo, TRIM(CAST(ms.HISTORICO AS CHAR)) historico,
				IF(ms.CHAVE_MVTO > 0, nf.NUMERO_NF, NULL) nota, TRIM(s.NOME) serie
			FROM ${pri}.mvto_saldos ms
			LEFT JOIN cad_prod p ON p.CODIGO = ms.PRODUTO
			LEFT JOIN ${pri}.cad_nf nf ON nf.CODIGO = ms.CHAVE_MVTO AND ms.CHAVE_MVTO > 0
			LEFT JOIN ${pri}.series s ON s.CODIGO = nf.SERIE
			WHERE ${where}
			ORDER BY ms.DATA_MVTO DESC, ms.HORA_MVTO DESC, ms.CODIGO DESC LIMIT :limit OFFSET :offset`),
	]);
	return {
		limit, offset,
		saldo_por_produto: porProduto.map((x) => ({ ...x, saldo: n(x.saldo), ultimo: dataIso(x.ultimo) })),
		total: n(total),
		data: movimentos.map((m) => ({ ...m, quantidade: n(m.quantidade), unitario: n(m.unitario), custo_medio: n(m.custo_medio), data: dataIso(m.data) })),
	};
}

module.exports = { consultar };
