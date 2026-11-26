const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const ordens = require('./ordem_repasse');
const filtros = require('../../controllers/imobiliaria/ordem_repasse_filtros');
const carta = require('../financeiro/cobranca/carta');
const email = require('../../utils/email_financeiro');
const { extenso } = require('../../controllers/financeiro/contas_receber_acoes')._interno;

/*
 * Imobiliária > Ordens de Faturamento > Repasse: os dois relatórios que o SAX desktop imprime da ordem (regras, sem HTTP).
 *
 * 1) Movimento da ordem (botão Imprimir; relatorioMvtoOrdemContratoAdm.fr3, V.60 no banco da Ingá / V.61 no disco):
 *    todos os lançamentos de mvto_contrato_adm da ordem (definitivos ou não), agrupados por proprietário e locação,
 *    com o subtotal por locação, os totais do proprietário (com os tributos da pré-nota) e o total geral. Filtros do
 *    diálogo do desktop: locatário, proprietário e box/imóvel. O cabeçalho usa a empresa da ORDEM (o desktop usava a
 *    filial selecionada no sistema).
 * 2) Recibo do proprietário (u_relRepasseAlugueis.pas + relatorioReciboProprietario.fr3, V.34): demonstrativo por
 *    proprietário e o recibo (resumo da pré-nota, valor líquido e o valor por extenso). Filtros da tela do desktop:
 *    proprietário, tipo de pessoa, data do faturamento, data do pagamento e o texto da referência. A emissão de uma
 *    ordem faturada grava DATA_EMISSAO_RECIBO / ID_USUARIO_EMISSOR_RECIBO em contrato_adm_ct_pagar; o envio por e-mail
 *    (servidor do financeiro da empresa da ordem) grava DATA_ENVIO_EMAIL.
 *
 * Diferenças de propósito em relação ao desktop (defeitos do fonte):
 *    - recibo: a coluna D/C sai preenchida (no .fr3 a variável nunca era atribuída e saía vazia);
 *    - recibo: com total_repasse <= 0 o SUBTOTAL é calculado (o desktop mantinha o do proprietário anterior) e o
 *      valor líquido fica zero, com aviso;
 *    - recibo: o resumo sai uma vez por proprietário (o desktop repetia o resumo para cada ligação em contrato_adm_ct_pagar);
 *    - recibo: aluguel bruto e desconto só aparecem nas linhas de aluguel (RA); em RF/RR herdavam a visibilidade da linha anterior;
 *    - recibo: o subtotal da locação soma o aluguel (o desktop atribuía, descartando IR/extras lidos antes na mesma locação);
 *    - recibo: a marcação de emissão segue também o filtro de tipo de pessoa (o desktop o ignorava);
 *    - movimento: a locação é agrupada por "locação, ou o imóvel quando o extra não tem locação" (o V.61 somava
 *      LIG_ID_LOCACAO + ID_LOCACAO, que podia juntar uma locação com um imóvel de mesmo número);
 *    - data de referência sem registro de origem sai vazia (o desktop imprimia 12/1899 ou 00/0000).
 */

const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements = {}) => principal.query(sql, { replacements });
const publico = filtros.publico;
const financeiro = filtros.financeiro;
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) && x > 0 ? x : 0; };
const dataIso = (v) => {
	const s = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s <= '1900-01-01') return '';
	const [a, m, d] = s.split('-').map(Number);
	const data = new Date(Date.UTC(a, m - 1, d));
	return data.getUTCMonth() === m - 1 && data.getUTCDate() === d ? s : '';
};
const br = (v) => (dataIso(v) ? dataIso(v).split('-').reverse().join('/') : '');
const mesAno = (v) => (dataIso(v) ? `${dataIso(v).slice(5, 7)}/${dataIso(v).slice(0, 4)}` : '');
const competencia = (c, e) => (n(c) || n(e) ? `${String(n(c)).padStart(2, '0')}/${String(n(e)).padStart(4, '0')}` : '');
const DATA = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Cadastro com vários e-mails separados por ; ou , (o desktop aceita): todos precisam ser válidos
const emails = (v) => t(v).split(/[;,]/).map(t).filter(Boolean);
const emailsValidos = (v) => emails(v).length > 0 && emails(v).every((e) => email.EMAIL_VALIDO.test(e));
const invalido = (mensagem) => new ordens.ErroOrdem('invalido', mensagem, { erros: [mensagem] });

const SITUACAO_RELATORIO = (s) => (s === 'F' ? 'Faturado' : 'Prévia');
const TIPOS_PESSOA = { 0: '', 1: 'J', 2: 'F' };
const NOMES_PESSOA = { 0: 'Todos', 1: 'Jurídica', 2: 'Física' };

/** Empresa da ordem, com os campos do cabeçalho dos relatórios (o modelo padrão do SAX Web). */
async function empresa(filial) {
	const [e] = await consultar(`SELECT FILIAL codigo, TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(CNPJ) cnpj,
		TRIM(INSCRICAO) inscricao, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero, TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro,
		TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep, TRIM(TELEFONE) telefone, TRIM(EMAIL) email
		FROM empresas WHERE FILIAL = :filial`, { filial });
	return e ? { ...e, codigo: n(e.codigo) } : { codigo: n(filial), razao_social: '', nome_fantasia: '', cnpj: '' };
}

/** Cabeçalho da ordem (404 se não existir ou for de empresa não liberada). */
async function ordemDoRelatorio(id, filtroFilial) {
	const o = await ordens.lerOuFalhar(ordens.codigoReal(id), filtroFilial);
	return {
		codigo: o.codigo, numero: o.numero, descricao: o.descricao, filial: o.filial, empresa_nome: o.empresa_nome, situacao: o.situacao,
		situacao_nome: o.situacao_nome, situacao_relatorio: SITUACAO_RELATORIO(o.situacao), data_refer_fatur: o.data_refer_fatur || '',
		mes_referencia: o.mes_referencia || '',
	};
}

// ---------------------------------------------------------------- dados de cada lançamento (as consultas do script dos .fr3)

const primeiro = async (sql, repl) => (await consultar(`${sql} LIMIT 1`, repl))[0] || null;

