const espelho = require('./espelho_fiscal');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { QueryTypes } = require('sequelize');

/*
 * Auditoria do espelho fiscal (decisão 6 de docs/sped_fiscal/espelho_fiscal.md). O "Auditar notas" do desktop
 * (AuditarNotas.pas) só consultava e editava; aqui a API aponta, por mês e empresas liberadas, as notas do espelho que
 * o SPED Fiscal leria com problema:
 * - totais: total dos produtos, base e valor do ICMS e valor do IPI da nota × soma dos itens (tolerância de R$ 0,05);
 * - situação: cancelada no faturamento e normal no espelho, ou o contrário;
 * - chave de acesso: NF-e/CT-e/NFC-e (modelos 55, 57, 65) sem chave, com dígito verificador errado ou com modelo,
 *   número diferentes da nota (a série só nas saídas: na entrada a série gravada é a do cadastro interno);
 * - CFOP × entrada/saída: item com CFOP de saída (5, 6, 7) em nota de entrada, ou de entrada (1, 2, 3) em nota de saída;
 * - CST × regime: nas saídas, empresa do Simples Nacional com CST de 2 dígitos ou empresa do regime normal com CSOSN;
 * - nota sem itens: nota normal, fora de complemento, sem produtos nem serviços no espelho.
 * Notas canceladas só entram na regra de situação. Transações de complemento (TIPO L e H) não têm itens: ficam fora de
 * totais e de "sem itens".
 */

const PRI = bancoEmpresa.banco('principal');
const TOLERANCIA = 0.05;
const LIMITE = 1000; // notas devolvidas com os detalhes (as contagens por regra são de todas)

const REGRAS = {
	totais: 'Totais da nota diferentes da soma dos itens',
	situacao: 'Situação diferente do faturamento',
	chave: 'Chave de acesso inválida',
	cfop: 'CFOP incompatível com entrada/saída',
	cst: 'CST incompatível com o regime da empresa',
	sem_itens: 'Nota sem itens',
};

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const moeda = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const texto = (v) => String(v ?? '').trim();

const PERIODO = 'N.FILIAL IN (:filiais) AND N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim';
const NORMAL = "COALESCE(N.CANCELADA, 'N') <> 'S' AND COALESCE(N.SITUACAO_NFE, '') <> 'C'";
const SEM_COMPLEMENTO = "COALESCE(T.TIPO, '') NOT IN ('L', 'H')";
const TRANSACAO = () => `LEFT JOIN ${PRI}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO`;

/** Dígito verificador da chave de acesso (módulo 11, pesos 2 a 9 da direita para a esquerda). */
function digitoChave(chave43) {
	let soma = 0;
	let peso = 2;
	for (let i = chave43.length - 1; i >= 0; i -= 1) {
		soma += Number(chave43[i]) * peso;
		peso = peso === 9 ? 2 : peso + 1;
	}
	const resto = soma % 11;
	return resto < 2 ? 0 : 11 - resto;
}

/** Problema da chave de acesso, ou '' se ela está certa. */
function problemaChave({ chave, modelo, serie, numero, ent_sai: entSai }) {
	const c = texto(chave);
	if (!c) return 'sem chave de acesso';
	if (!/^\d{44}$/.test(c)) return `chave com ${c.replace(/\D/g, '').length === 44 ? 'caracteres inválidos' : `${c.length} caracteres (são 44 dígitos)`}`;
	if (digitoChave(c.slice(0, 43)) !== Number(c[43])) return 'dígito verificador errado';
	const erros = [];
	if (Number(c.slice(20, 22)) !== Number(modelo)) erros.push(`modelo ${c.slice(20, 22)} na chave`);
	if (entSai === 'S' && /^\d+$/.test(texto(serie)) && Number(c.slice(22, 25)) !== Number(serie)) erros.push(`série ${Number(c.slice(22, 25))} na chave`);
	if (n(numero) && Number(c.slice(25, 34)) !== n(numero)) erros.push(`número ${Number(c.slice(25, 34))} na chave`);
	return erros.length ? `${erros.join(', ')}, diferente da nota` : '';
}

