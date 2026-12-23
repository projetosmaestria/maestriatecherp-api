const b = require('./baixa/banco');
const { textoBlob: t } = require('../../utils/texto_blob');
const rateio = require('./rateio');

/*
 * Planilhas de Recebimentos e Pagamentos com mais de uma linha por título (SAX desktop: menu "Excel c/rateios" de
 * RECEBER.pas e PAGAR.pas, e "Excel / cheques" de PAGAR.pas). Só leitura; os títulos são os dos filtros da listagem.
 *
 *   porRateio  uma linha por parte do rateio (ct_rateio): plano, centro, projeto e atividade da parte e, onde a parte
 *              não tem, os do título. Título sem rateio sai em uma linha, com o valor inteiro. A conta é a do
 *              lançamento da baixa. Diferença do desktop: a parte paga em mais de um lançamento sai uma vez só, com os
 *              nomes das contas juntos (lá a linha se repetia e o total da planilha ficava maior que o dos títulos).
 *   porCheque  uma linha por cheque usado na baixa dos títulos pagos: próprios (che_emit) e de terceiros (cheques).
 */

const n = (v) => Number(v) || 0;
const BLOCO = 1000;
const LIMITE = 50000;

const LADO = {
	R: { tabela: 'ct_receb', pessoa: () => `${b.PUB()}.cad_clie`, nome: 'pe.NOME', fantasia: 'pe.APELIDO', documento: 'pe.CPF', telefone: "COALESCE(NULLIF(TRIM(pe.TELEFONE_COM), ''), pe.CELULAR)",
		campo: 'CLIENTE', tipo: 'TIPO_RECEBIMENTO',
		extras: () => `, TRIM(x.NUM_BLOQUETO) AS bloqueto, x.VENDEDOR AS vendedor, (SELECT TRIM(v.NOME) FROM ${b.PUB()}.cad_vend v WHERE v.CODIGO = x.VENDEDOR AND x.VENDEDOR > 0) AS vendedor_nome,
			TRIM(x.NOME_REMESSA) AS remessa` },
	P: { tabela: 'ct_pagar', pessoa: () => `${b.PUB()}.cad_forn`, nome: 'pe.RAZAO_SOCIAL', fantasia: 'pe.NOME_FANTASIA', documento: 'pe.CNPJ', telefone: "COALESCE(NULLIF(TRIM(pe.TELEFONE), ''), pe.CELULAR)",
		campo: 'FORNECEDOR', tipo: 'TIPO_PAGAMENTO',
		extras: () => ", IF(x.ACEITE = 'S', 'S', 'N') AS aceite, x.VALOR_MULTA AS multa" },
};

function blocos(lista) {
	const partes = [];
	for (let i = 0; i < lista.length; i += BLOCO) partes.push(lista.slice(i, i + BLOCO));
	return partes;
}
async function emBlocos(codigos, sql, extras = {}) {
	const linhas = [];
	for (const lista of blocos(codigos)) linhas.push(...await b.consultar(sql, { ...extras, lista }));
	return linhas;
}

/** Títulos na ordem pedida, com a pessoa, o tipo, a série e os nomes. */
async function titulos(tipo, codigos) {
	const l = LADO[tipo];
	const linhas = await emBlocos(codigos, `SELECT x.CODIGO AS codigo, x.FILIAL AS filial, TRIM(x.DOCUMENTO) AS documento, x.DATA_LANCAMENTO AS lancamento, x.VENCIMENTO AS vencimento, x.DATA_PGTO AS pagamento,
			x.${l.campo} AS pessoa, TRIM(${l.nome}) AS nome, TRIM(${l.fantasia}) AS fantasia, TRIM(${l.documento}) AS cpf_cnpj, TRIM(${l.telefone}) AS telefone, x.VALOR AS valor, x.VALOR_PAGO AS valor_pago,
			x.JUROS AS juros, x.DESCONTO AS desconto, x.CENTRO_CUSTO AS plano, x.DEPART AS centro, x.ID_PROJETO AS projeto, x.ID_ATIVIDADE AS atividade, TRIM(x.COMPETENCIA) AS competencia,
			x.${l.tipo} AS tipo, TRIM(tr.NOME) AS tipo_nome, (SELECT TRIM(s.NOME) FROM ${b.PRI()}.series s WHERE s.CODIGO = x.SERIE AND x.SERIE > 0 ORDER BY s.FILIAL = x.FILIAL DESC LIMIT 1) AS serie,
			x.AGRUP_DESTINO AS agrup_destino, x.INADIMPLENCIA AS perdido${l.extras()}
		FROM ${b.FIN()}.${l.tabela} x LEFT JOIN ${l.pessoa()} pe ON pe.CODIGO = x.${l.campo} AND x.${l.campo} > 0
		LEFT JOIN ${b.FIN()}.tip_rece tr ON tr.CODIGO = x.${l.tipo} AND x.${l.tipo} > 0
		WHERE x.CODIGO IN (:lista)`);
	const mapa = new Map(linhas.map((x) => [n(x.codigo), x]));
	return codigos.map((c) => mapa.get(c)).filter(Boolean);
}