/** Faturamento de loja (F, FT, RF, RFF): competência e, quando o título gerador não existe, o recebimento do faturamento junto com o aluguel. */
async function referenciaFaturLoja(l) {
	const achou = await primeiro(`SELECT m.EXERCICIO exercicio, m.COMPETENCIA competencia FROM locacao_ct_receb a
		LEFT JOIN mvto_locacoes m ON m.ID_CONTROLE = a.LIG_ID_MVTO_LOCA
		LEFT JOIN locacao_faturloja b ON b.LIG_ID_LOCACAO = m.LIG_ID_LOCACAO AND b.LIG_ID_IMOVEL = m.LIG_ID_IMOVEL
		WHERE a.LIG_CODIGO_CT_RECEB = :rg AND a.LIG_ID_PROPRIETARIO = :p AND b.LIG_ID_ORDEM = m.LIG_ID_ORDEM`, { rg: l.receb_gerador, p: l.proprietario });
	if (achou) return { referencia: competencia(achou.competencia, achou.exercicio), aux: null };
	const m = await primeiro(`SELECT m.EXERCICIO exercicio, m.COMPETENCIA competencia, m.LIG_ID_ORDEM ordem FROM mvto_locacoes m
		WHERE m.REPASSAR = 'S' AND m.LIG_ID_PROPRIETARIO = :p AND m.LIG_ID_ORDEM_ADM = :ordem AND m.TIPO_LANCAMENTO LIKE 'F%'
		${l.ordem_locacao ? 'AND m.LIG_ID_ORDEM = :ol' : ''}`, { p: l.proprietario, ordem: l.ordem, ol: l.ordem_locacao });
	if (!m) return { referencia: '', aux: null };
	const r = await primeiro(`SELECT a.LIG_CODIGO_CT_RECEB codigo, TRIM(r.DOCUMENTO) documento, ${DATA('r.DATA_PGTO')} data_pgto
		FROM locacao_ct_receb a LEFT JOIN ${financeiro()}.ct_receb r ON r.CODIGO = a.LIG_CODIGO_CT_RECEB
		WHERE a.LIG_ID_ORDEM_LOCACAO = :ol AND a.LIG_ID_PROPRIETARIO = :p`, { ol: n(m.ordem), p: l.proprietario });
	return { referencia: competencia(m.competencia, m.exercicio), aux: r && t(r.documento) ? r : null };
}

/** Aluguel (RA): início do período da parcela (ou do 13º). */
async function referenciaAluguel(l) {
	const p = l.decimo === 'S'
		? await primeiro(`SELECT ${DATA('b.DATA_INICIAL_PERIODO')} data FROM locacao_ct_receb a
			LEFT JOIN mvto_locacoes m ON m.ID_CONTROLE = a.LIG_ID_MVTO_LOCA
			LEFT JOIN locacao_decimo b ON b.LIG_ID_LOCACAO = m.LIG_ID_LOCACAO AND b.LIG_ID_IMOVEL = m.LIG_ID_IMOVEL AND b.PARCELA = m.PARCELA
			WHERE a.LIG_CODIGO_CT_RECEB = :rg`, { rg: l.receb_gerador })
		: await primeiro(`SELECT ${DATA('b.DATA_INICIAL_CALCULO')} data FROM locacao_ct_receb a
			LEFT JOIN mvto_locacoes m ON m.ID_CONTROLE = a.LIG_ID_MVTO_LOCA
			LEFT JOIN locacao_parcelas b ON b.LIG_ID_LOCACAO = m.LIG_ID_LOCACAO AND b.LIG_ID_IMOVEL = m.LIG_ID_IMOVEL AND b.PARCELA = m.PARCELA
			WHERE a.LIG_CODIGO_CT_RECEB = :rg`, { rg: l.receb_gerador });
	return mesAno(p && p.data);
}

/**
 * Data de referência, título recebido (documento, código e data do pagamento) de um lançamento.
 * relatorio: 'movimento' (EX pela data de referência do extra; RE pela competência) ou 'recibo' (EX pelo vencimento; RE vazio).
 */
async function dadosDoLancamento(l, relatorio) {
	let referencia = '';
	let aux = null;
	const tipo = l.tipo;
	if (tipo === 'EX' || tipo === 'E') {
		if (relatorio === 'recibo') referencia = mesAno(l.vencimento);
		else if (tipo === 'EX') {
			const e = await primeiro(`SELECT ${DATA('a.DATA_REFER')} data FROM contrato_adm_extras a
				WHERE a.LIG_ID_ORDEM_ADM = :ordem AND a.LIG_ID_SERVICO = :s AND a.LIG_ID_PROPRIETARIO = :p`, { ordem: l.ordem, s: l.servico, p: l.proprietario });
			referencia = mesAno(e && e.data);
		}
	} else if ((tipo === 'RE' || tipo === 'REE') && relatorio === 'movimento') {
		const e = await primeiro(`SELECT m.EXERCICIO exercicio, m.COMPETENCIA competencia FROM locacao_ct_receb a
			LEFT JOIN mvto_locacoes m ON m.ID_CONTROLE = a.LIG_ID_MVTO_LOCA
			WHERE a.LIG_CODIGO_CT_RECEB = :rg AND a.LIG_ID_PROPRIETARIO = :p`, { rg: l.receb_gerador, p: l.proprietario });
		referencia = e ? competencia(e.competencia, e.exercicio) : '';
	} else if (['F', 'FT', 'RF', 'RFF'].includes(tipo)) {
		({ referencia, aux } = await referenciaFaturLoja(l));
	} else if (tipo === 'RA') {
		referencia = await referenciaAluguel(l);
	}

	let recebimento = { documento: '', codigo: 0, data: '' };
	if (relatorio === 'movimento') {
		const r = l.receb_gerador ? await primeiro(`SELECT TRIM(DOCUMENTO) documento, ${DATA('DATA_PGTO')} data_pgto FROM ${financeiro()}.ct_receb
			WHERE CODIGO = :rg`, { rg: l.receb_gerador }) : null;
		if (r) recebimento = { documento: t(r.documento), codigo: l.receb_gerador, data: br(r.data_pgto) };
		else if (aux) recebimento = { documento: t(aux.documento), codigo: n(aux.codigo), data: br(aux.data_pgto) };
	}
	return { referencia, recebimento };
}

