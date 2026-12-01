const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const titulos = require('./contrato_titulos');

/*
 * Reajuste de contratos de venda (cad_orca TIPO 4) do SAX Web. O desktop não tem reajuste de contrato de venda
 * (VENDAS/ReajusteContratos.pas é uma cópia da tela de lote de pedidos e não reajusta nada; só cad_orca.ULTIMO_REAJUSTE
 * é usado, no aviso de 12 meses de _Shared/Funcoes.pas:5290): a regra foi definida com o usuário (decisão 7a de 15/11/2026).
 *
 *   - multiplica o valor do contrato: unitário, desconto e total dos itens (pro_orca/ser_orca) e os totais do cabeçalho;
 *   - parcelas (par_orca) com vencimento a partir da data informada, não faturadas, cujo título está em aberto ou ainda
 *     não existe: valor × fator (2 casas);
 *   - títulos ligados a essas parcelas (ct_receb.PARCELA_ID) sem nada pago, fora de remessa e de agrupamento: o mesmo valor;
 *   - títulos pagos, parciais, em remessa ou agrupados NÃO mudam (a parcela deles também fica como está);
 *   - os impostos do contrato são multiplicados pelo mesmo fator (não recalculados pelo serviço de tributação);
 *   - grava ULTIMO_REAJUSTE e o histórico em contrato_reajuste (tabela do SAX Web).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const FIN = () => `${P()}_financeiro`;
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const arred = (v, c = 2) => Math.round((Number(v) || 0) * 10 ** c) / 10 ** c;
const numero = (v) => Number(v) || 0;

/** Prévia de um contrato: valor antes/depois, parcelas e títulos que mudam e os que ficam. */
async function calcular(codigo, { fator, aPartir }, transaction) {
	const [c] = await consultar(`SELECT TOTAL_GERAL total FROM ${PRI()}.cad_orca WHERE CODIGO = :codigo`, { codigo }, transaction);
	const linhas = await titulos.parcelasComTitulo(codigo, transaction);
	const parcelas = [];
	const tits = [];
	const ignoradas = [];
	for (const l of linhas) {
		if (!l.vencimento || l.vencimento < aPartir) continue;
		if (l.faturado === 'S') { ignoradas.push({ parcela: Number(l.parcela), motivo: 'faturada' }); continue; }
		if (l.titulo) {
			if (numero(l.valor_pago) > 0) { ignoradas.push({ parcela: Number(l.parcela), motivo: `título ${l.documento} pago ou parcial` }); continue; }
			if (l.em_remessa === 'S' || numero(l.agrupado) > 0) { ignoradas.push({ parcela: Number(l.parcela), motivo: `título ${l.documento} em remessa ou agrupado` }); continue; }
			tits.push({ codigo: Number(l.titulo), documento: l.documento, antes: numero(l.valor_titulo), depois: arred(numero(l.valor_titulo) * fator) });
		}
		parcelas.push({ id: Number(l.parcela_id), parcela: Number(l.parcela), vencimento: l.vencimento, antes: numero(l.valor), depois: arred(numero(l.valor) * fator) });
	}
	const antes = numero(c && c.total);
	return { valor_antes: antes, valor_depois: arred(antes * fator), parcelas, titulos: tits, ignoradas };
}