const hojeIso = () => b.agora().data;
function situacao(tipo, x) {
	if (n(x.valor_pago) > 0 || b.dataValida(x.pagamento)) return tipo === 'R' ? 'Recebido' : 'Pago';
	if (n(x.agrup_destino) > 0) return 'Agrupado';
	if (b.dataValida(x.perdido)) return 'Perdido';
	const v = b.dataValida(x.vencimento);
	return v && v < hojeIso() ? 'Vencido' : 'Em aberto';
}

/** Nomes por código de uma tabela: Map(codigo → nome). */
async function nomesDe(tabela, chave, coluna, codigos) {
	const lista = [...new Set(codigos.map(n).filter((c) => c > 0))];
	const linhas = await emBlocos(lista, `SELECT ${chave} AS c, ${coluna} AS nome FROM ${tabela} WHERE ${chave} IN (:lista)`);
	return new Map(linhas.map((x) => [n(x.c), t(x.nome)]));
}

const juntar = (mapa, chave, x) => {
	if (!mapa.has(chave)) mapa.set(chave, new Map());
	if (n(x.conta) > 0) mapa.get(chave).set(n(x.conta), t(x.nome));
};

/** Contas da baixa: { titulo: Map(codigo → Map(conta → nome)), parte: Map(rateio → Map(conta → nome)) }. */
async function contasDaBaixa(tipo, codigos, partes) {
	const daConta = await emBlocos(codigos, `SELECT v.CT_PAGAR_RECEB AS chave, m.CONTA AS conta, TRIM(c.NOME) AS nome FROM ${b.FIN()}.contas_mvtos v JOIN ${b.FIN()}.mv_conta m ON m.CODIGO = v.MVTO_CONTA
		LEFT JOIN ${b.FIN()}.ct_mvto c ON c.CODIGO = m.CONTA WHERE v.PAGAR_RECEB = :tipo AND v.CT_PAGAR_RECEB IN (:lista) ORDER BY v.CODIGO`, { tipo });
	const doCaixa = await emBlocos(codigos, `SELECT v.CT_PAGAR_RECEB AS chave, k.COD_CX AS conta, TRIM(c.NOME) AS nome FROM ${b.FIN()}.caixas_mvtos v JOIN ${b.FIN()}.mv_caixa m ON m.CODIGO = v.MVTO_CAIXA
		JOIN ${b.FIN()}.mov_caixa k ON k.CODIGO = m.COD_MOVCAIXA LEFT JOIN ${b.FIN()}.ct_mvto c ON c.CODIGO = k.COD_CX WHERE v.PAGAR_RECEB = :tipo AND v.CT_PAGAR_RECEB IN (:lista) ORDER BY v.CODIGO`, { tipo });
	const daParte = partes.length ? await emBlocos(partes, `SELECT r.RATEIO_ID AS chave, m.CONTA AS conta, TRIM(c.NOME) AS nome FROM ${b.FIN()}.mv_conta_rateio r JOIN ${b.FIN()}.mv_conta m ON m.CODIGO = r.MV_CONTA_ID
		LEFT JOIN ${b.FIN()}.ct_mvto c ON c.CODIGO = m.CONTA WHERE r.RATEIO_ID IN (:lista) ORDER BY r.ID`)
		.catch((e) => { if (/doesn't exist/i.test(e.message)) return []; throw e; }) : [];
	const titulo = new Map();
	const parte = new Map();
	[...daConta, ...doCaixa].forEach((x) => juntar(titulo, n(x.chave), x));
	daParte.forEach((x) => juntar(parte, n(x.chave), x));
	return { titulo, parte };
}
const contaDe = (m) => (m && m.size ? { conta: [...m.keys()].join(', '), conta_nome: [...m.values()].filter(Boolean).join(', ') } : { conta: '', conta_nome: '' });

const cabecalho = (tipo, x) => ({
	filial: n(x.filial), codigo: n(x.codigo), documento: t(x.documento), situacao: situacao(tipo, x), lancamento: b.dataValida(x.lancamento), vencimento: b.dataValida(x.vencimento),
	pagamento: b.dataValida(x.pagamento), pessoa: n(x.pessoa), nome: t(x.nome), fantasia: t(x.fantasia), cpf_cnpj: t(x.cpf_cnpj), telefone: t(x.telefone), serie: t(x.serie), tipo: n(x.tipo),
	tipo_nome: t(x.tipo_nome), competencia: t(x.competencia),
	...(tipo === 'R' ? { bloqueto: t(x.bloqueto), vendedor: n(x.vendedor), vendedor_nome: t(x.vendedor_nome), remessa: t(x.remessa) } : { aceite: x.aceite === 'S' }),
});

/** Linhas da planilha com rateios. `codigos`: os títulos dos filtros, na ordem da tela. */
async function porRateio(tipo, codigos) {
	if (!codigos.length) return [];
	const r = rateio.TIPOS[tipo];
	const [lista, partes] = await Promise.all([
		titulos(tipo, codigos),
		emBlocos(codigos, `SELECT ID AS id, ${r.coluna} AS titulo, PLANO_ID AS plano, CENTROCUSTO_ID AS centro, PROJETO_ID AS projeto, ATIVIDADE_ID AS atividade, VALOR AS valor, PERCENTUAL AS percentual
			FROM ${b.FIN()}.ct_rateio WHERE ${r.coluna} IN (:lista) AND ${r.filtro} ORDER BY ID`),
	]);
	const doTitulo = new Map();
	partes.forEach((p) => { const k = n(p.titulo); if (!doTitulo.has(k)) doTitulo.set(k, []); doTitulo.get(k).push(p); });
	const contas = await contasDaBaixa(tipo, codigos, partes.map((p) => n(p.id)));
	const linhas = lista.flatMap((x) => (doTitulo.get(n(x.codigo)) || [null]).map((p) => ({
		...cabecalho(tipo, x), valor: b.r2(p ? p.valor : x.valor), percentual: p ? n(p.percentual) : 0, rateado: !!p,
		// Baixa antiga sem a ligação do rateio com o lançamento: vale a conta do título
		...contaDe((p && contas.parte.get(n(p.id))) || contas.titulo.get(n(x.codigo))),
		plano: n(p && p.plano) || n(x.plano), centro: n(p && p.centro) || n(x.centro), projeto: n(p && p.projeto) || n(x.projeto), atividade: n(p && p.atividade) || n(x.atividade),
	})));
	const [planos, centros, projetos, atividades] = await Promise.all([
		nomesDe(`${b.PRI()}.plano_financeiro`, 'CODIGO', "SUBSTRING_INDEX(NOME, '\\r', 1)", linhas.map((l) => l.plano)),
		nomesDe(`${b.PRI()}.centro_custo`, 'CODIGO', 'NOME', linhas.map((l) => l.centro)),
		nomesDe(`${b.PUB()}.projeto`, 'ID_PROJETO', 'DESCRICAO', linhas.map((l) => l.projeto)),
		nomesDe(`${b.PUB()}.projeto_atividades`, 'ID_ATIVIDADE', 'DESCRICAO', linhas.map((l) => l.atividade)),
	]);
	return linhas.map((l) => ({ ...l, plano_nome: planos.get(l.plano) || '', centro_nome: centros.get(l.centro) || '', projeto_nome: projetos.get(l.projeto) || '', atividade_nome: atividades.get(l.atividade) || '' }));
}

/** Linhas da planilha com os cheques usados nos pagamentos (só títulos pagos). */
async function porCheque(codigos) {
	if (!codigos.length) return [];
	const vinculo = (emitRecebe, tabela) => `FROM ${b.FIN()}.contas_cheques v JOIN ${b.FIN()}.${tabela} q ON q.CODIGO = v.CHEQ_EMIT_RECEB
		WHERE v.PAGAR_RECEB = 'P' AND v.EMIT_RECEB = '${emitRecebe}' AND v.CT_PAGAR_RECEB IN (:lista)`;
	const cheques = await emBlocos(codigos, `SELECT v.CT_PAGAR_RECEB AS titulo, 'proprio' AS origem, q.CODIGO AS cheque, TRIM(q.NUM_CHEQUE) AS numero, q.VENCIMENTO AS vencimento, q.VALOR AS valor, q.HISTORICO AS historico ${vinculo('E', 'che_emit')}
		UNION SELECT v.CT_PAGAR_RECEB, 'terceiro', q.CODIGO, TRIM(q.NUM_CHEQUE), q.VENCIMENTO, q.VALOR, CAST(q.HISTORICO AS BINARY) ${vinculo('R', 'cheques')}`);
	const doTitulo = new Map();
	cheques.sort((x, y) => (x.origem < y.origem ? -1 : x.origem > y.origem ? 1 : n(x.cheque) - n(y.cheque)))
		.forEach((c) => { const k = n(c.titulo); if (!doTitulo.has(k)) doTitulo.set(k, []); doTitulo.get(k).push(c); });
	const lista = (await titulos('P', codigos.filter((c) => doTitulo.has(c)))).filter((x) => n(x.valor_pago) > 0);
	return lista.flatMap((x) => doTitulo.get(n(x.codigo)).map((c) => ({
		...cabecalho('P', x), valor: b.r2(x.valor), valor_pago: b.r2(x.valor_pago), juros: b.r2(x.juros), multa: b.r2(x.multa), desconto: b.r2(x.desconto),
		cheque_origem: c.origem, cheque_numero: t(c.numero), cheque_vencimento: b.dataValida(c.vencimento), cheque_valor: b.r2(c.valor), cheque_historico: t(c.historico),
	})));
}

module.exports = { LIMITE, porRateio, porCheque };