/** Imóveis da locação "( B-01, B-02 )" e os ids (o extra sem locação mostra o imóvel do próprio lançamento). */
async function imoveisDaLocacao(l) {
	if (l.locacao > 0) {
		const linhas = await consultar(`SELECT A.LIG_ID_IMOVEL imovel, TRIM(BO.NUMERO) nome FROM locacao_imoveis A
			LEFT JOIN boxes BO ON BO.ID_BOX = A.LIG_ID_IMOVEL WHERE A.LIG_ID_LOCACAO = :loc ORDER BY BO.NUMERO`, { loc: l.locacao });
		return { texto: linhas.length ? `( ${linhas.map((i) => t(i.nome)).join(', ')} )` : '', ids: linhas.map((i) => n(i.imovel)) };
	}
	return { texto: `( ${t(l.imovel_nome)} )`, ids: [l.imovel] };
}

// ---------------------------------------------------------------- 1) movimento da ordem

const SELECT_MOVIMENTO = () => `SELECT M.ID_CONTROLE id, M.LIG_ID_ORDEM_ADM ordem, M.LIG_ID_PROPRIETARIO proprietario, M.LIG_ID_LOCACAO locacao,
	M.LIG_ID_ORDEM_LOCACAO ordem_locacao, M.LIG_CODIGO_CT_RECEB_GERADOR receb_gerador, M.LIG_ID_SERVICO servico, M.PERC_TAXA_ADM perc_taxa,
	M.VALOR valor, M.DECIMO decimo, M.VALOR_ALUGUEL valor_aluguel, M.VALOR_DESCONTO valor_desconto, M.BASE_CALCULO_IR base_ir, M.DEB_CRE deb_cre,
	M.PARCELA parcela, ${DATA('M.VENCIMENTO')} vencimento, M.DEFINITIVO definitivo, M.TIPO_LANCAMENTO tipo, M.LIG_ID_IMOVEL imovel, M.TIPO_IMOVEL tipo_imovel,
	TRIM(S.APLICACAO) servico_nome, TRIM(F.RAZAO_SOCIAL) proprietario_nome, TRIM(F.NOME_FANTASIA) proprietario_fantasia, TRIM(F.CNPJ) proprietario_cnpj,
	F.FIS_JUR fis_jur, TRIM(IF(M.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO)) imovel_nome
	FROM mvto_contrato_adm M
	LEFT JOIN ${publico()}.cad_serv S ON S.CODIGO = M.LIG_ID_SERVICO
	LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
	LEFT JOIN boxes BO ON BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
	LEFT JOIN box_subbox SU ON SU.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'`;

const normalizarLancamento = (l) => ({
	...l, id: n(l.id), ordem: n(l.ordem), proprietario: n(l.proprietario), locacao: n(l.locacao), ordem_locacao: n(l.ordem_locacao),
	receb_gerador: n(l.receb_gerador), servico: n(l.servico), perc_taxa: n(l.perc_taxa), valor: r2(l.valor), valor_aluguel: r2(l.valor_aluguel),
	valor_desconto: r2(l.valor_desconto), base_ir: r2(l.base_ir), deb_cre: t(l.deb_cre).toUpperCase(), decimo: t(l.decimo).toUpperCase() === 'S' ? 'S' : 'N',
	tipo: t(l.tipo).toUpperCase(), imovel: n(l.imovel), servico_nome: t(l.servico_nome), proprietario_nome: t(l.proprietario_nome),
	proprietario_fantasia: t(l.proprietario_fantasia), proprietario_cnpj: t(l.proprietario_cnpj), fis_jur: t(l.fis_jur).toUpperCase(), imovel_nome: t(l.imovel_nome),
});

/** Opções do diálogo do desktop: proprietários, locatários e boxes/imóveis do movimento da ordem. */
async function opcoesMovimento(codigo) {
	const [imoveis, proprietarios, locatarios] = await Promise.all([
		consultar(`SELECT DISTINCT M.LIG_ID_IMOVEL codigo, TRIM(IF(M.TIPO_IMOVEL = 'B', B.NUMERO, S.IDENTIFICACAO)) nome
			FROM mvto_contrato_adm M LEFT JOIN boxes B ON B.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
			LEFT JOIN box_subbox S ON S.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
			WHERE M.LIG_ID_ORDEM_ADM = :codigo ORDER BY 2`, { codigo }),
		consultar(`SELECT DISTINCT M.LIG_ID_PROPRIETARIO codigo, TRIM(F.RAZAO_SOCIAL) nome, TRIM(F.NOME_FANTASIA) fantasia
			FROM mvto_contrato_adm M LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
			WHERE M.LIG_ID_ORDEM_ADM = :codigo ORDER BY F.RAZAO_SOCIAL`, { codigo }),
		consultar(`SELECT DISTINCT A.LIG_ID_LOCATARIO codigo, TRIM(C.NOME) nome, TRIM(C.APELIDO) fantasia
			FROM mvto_contrato_adm M JOIN locacoes A ON A.ID_LOCACAO = M.LIG_ID_LOCACAO
			LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = A.LIG_ID_LOCATARIO
			WHERE M.LIG_ID_ORDEM_ADM = :codigo ORDER BY C.NOME`, { codigo }),
	]);
	const lista = (l) => l.map((x) => ({ codigo: n(x.codigo), nome: t(x.nome), ...(x.fantasia !== undefined ? { fantasia: t(x.fantasia) } : {}) }));
	return { proprietarios: lista(proprietarios), locatarios: lista(locatarios), imoveis: lista(imoveis) };
}

/** Totais do proprietário (GroupFooter2) a partir das somas por tipo e da pré-nota. */
function totaisProprietario(s, pre) {
	const repasse = r2(s.aluguel - s.desconto - s.taxa - s.ir + s.extras + s.repasse_faturloja + s.repasse_extras + s.repasse_res_sperata);
	const trib = { irrf: r2(pre && pre.valor_irrf), pis: r2(pre && pre.valor_pis), cofins: r2(pre && pre.valor_cofins), csll: r2(pre && pre.valor_csll) };
	const somaTrib = r2(trib.irrf + trib.pis + trib.cofins + trib.csll);
	const retem = !!pre && t(pre.reter_pis_cofins).toUpperCase() === 'S';
	return {
		...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, r2(v)])),
		repasse, ...trib, tributos: somaTrib, retem_tributos: retem,
		total_repasse: retem ? r2(repasse + somaTrib) : repasse,
		rotulo_total: retem ? 'Repasse + tributos:' : 'Total Repasse:',
		nao_retido: retem ? 0 : somaTrib,
	};
}

const somasZeradas = () => ({ aluguel: 0, desconto: 0, taxa: 0, ir: 0, extras: 0, repasse_extras: 0, repasse_faturloja: 0, repasse_res_sperata: 0 });