/** Multiplica itens, serviços e totais do contrato pelo fator. */
async function aplicarNosItens(codigo, fator, transaction) {
	await executar(`UPDATE ${PRI()}.pro_orca SET UNITARIO = ROUND(UNITARIO * :f, 4), DESCONTO = ROUND(DESCONTO * :f, 2),
		TOTAL_LIQ = ROUND(QUANTIDADE * ROUND(UNITARIO * :f, 4) - ROUND(DESCONTO * :f, 2), 2) WHERE ORCAMENTO = :codigo`, { f: fator, codigo }, transaction);
	await executar(`UPDATE ${PRI()}.ser_orca SET UNITARIO = ROUND(UNITARIO * :f, 4), DESCONTO = ROUND(DESCONTO * :f, 2) WHERE ORCAMENTO = :codigo`, { f: fator, codigo }, transaction);
	await executar(`UPDATE ${PRI()}.cad_orca SET
		TOTAL_PRODUTOS = (SELECT COALESCE(ROUND(SUM(p.QUANTIDADE * p.UNITARIO), 2), 0) FROM ${PRI()}.pro_orca p WHERE p.ORCAMENTO = :codigo),
		DESC_PROD = (SELECT COALESCE(SUM(p.DESCONTO), 0) FROM ${PRI()}.pro_orca p WHERE p.ORCAMENTO = :codigo),
		TOTAL_SERVICOS = (SELECT COALESCE(ROUND(SUM(s.QUANTIDADE * s.UNITARIO), 2), 0) FROM ${PRI()}.ser_orca s WHERE s.ORCAMENTO = :codigo),
		DESC_SERV = (SELECT COALESCE(SUM(s.DESCONTO), 0) FROM ${PRI()}.ser_orca s WHERE s.ORCAMENTO = :codigo),
		TOTAL_IPI = ROUND(TOTAL_IPI * :f, 2), VALOR_ICMS_SUB = ROUND(VALOR_ICMS_SUB * :f, 2), ISSQN = ROUND(ISSQN * :f, 2),
		TOTAL_GERAL = ROUND(TOTAL_GERAL * :f, 2)
		WHERE CODIGO = :codigo`, { f: fator, codigo }, transaction);
}

/** Grava a prévia calculada (dentro da transação do reajuste). */
async function gravar(previa, { fator, data }, transaction) {
	await aplicarNosItens(previa.codigo, fator, transaction);
	for (const p of previa.parcelas) await executar(`UPDATE ${PRI()}.par_orca SET VALOR = :v WHERE CODIGO = :id AND FATURADO = 'N'`, { v: p.depois, id: p.id }, transaction);
	// Só título sem nada pago (a conferência é repetida no WHERE)
	for (const t of previa.titulos) await executar(`UPDATE ${FIN()}.ct_receb SET VALOR = :v WHERE CODIGO = :id AND NOT (VALOR_PAGO > 0) AND EM_REMESSA <> 'S'`, { v: t.depois, id: t.codigo }, transaction); // baixas-somente-leitura
	await executar(`UPDATE ${PRI()}.cad_orca SET ULTIMO_REAJUSTE = :data WHERE CODIGO = :codigo`, { data, codigo: previa.codigo }, transaction);
}

/** Histórico do reajuste (contrato_reajuste, tabela do SAX Web; sem a tabela, só a observação e a auditoria). */
async function registrarHistorico(h, transaction) {
	const [t] = await consultar(`SELECT 1 ok FROM information_schema.TABLES WHERE TABLE_SCHEMA = :b AND TABLE_NAME = 'contrato_reajuste'`, { b: PRI() }, transaction);
	if (!t) return;
	await executar(`
		INSERT INTO ${PRI()}.contrato_reajuste (CONTRATO_ID, DATA, HORA, USUARIO_ID, PERCENTUAL, INDICE, VALOR_ANTES, VALOR_DEPOIS, PARCELAS, TITULOS, OBSERVACAO)
		VALUES (:contrato, :data, :hora, :usuario, :percentual, :indice, :antes, :depois, :parcelas, :titulos, :observacao)`,
	{
		contrato: h.contrato, data: h.quando.data, hora: h.quando.hora, usuario: h.usuario || null, percentual: arred(h.percentual, 4), indice: h.indice || null,
		antes: arred(h.antes), depois: arred(h.depois), parcelas: h.parcelas || 0, titulos: h.titulos || 0, observacao: (h.observacao || '').slice(0, 255),
	}, transaction);
}

function resumir(contratos) {
	const ok = contratos.filter((c) => !c.bloqueio);
	return {
		contratos: ok.length, bloqueados: contratos.length - ok.length,
		valor_antes: arred(ok.reduce((s, c) => s + c.valor_antes, 0)), valor_depois: arred(ok.reduce((s, c) => s + c.valor_depois, 0)),
		parcelas: ok.reduce((s, c) => s + c.parcelas.length, 0), titulos: ok.reduce((s, c) => s + c.titulos.length, 0),
		ignoradas: ok.reduce((s, c) => s + c.ignoradas.length, 0),
	};
}

module.exports = { calcular, gravar, aplicarNosItens, registrarHistorico, resumir };