async function regraTotais(repl) {
	const linhas = await consultar(`SELECT N.CODIGO codigo, N.TOTAL_PRODUTOS nota_produtos, N.BASE_ICMS nota_base_icms, N.VALOR_ICMS nota_icms,
			N.VALOR_IPI nota_ipi, I.produtos, I.base_icms, I.icms, I.ipi
		FROM ${PRI}.cad_nf_espelho N ${TRANSACAO()}
		JOIN (SELECT P.CHAVE_MVTO, SUM(P.TOTAL) produtos, SUM(COALESCE(X.BASE_ICMS, 0)) base_icms, SUM(COALESCE(X.VALOR_ICMS, 0)) icms,
				SUM(COALESCE(X.VALOR_IPI, 0)) ipi
			FROM ${PRI}.mvto_produtos_espelho P
			JOIN ${PRI}.cad_nf_espelho N ON N.CODIGO = P.CHAVE_MVTO
			LEFT JOIN ${PRI}.mvto_tributos_espelho X ON X.CHAVE_MVTO = P.CHAVE_MVTO AND X.PROD_SERV = 'P' AND X.ITEM = P.ITEM
			WHERE ${PERIODO}
			GROUP BY P.CHAVE_MVTO) I ON I.CHAVE_MVTO = N.CODIGO
		WHERE ${PERIODO} AND ${NORMAL} AND ${SEM_COMPLEMENTO}`, repl);
	const campos = [['produtos', 'Total dos produtos'], ['base_icms', 'Base do ICMS'], ['icms', 'Valor do ICMS'], ['ipi', 'Valor do IPI']];
	return linhas.flatMap((l) => campos
		.filter(([c]) => Math.abs(n(l[`nota_${c}`]) - n(l[c])) > TOLERANCIA)
		.map(([c, rotulo]) => ({ codigo: l.codigo, regra: 'totais', texto: `${rotulo}: nota ${moeda(l[`nota_${c}`])} · itens ${moeda(l[c])}` })));
}

async function regraSituacao(repl) {
	const sit = (a) => `IF(COALESCE(${a}.CANCELADA, 'N') = 'S' OR COALESCE(${a}.SITUACAO_NFE, '') = 'C', 'C', 'N')`;
	const linhas = await consultar(`SELECT N.CODIGO codigo, ${sit('N')} espelho, ${sit('O')} faturamento
		FROM ${PRI}.cad_nf_espelho N JOIN ${PRI}.cad_nf O ON O.CODIGO = N.CODIGO
		WHERE ${PERIODO} AND ${sit('N')} <> ${sit('O')}`, repl);
	const nome = { C: 'cancelada', N: 'normal' };
	return linhas.map((l) => ({ codigo: l.codigo, regra: 'situacao', texto: `${nome[l.espelho]} no espelho e ${nome[l.faturamento]} no faturamento` }));
}

async function regraChave(repl) {
	const linhas = await consultar(`SELECT N.CODIGO codigo, N.CHAVE_NFE chave, TRIM(S.MODELO) modelo, TRIM(S.SERIE) serie, N.NUMERO_NF numero, T.ENT_SAI ent_sai
		FROM ${PRI}.cad_nf_espelho N LEFT JOIN ${PRI}.series S ON S.CODIGO = N.SERIE ${TRANSACAO()}
		WHERE ${PERIODO} AND ${NORMAL} AND TRIM(S.MODELO) IN ('55', '57', '65')`, repl);
	return linhas.map((l) => ({ codigo: l.codigo, regra: 'chave', texto: problemaChave(l) })).filter((p) => p.texto);
}

async function regraCfop(repl) {
	const linhas = await consultar(`SELECT N.CODIGO codigo, T.ENT_SAI ent_sai, GROUP_CONCAT(DISTINCT TRIM(P.CFOP) ORDER BY P.CFOP SEPARATOR ', ') cfops
		FROM ${PRI}.cad_nf_espelho N ${TRANSACAO()}
		JOIN ${PRI}.mvto_produtos_espelho P ON P.CHAVE_MVTO = N.CODIGO
		WHERE ${PERIODO} AND ${NORMAL} AND T.ENT_SAI IN ('E', 'S') AND TRIM(COALESCE(P.CFOP, '')) <> ''
			AND ((T.ENT_SAI = 'E' AND LEFT(TRIM(P.CFOP), 1) NOT IN ('1', '2', '3'))
				OR (T.ENT_SAI = 'S' AND LEFT(TRIM(P.CFOP), 1) NOT IN ('5', '6', '7')))
		GROUP BY N.CODIGO, T.ENT_SAI`, repl);
	return linhas.map((l) => ({ codigo: l.codigo, regra: 'cfop', texto: `CFOP ${l.cfops} em nota de ${l.ent_sai === 'E' ? 'entrada' : 'saída'}` }));
}