/** Somas por tipo de lançamento (MasterData1OnAfterPrint, iguais nos dois relatórios). */
function acumular(s, l, comBaseOuValorNoRF) {
	const sinal = l.deb_cre === 'C' ? 1 : -1;
	if (l.tipo === 'RA') { s.aluguel += l.valor_aluguel; s.desconto += l.valor_desconto; }
	else if (l.tipo === 'RF') s.repasse_faturloja += comBaseOuValorNoRF && !l.base_ir ? l.valor : l.base_ir;
	else if (l.tipo === 'RR') s.repasse_res_sperata += l.base_ir;
	if (l.tipo === 'TA') s.taxa += l.valor;
	else if (l.tipo === 'RFF') s.repasse_faturloja += l.valor;
	else if (l.tipo === 'RE' || l.tipo === 'REE') s.repasse_extras += sinal * l.valor;
	else if (l.tipo === 'RRR') s.repasse_res_sperata += sinal * l.valor;
	if (l.tipo === 'EX') s.extras += sinal * l.valor;
	else if (l.tipo === 'IR') s.ir += l.valor;
}

/** Contratos de administração do proprietário nos imóveis da locação: "001/002(inativo)". */
async function contratosAdm(proprietario, ids) {
	const lista = ids.filter((i) => i > 0);
	if (!lista.length) return '';
	const linhas = await consultar(`SELECT A.ID_CONTRATO id, A.ATIVO ativo FROM contrato_adm A
		JOIN contrato_adm_repasse B ON B.LIG_ID_CONTRATO = A.ID_CONTRATO
		WHERE A.LIG_ID_IMOVEL > 0 AND B.LIG_ID_PROPRIETARIO = :p AND A.LIG_ID_IMOVEL IN (:lista)`, { p: proprietario, lista });
	const ativo = (v) => !['N', 'F', '0', 'FALSE'].includes(t(v).toUpperCase());
	return linhas.map((c) => `${String(n(c.id)).padStart(3, '0')}${ativo(c.ativo) ? '' : '(inativo)'}`).join('/');
}

/**
 * Relatório do movimento da ordem. f: { proprietario, locatario, imovel } (0 = todos).
 * Devolve a ordem, a empresa da ordem, as opções do diálogo, os proprietários (locações, lançamentos e totais) e o total geral.
 */
async function relatorioMovimento(id, filtroFilial, f = {}) {
	const ordem = await ordemDoRelatorio(id, filtroFilial);
	const codigo = ordem.numero;
	const filtro = { proprietario: inteiro(f.proprietario), locatario: inteiro(f.locatario), imovel: inteiro(f.imovel) };
	const where = ['M.LIG_ID_ORDEM_ADM = :codigo'];
	if (filtro.locatario) where.push('EXISTS (SELECT 1 FROM locacoes lo WHERE lo.ID_LOCACAO = M.LIG_ID_LOCACAO AND lo.LIG_ID_LOCATARIO = :locatario)');
	if (filtro.proprietario) where.push('M.LIG_ID_PROPRIETARIO = :proprietario');
	if (filtro.imovel) where.push('M.LIG_ID_IMOVEL = :imovel');
	const [linhas, opcoes, emp] = await Promise.all([
		consultar(`${SELECT_MOVIMENTO()} WHERE ${where.join(' AND ')}
			ORDER BY M.LIG_ID_PROPRIETARIO, M.LIG_ID_LOCACAO, M.LIG_ID_IMOVEL, M.LIG_ID_ORDEM_LOCACAO, M.ID_CONTROLE`, { codigo, ...filtro }),
		opcoesMovimento(codigo),
		empresa(ordem.filial),
	]);

	const proprietarios = [];
	const geral = { ...somasZeradas(), irrf: 0, pis: 0, cofins: 0, csll: 0, nao_retido: 0, total_repasse: 0 };
	let prop = null;
	let loc = null;
	for (const bruto of linhas) {
		const l = normalizarLancamento(bruto);
		if (!prop || prop.codigo !== l.proprietario) {
			prop = { codigo: l.proprietario, nome: l.proprietario_nome, fantasia: l.proprietario_fantasia, cnpj: l.proprietario_cnpj, fis_jur: l.fis_jur, locacoes: [], somas: somasZeradas() };
			proprietarios.push(prop);
			loc = null;
		}
		// Locação; o extra sem locação agrupa pelo imóvel
		const chave = l.locacao > 0 ? `L${l.locacao}` : `I${l.imovel}`;
		if (!loc || loc.chave !== chave) {
			const imoveis = await imoveisDaLocacao(l);
			const [locatario] = l.locacao > 0 ? await consultar(`SELECT TRIM(c.NOME) nome, TRIM(c.APELIDO) fantasia FROM locacoes a
				LEFT JOIN ${publico()}.cad_clie c ON c.CODIGO = a.LIG_ID_LOCATARIO WHERE a.ID_LOCACAO = :loc`, { loc: l.locacao }) : [];
			loc = {
				chave, locacao: l.locacao, imovel: l.imovel, locatario: locatario ? [t(locatario.nome), t(locatario.fantasia)].join('/') : '',
				imoveis: imoveis.texto, contratos: await contratosAdm(l.proprietario, imoveis.ids), aluguel: l.valor_aluguel, linhas: [], subtotal: 0,
			};
			prop.locacoes.push(loc);
		}
		const { referencia, recebimento } = await dadosDoLancamento(l, 'movimento');
		let valor = l.valor;
		if (l.tipo === 'RA') valor = r2(l.valor_aluguel - l.valor_desconto);
		else if (l.tipo === 'RF') valor = l.base_ir || l.valor;
		else if (l.tipo === 'RR') valor = l.valor !== l.base_ir ? l.base_ir : l.valor;
		// Subtotal da locação (fLIQUIDO): RA, RF e RR pelo valor exibido; os demais pelo D/C
		loc.subtotal = r2(loc.subtotal + (['RA', 'RF', 'RR'].includes(l.tipo) ? (l.tipo === 'RR' ? l.base_ir : valor) : (l.deb_cre === 'C' ? l.valor : -l.valor)));
		acumular(prop.somas, l, true);
		const comRecebimento = ['RA', 'RR', 'RF'].includes(l.tipo);
		loc.linhas.push({
			id: l.id, tipo: l.tipo, servico: l.servico,
			descricao: `${l.servico_nome}${l.decimo === 'S' ? '*' : ''}${l.tipo === 'TA' ? ` ${l.perc_taxa.toFixed(2)}%` : ''}`,
			aluguel_bruto: l.tipo === 'RA' ? l.valor_aluguel : null,
			desconto: l.tipo === 'RA' && l.valor_desconto ? l.valor_desconto : null,
			ordem_locacao: l.tipo === 'RA' ? null : l.ordem_locacao,
			valor, deb_cre: l.deb_cre,
			documento: comRecebimento ? recebimento.documento : '', receb_codigo: recebimento.codigo, data_receb: comRecebimento ? recebimento.data : '',
			data_referencia: referencia, decimo: l.decimo, definitivo: t(l.definitivo).toUpperCase() === 'S' ? 'S' : 'N',
		});
	}

	// Totais do proprietário com a pré-nota (tributos) e o título a pagar gerado no faturamento
	for (const p of proprietarios) {
		const [pre] = await consultar(`SELECT VALOR_IRRF valor_irrf, VALOR_PIS valor_pis, VALOR_COFINS valor_cofins, VALOR_CSLL valor_csll,
			RETER_PIS_COFINS reter_pis_cofins FROM prenota_servico WHERE LIG_ID_ORDEM_ADM = :codigo AND LIG_ID_PROPRIETARIO = :p ORDER BY ID LIMIT 1`, { codigo, p: p.codigo });
		p.totais = totaisProprietario(p.somas, pre);
		delete p.somas;
		p.documento_pagar = '';
		if (ordem.situacao === 'F') {
			const [d] = await consultar(`SELECT TRIM(p.DOCUMENTO) documento FROM contrato_adm_ct_pagar a JOIN prenota_servico b ON b.ID = a.LIG_ID_PRENOTA
					JOIN ${financeiro()}.ct_pagar p ON p.CODIGO = a.LIG_CODIGO_CT_PAGAR WHERE a.LIG_ID_ORDEM_ADM = :codigo AND b.LIG_ID_PROPRIETARIO = :p
				UNION DISTINCT
				SELECT TRIM(p.DOCUMENTO) FROM contrato_adm_ct_pagar a JOIN mvto_contrato_adm c ON c.ID_CONTROLE = a.LIG_ID_MVTO_ADM
					JOIN ${financeiro()}.ct_pagar p ON p.CODIGO = a.LIG_CODIGO_CT_PAGAR WHERE a.LIG_ID_ORDEM_ADM = :codigo AND c.LIG_ID_PROPRIETARIO = :p
				LIMIT 1`, { codigo, p: p.codigo });
			p.documento_pagar = d && t(d.documento) ? `*${t(d.documento)}*` : '';
		}
		for (const k of Object.keys(somasZeradas())) geral[k] = r2(geral[k] + p.totais[k]);
		if (p.totais.retem_tributos) for (const k of ['irrf', 'pis', 'cofins', 'csll']) geral[k] = r2(geral[k] + p.totais[k]);
		geral.nao_retido = r2(geral.nao_retido + p.totais.nao_retido);
		geral.total_repasse = r2(geral.total_repasse + p.totais.total_repasse);
	}
	geral.subtotal = r2(geral.aluguel - geral.desconto - geral.taxa - geral.ir + geral.extras + geral.repasse_extras + geral.repasse_faturloja + geral.repasse_res_sperata);
	geral.subtotal_tributos = r2(geral.irrf + geral.pis + geral.cofins + geral.csll);

	const nome = (lista, c) => (lista.find((x) => x.codigo === c) || {}).nome || String(c);
	return {
		ordem, empresa: emp, opcoes,
		filtros: {
			...filtro,
			proprietario_nome: filtro.proprietario ? nome(opcoes.proprietarios, filtro.proprietario) : '',
			locatario_nome: filtro.locatario ? nome(opcoes.locatarios, filtro.locatario) : '',
			imovel_nome: filtro.imovel ? nome(opcoes.imoveis, filtro.imovel) : '',
		},
		proprietarios, total_geral: geral, qtd_lancamentos: linhas.length,
	};
}

// ---------------------------------------------------------------- 2) recibo do proprietário

/** Proprietários da tela do recibo (qryProprietarios): pré-notas com taxa de serviço, com e-mail, título a pagar e as datas gravadas. */
async function proprietariosRecibo(codigo, { proprietario = 0, tipoPessoa = 0 } = {}) {
	const fisJur = TIPOS_PESSOA[tipoPessoa] || '';
	const linhas = await consultar(`SELECT A.ID prenota, A.LIG_ID_PROPRIETARIO proprietario, A.LIG_CODIGO_NF nota, B.FIS_JUR fis_jur, TRIM(B.CNPJ) cnpj,
		TRIM(B.RAZAO_SOCIAL) nome, TRIM(B.NOME_FANTASIA) fantasia, TRIM(B.EMAIL) email, C.LIG_CODIGO_CT_PAGAR ct_pagar,
		${DATA('C.DATA_EMISSAO_RECIBO')} data_emissao_recibo, ${DATA('C.DATA_ENVIO_EMAIL')} data_envio_email
		FROM prenota_servico A
		LEFT JOIN ${publico()}.cad_forn B ON B.CODIGO = A.LIG_ID_PROPRIETARIO
		LEFT JOIN contrato_adm_ct_pagar C ON C.LIG_ID_PRENOTA = A.ID
		WHERE A.TOTAL_SERVICO > 0 AND A.LIG_ID_ORDEM_ADM = :codigo
		${fisJur ? 'AND B.FIS_JUR = :fisJur' : ''} ${proprietario ? 'AND A.LIG_ID_PROPRIETARIO = :proprietario' : ''}
		ORDER BY B.RAZAO_SOCIAL, A.ID`, { codigo, fisJur, proprietario });
	return linhas.map((p) => ({
		prenota: n(p.prenota), proprietario: n(p.proprietario), nome: t(p.nome), fantasia: t(p.fantasia), cnpj: t(p.cnpj), fis_jur: t(p.fis_jur).toUpperCase(),
		email: t(p.email), email_valido: emailsValidos(p.email), ct_pagar: n(p.ct_pagar), nota: n(p.nota),
		data_emissao_recibo: p.data_emissao_recibo || '', data_envio_email: p.data_envio_email || '',
	}));
}