async function regraCst(repl) {
	// CST gravado com a origem na frente: 3 caracteres no regime normal (0 + 00) e 4 no Simples (0 + 101)
	const linhas = await consultar(`SELECT N.CODIGO codigo, UPPER(COALESCE(emp.REGIME_TRIBUT, 'S')) regime,
			GROUP_CONCAT(DISTINCT TRIM(P.CST) ORDER BY P.CST SEPARATOR ', ') csts
		FROM ${PRI}.cad_nf_espelho N ${TRANSACAO()}
		JOIN ${PRI}.empresas emp ON emp.FILIAL = N.FILIAL
		JOIN ${PRI}.mvto_produtos_espelho P ON P.CHAVE_MVTO = N.CODIGO
		WHERE ${PERIODO} AND ${NORMAL} AND T.ENT_SAI = 'S' AND TRIM(COALESCE(P.CST, '')) <> ''
			AND ((UPPER(COALESCE(emp.REGIME_TRIBUT, 'S')) = 'S' AND CHAR_LENGTH(TRIM(P.CST)) <> 4)
				OR (UPPER(emp.REGIME_TRIBUT) = 'N' AND CHAR_LENGTH(TRIM(P.CST)) <> 3))
		GROUP BY N.CODIGO, regime`, repl);
	return linhas.map((l) => ({
		codigo: l.codigo,
		regra: 'cst',
		texto: l.regime === 'S' ? `CST ${l.csts} numa empresa do Simples Nacional (esperado CSOSN)` : `CSOSN ${l.csts} numa empresa do regime normal (esperado CST)`,
	}));
}

async function regraSemItens(repl) {
	const linhas = await consultar(`SELECT N.CODIGO codigo FROM ${PRI}.cad_nf_espelho N ${TRANSACAO()}
		WHERE ${PERIODO} AND ${NORMAL} AND ${SEM_COMPLEMENTO}
			AND NOT EXISTS (SELECT 1 FROM ${PRI}.mvto_produtos_espelho P WHERE P.CHAVE_MVTO = N.CODIGO)
			AND NOT EXISTS (SELECT 1 FROM ${PRI}.mvto_servicos_espelho V WHERE V.CHAVE_MVTO = N.CODIGO)`, repl);
	return linhas.map((l) => ({ codigo: l.codigo, regra: 'sem_itens', texto: 'sem produtos nem serviços no espelho' }));
}

const FUNCOES = { totais: regraTotais, situacao: regraSituacao, chave: regraChave, cfop: regraCfop, cst: regraCst, sem_itens: regraSemItens };

/**
 * GET /contabil_espelho_fiscal/auditoria — problemas das notas do espelho no período.
 * @returns {{ periodo, regras: {chave, rotulo, notas}[], total, notas: {codigo, numero, ..., problemas: {regra, texto}[]}[], limitado }}
 */
async function auditar(req, q) {
	const f = await espelho.lerFiltrosAcao(req, q);
	const repl = { filiais: f.filiais, inicio: f.inicio, fim: f.fim };
	const pedidas = texto(q.regras) ? texto(q.regras).split(',').filter((r) => FUNCOES[r]) : Object.keys(FUNCOES);
	const resultados = await Promise.all(pedidas.map((r) => FUNCOES[r](repl)));
	const porNota = new Map();
	resultados.flat().forEach((p) => {
		if (!porNota.has(p.codigo)) porNota.set(p.codigo, []);
		porNota.get(p.codigo).push({ regra: p.regra, texto: p.texto });
	});
	const codigos = [...porNota.keys()].slice(0, LIMITE);
	const notas = codigos.length ? (await espelho.listar(req, { ids: codigos.join(','), limit: 0 }, { permitido: () => true })).data || [] : [];
	return {
		periodo: f,
		regras: pedidas.map((r) => ({ chave: r, rotulo: REGRAS[r], notas: new Set(resultados[pedidas.indexOf(r)].map((p) => p.codigo)).size })),
		total: porNota.size,
		limitado: porNota.size > LIMITE,
		notas: notas.map((nota) => ({ ...nota, problemas: porNota.get(Number(nota.codigo)) || [] })),
	};
}

module.exports = { auditar, problemaChave, digitoChave, REGRAS };