const referenciaPadrao = (ordem) => `Ref.Crédito de Aluguel - Repasse Mes ${ordem.descricao}`;

/** GET /:id/recibo/opcoes — o que a tela do recibo precisa: valores iniciais, proprietários e modelos de e-mail. */
async function opcoesRecibo(id, filtroFilial, { tipoPessoa = 0 } = {}) {
	const ordem = await ordemDoRelatorio(id, filtroFilial);
	const [proprietarios, modelos] = await Promise.all([
		proprietariosRecibo(ordem.numero, { tipoPessoa: inteiro(tipoPessoa) }),
		consultar(`SELECT ID id, TRIM(DESCRICAO) descricao, LIG_ID_FILIAL filial FROM configuracao_modelo_email WHERE TIPO_DESTINATARIO = 'C' ORDER BY DESCRICAO`),
	]);
	return {
		ordem, data_faturamento: ordem.data_refer_fatur, referencia: referenciaPadrao(ordem), tipos_pessoa: NOMES_PESSOA,
		proprietarios: proprietarios.filter((p, i, l) => l.findIndex((x) => x.prenota === p.prenota) === i).map((p) => ({ ...p, nfse_gerada: p.nota > 0 })),
		modelos_email: modelos.map((m) => ({ id: n(m.id), descricao: t(m.descricao), filial: n(m.filial) })),
		grava_emissao: ordem.situacao === 'F',
	};
}

/** Lê e confere os parâmetros do recibo (a data do pagamento é obrigatória, como no desktop). */
function parametrosRecibo(q, ordem) {
	const dataPagamento = dataIso(q.data_pagamento);
	if (!dataPagamento) throw invalido('Você deve digitar uma data para pagamento.');
	const tipoPessoa = [0, 1, 2].includes(Number(q.tipo_pessoa)) ? Number(q.tipo_pessoa) : 0;
	return {
		proprietario: inteiro(q.proprietario), tipoPessoa, dataPagamento,
		dataFaturamento: dataIso(q.data_faturamento) || ordem.data_refer_fatur || '',
		referencia: t(q.referencia) || referenciaPadrao(ordem),
	};
}

/** Resumo e valor do recibo a partir da pré-nota (subrelatório Page2 do .fr3). */
function resumoRecibo(pre, outrosDoDemonstrativo) {
	if (!pre) return null;
	const v = Object.fromEntries(['total_repasse', 'valor_irrf', 'valor_pis', 'valor_cofins', 'valor_csll', 'total_aluguel', 'total_servico', 'total_desconto',
		'total_ir_prop', 'total_extra', 'total_outros'].map((k) => [k, r2(pre[k])]));
	const retem = t(pre.reter_pis_cofins).toUpperCase() === 'S';
	const pf = t(pre.fis_jur).toUpperCase() === 'F';
	const subtotal = r2(v.total_aluguel - v.total_servico - v.total_desconto + v.total_extra + v.total_outros - (pf ? v.total_ir_prop : 0));
	const tributos = r2(v.valor_irrf + v.valor_pis + v.valor_cofins + v.valor_csll);
	const semRepasse = v.total_repasse <= 0;
	const liquido = semRepasse ? 0 : r2(retem ? subtotal + tributos : subtotal);
	return {
		repasse: r2(v.total_aluguel - v.total_desconto), taxa: v.total_servico, ir: v.total_ir_prop,
		outros: v.total_extra !== 0 && v.total_outros === 0 ? v.total_extra : v.total_outros,
		sinal_outros: outrosDoDemonstrativo >= 0 ? '( + )' : '( - )',
		retem_tributos: retem, pis: v.valor_pis, cofins: v.valor_cofins, csll: v.valor_csll, irrf: v.valor_irrf, tributos,
		subtotal, valor_liquido: liquido, valor_texto: moeda(liquido), valor_extenso: liquido > 0 ? extenso(liquido) : 'zero',
		aviso: semRepasse ? 'Sem valor a receber nesta ordem: o repasse do proprietário ficou zerado ou negativo.' : '',
	};
}

/**
 * Recibos (um por proprietário do movimento da ordem, com os filtros). q: { proprietario, tipo_pessoa, data_pagamento,
 * data_faturamento, referencia }. Não grava nada (a emissão é gravada por registrarEmissao).
 */
async function recibo(id, filtroFilial, q = {}) {
	const ordem = await ordemDoRelatorio(id, filtroFilial);
	const p = parametrosRecibo(q, ordem);
	const codigo = ordem.numero;
	const fisJur = TIPOS_PESSOA[p.tipoPessoa];
	const [linhas, emp] = await Promise.all([
		consultar(`SELECT M.ID_CONTROLE id, M.LIG_ID_ORDEM_ADM ordem, M.LIG_ID_PROPRIETARIO proprietario, M.LIG_ID_LOCACAO locacao,
			M.LIG_ID_ORDEM_LOCACAO ordem_locacao, M.LIG_CODIGO_CT_RECEB_GERADOR receb_gerador, M.LIG_ID_SERVICO servico, M.VALOR valor, M.DECIMO decimo,
			M.VALOR_ALUGUEL valor_aluguel, M.VALOR_DESCONTO valor_desconto, M.BASE_CALCULO_IR base_ir, M.DEB_CRE deb_cre, ${DATA('M.VENCIMENTO')} vencimento,
			M.TIPO_LANCAMENTO tipo, M.LIG_ID_IMOVEL imovel, TRIM(S.APLICACAO) servico_nome, TRIM(F.RAZAO_SOCIAL) proprietario_nome,
			TRIM(F.NOME_FANTASIA) proprietario_fantasia, TRIM(F.CNPJ) proprietario_cnpj, F.FIS_JUR fis_jur,
			TRIM(IF(M.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO)) imovel_nome,
			COALESCE(TRIM(C.NOME), '*') locatario_nome, COALESCE(TRIM(C.APELIDO), '*') locatario_fantasia
			FROM mvto_contrato_adm M
			LEFT JOIN ${publico()}.cad_serv S ON S.CODIGO = M.LIG_ID_SERVICO
			LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
			LEFT JOIN boxes BO ON BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
			LEFT JOIN box_subbox SU ON SU.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
			LEFT JOIN locacoes LO ON LO.ID_LOCACAO = M.LIG_ID_LOCACAO
			LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = LO.LIG_ID_LOCATARIO
			WHERE M.LIG_ID_ORDEM_ADM = :codigo ${p.proprietario ? 'AND M.LIG_ID_PROPRIETARIO = :proprietario' : ''} ${fisJur ? 'AND F.FIS_JUR = :fisJur' : ''}
			ORDER BY F.RAZAO_SOCIAL, M.LIG_ID_PROPRIETARIO, IF(M.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO), M.LIG_ID_LOCACAO, M.LIG_ID_CONTRATO,
				M.TIPO_LANCAMENTO, M.DEB_CRE, M.ID_CONTROLE`, { codigo, proprietario: p.proprietario, fisJur }),
		empresa(ordem.filial),
	]);

	const recibos = [];
	let rec = null;
	let loc = null;
	for (const bruto of linhas) {
		const l = normalizarLancamento(bruto);
		if (!rec || rec.proprietario.codigo !== l.proprietario) {
			rec = {
				proprietario: { codigo: l.proprietario, nome: l.proprietario_nome, fantasia: l.proprietario_fantasia, cnpj: l.proprietario_cnpj, fis_jur: l.fis_jur },
				locacoes: [], somas: somasZeradas(),
			};
			recibos.push(rec);
			loc = null;
		}
		if (!loc || loc.locacao !== l.locacao) {
			const imoveis = await imoveisDaLocacao(l);
			loc = { locacao: l.locacao, locatario: `${t(bruto.locatario_nome)} / ${t(bruto.locatario_fantasia)}`, imoveis: imoveis.texto, aluguel: l.valor_aluguel, linhas: [], subtotal: 0 };
			rec.locacoes.push(loc);
		}
		const { referencia } = await dadosDoLancamento(l, 'recibo');
		let valor = l.valor;
		if (l.tipo === 'RA') valor = r2(l.valor_aluguel - l.valor_desconto);
		else if (l.tipo === 'RF') valor = l.base_ir;
		else if (l.tipo === 'RR') valor = l.valor !== l.base_ir ? l.base_ir : l.valor;
		// Subtotal da locação: aluguel pelo valor líquido; RF/RR pelo valor (com o D/C quando vêm junto com o aluguel); os demais pelo D/C
		const sinal = l.deb_cre === 'C' ? 1 : -1;
		if (l.tipo === 'RA') loc.subtotal += valor;
		else if (l.tipo === 'RF' || l.tipo === 'RR') loc.subtotal += loc.subtotal !== 0 ? sinal * l.base_ir : valor;
		else loc.subtotal += sinal * l.valor;
		loc.subtotal = r2(loc.subtotal);
		acumular(rec.somas, l, false);
		loc.linhas.push({
			id: l.id, tipo: l.tipo, servico: l.servico, descricao: l.servico_nome,
			aluguel_bruto: l.tipo === 'RA' ? l.valor_aluguel : null, desconto: l.tipo === 'RA' ? l.valor_desconto : null,
			valor, deb_cre: l.deb_cre, data_referencia: referencia, decimo: l.decimo,
		});
	}

	for (const r of recibos) {
		const [pre] = await consultar(`SELECT p.ID id, p.TOTAL_REPASSE total_repasse, p.VALOR_IRRF valor_irrf, p.VALOR_PIS valor_pis, p.VALOR_COFINS valor_cofins,
			p.VALOR_CSLL valor_csll, p.TOTAL_ALUGUEL total_aluguel, p.TOTAL_SERVICO total_servico, p.TOTAL_DESCONTO total_desconto, p.TOTAL_IR_PROP total_ir_prop,
			p.TOTAL_EXTRA total_extra, p.TOTAL_OUTROS total_outros, p.RETER_PIS_COFINS reter_pis_cofins, f.FIS_JUR fis_jur,
			(SELECT pg.LIG_CODIGO_CT_PAGAR FROM contrato_adm_ct_pagar pg WHERE pg.LIG_ID_PRENOTA = p.ID ORDER BY pg.ID_LIGACAO LIMIT 1) ct_pagar
			FROM prenota_servico p LEFT JOIN ${publico()}.cad_forn f ON f.CODIGO = p.LIG_ID_PROPRIETARIO
			WHERE p.LIG_ID_ORDEM_ADM = :codigo AND p.LIG_ID_PROPRIETARIO = :p ORDER BY p.ID LIMIT 1`, { codigo, p: r.proprietario.codigo });
		r.totais = totaisProprietario(r.somas, pre);
		const outros = r2(r.somas.repasse_extras + r.somas.repasse_faturloja + r.somas.repasse_res_sperata + r.somas.extras);
		delete r.somas;
		r.ct_pagar = n(pre && pre.ct_pagar);
		r.numero_recibo = String(r.ct_pagar).padStart(6, '0');
		r.resumo = resumoRecibo(pre, outros);
	}

	return {
		ordem, empresa: emp,
		parametros: {
			proprietario: p.proprietario, tipo_pessoa: p.tipoPessoa, tipo_pessoa_nome: NOMES_PESSOA[p.tipoPessoa], data_pagamento: p.dataPagamento,
			data_faturamento: p.dataFaturamento, referencia: p.referencia,
		},
		recibos,
	};
}

/**
 * Marca a emissão do recibo (AtualizarStatusRecibo do desktop): só com a ordem faturada, para os proprietários da tela
 * (pré-nota com taxa) do filtro. Devolve { ordem, atualizados: [{ proprietario, nome, ct_pagar }], referencia_alterada }.
 */
async function registrarEmissao(id, filtroFilial, corpo = {}, usuario = 0) {
	const ordem = await ordemDoRelatorio(id, filtroFilial);
	const referencia = t(corpo.referencia);
	const resultado = { ordem, atualizados: [], referencia_alterada: !!referencia && referencia !== referenciaPadrao(ordem) };
	if (ordem.situacao !== 'F') return resultado;
	const lista = (await proprietariosRecibo(ordem.numero, { proprietario: inteiro(corpo.proprietario), tipoPessoa: inteiro(corpo.tipo_pessoa) }))
		.filter((p, i, l) => p.ct_pagar > 0 && l.findIndex((x) => x.ct_pagar === p.ct_pagar) === i);
	for (const p of lista) {
		await executar(`UPDATE contrato_adm_ct_pagar SET DATA_EMISSAO_RECIBO = CURRENT_DATE, ID_USUARIO_EMISSOR_RECIBO = :usuario
			WHERE LIG_CODIGO_CT_PAGAR = :ct AND LIG_ID_ORDEM_ADM = :ordem`, { usuario: n(usuario), ct: p.ct_pagar, ordem: ordem.numero });
		resultado.atualizados.push({ proprietario: p.proprietario, nome: p.nome, ct_pagar: p.ct_pagar });
	}
	return resultado;
}

/**
 * Monta (e envia, se `enviar`) o e-mail do recibo de um proprietário, como btnEnviarEmailClick do desktop: destinatário
 * = e-mail do fornecedor, assunto "Recibo Proprietário: <cód>/Ordem <id>", corpo do modelo de e-mail (tipo C, com os
 * marcadores »E da empresa da ordem e »C/»D0 do proprietário) ou o texto informado, e o PDF anexo. Envio pelo servidor do
 * financeiro da empresa da ordem; sucesso grava DATA_ENVIO_EMAIL e ID_USUARIO_EMISSOR_RECIBO.
 * corpo: { proprietario, ct_pagar (opcional: o título do recibo), modelo, mensagem, pdf (base64), enviar }.
 */
async function emailRecibo(id, filtroFilial, corpo = {}, { usuario = 0, enviar = false } = {}) {
	const ordem = await ordemDoRelatorio(id, filtroFilial);
	const codProp = inteiro(corpo.proprietario);
	if (!codProp) throw invalido('Informe o proprietário do recibo.');
	// Com ct_pagar (Consulta recibos do proprietário), o recibo daquele título; sem ele, o primeiro do proprietário na ordem
	const doProprietario = await proprietariosRecibo(ordem.numero, { proprietario: codProp });
	const ct = inteiro(corpo.ct_pagar);
	const p = (ct && doProprietario.find((x) => x.ct_pagar === ct)) || doProprietario[0];
	if (!p) throw invalido(`O proprietário ${codProp} não tem recibo nesta ordem (só entram os proprietários com taxa de administração na pré-nota).`);
	if (!p.email_valido) throw invalido(`O proprietário ${p.proprietario}-${p.nome} não possui um e-mail válido, favor verificar!`);

	let texto = t(corpo.mensagem) ? String(corpo.mensagem) : '';
	const modelo = inteiro(corpo.modelo);
	if (!texto && modelo) {
		const [m] = await consultar('SELECT CONFIGURACAO configuracao FROM configuracao_modelo_email WHERE ID = :id', { id: modelo });
		if (!m) throw invalido('Modelo de e-mail não encontrado.');
		const [[e], [f]] = await Promise.all([
			consultar(`SELECT TRIM(RAZAO_SOCIAL) razao_social, TRIM(CNPJ) cnpj, TRIM(INSCRICAO) inscricao, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero,
				TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep FROM empresas WHERE FILIAL = :f`, { f: ordem.filial }),
			consultar(`SELECT TRIM(RAZAO_SOCIAL) razao_social, TRIM(CNPJ) cnpj, TRIM(INSCRICAO) inscricao, TRIM(ENDERECO) endereco, TRIM(BAIRRO) bairro,
				TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep, TRIM(TELEFONE) telefone, TRIM(EMAIL) email FROM ${publico()}.cad_forn WHERE CODIGO = :c`, { c: p.proprietario }),
		]);
		const emp = e || {};
		const forn = f || {};
		const enderecoEmpresa = [t(emp.endereco), t(emp.numero) ? `, ${t(emp.numero)}` : '', t(emp.complemento) ? ` - ${t(emp.complemento)}` : ''].join('');
		texto = carta.substituir(carta.decodificar(m.configuracao), {
			E0: ['123456', 'D'], E1: [emp.razao_social, 'E'], E2: [emp.cnpj, 'E'], E3: [emp.inscricao, 'E'], E4: [enderecoEmpresa, 'E'], E5: [emp.bairro, 'E'],
			E6: [emp.cidade, 'E'], E7: [emp.estado, 'E'], E8: [emp.cep, 'E'],
			C1: [forn.razao_social, 'E'], C2: [forn.cnpj, 'E'], C3: [forn.inscricao, 'E'], C4: [forn.endereco, 'E'], C5: [forn.bairro, 'E'],
			C6: [forn.cidade, 'E'], C7: [forn.estado, 'E'], C8: [forn.cep, 'E'], C9: [forn.telefone, 'E'], D0: [forn.email, 'E'],
		});
	}
	if (!texto) texto = `Prezado(a) ${p.nome},\n\nSegue em anexo o recibo do repasse de aluguéis da ordem ${ordem.numero} - ${ordem.descricao}.`;

	const pdf = String(corpo.pdf || '').replace(/^data:application\/pdf;base64,/, '');
	const conteudo = pdf ? Buffer.from(pdf, 'base64') : null;
	if (!conteudo || conteudo.subarray(0, 4).toString('latin1') !== '%PDF') throw invalido('O recibo em PDF não veio junto com o pedido de envio.');
	const mensagem = {
		para: emails(p.email),
		assunto: `Recibo Proprietário: ${p.proprietario}/Ordem ${ordem.numero}`,
		texto,
		anexos: [{ filename: `ReciboProprietario${p.ct_pagar}_${p.proprietario}.pdf`, content: conteudo, contentType: 'application/pdf' }],
	};
	const resumoMensagem = { para: mensagem.para.join(', '), assunto: mensagem.assunto, texto: mensagem.texto, anexo: { nome: mensagem.anexos[0].filename, bytes: conteudo.length } };
	if (!enviar) return { ordem, proprietario: p, mensagem: resumoMensagem, enviado: false };

	const smtp = await email.smtpFinanceiro(ordem.filial);
	if (smtp.erro) throw invalido(smtp.erro);
	const envio = await email.enviar(smtp, mensagem);
	if (!envio.ok) throw invalido(envio.erro);
	if (p.ct_pagar) {
		await executar(`UPDATE contrato_adm_ct_pagar SET DATA_ENVIO_EMAIL = CURRENT_DATE, ID_USUARIO_EMISSOR_RECIBO = :usuario
			WHERE LIG_CODIGO_CT_PAGAR = :ct AND LIG_ID_ORDEM_ADM = :ordem`, { usuario: n(usuario), ct: p.ct_pagar, ordem: ordem.numero });
	}
	return { ordem, proprietario: p, mensagem: resumoMensagem, enviado: true };
}

module.exports = { relatorioMovimento, opcoesRecibo, recibo, registrarEmissao, emailRecibo, referenciaPadrao, _interno: { resumoRecibo, totaisProprietario } };
