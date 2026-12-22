const b = require('../dfe/banco');
const filiais = require('../../../utils/filiais_usuario');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const { exigir, ErroCredito, PRI, PUB } = require('./estrutura');
const cat = require('./catalogo');
const { SITUACOES, DIVERGENTES } = require('./regras');
const { r2, soDigitos } = require('./leitura');

/*
 * Leitura dos créditos: listagem, totais e prévia. O usuário só vê as notas das empresas liberadas; o documento que a
 * Receita informou e não está no SAX (sem empresa) só aparece para quem tem todas as empresas.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const ORIGENS_XML = { NOTA_LANCADA: 'XML da nota lançada', DOCUMENTO_RECEBIDO: 'Documentos fiscais recebidos', SEM_XML: 'Sem XML' };
const MOTIVOS_ITEM = { OPERACAO_SEM_CREDITO: 'Operação isenta, imune, com alíquota zero, diferida ou suspensa', USO_CONSUMO_PESSOAL: 'Produto marcado como uso e consumo pessoal' };
const ehData = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const tributoDe = (v) => (String(v || '').toUpperCase() === 'IBS' ? 'IBS' : 'CBS');
const formatarDoc = (d) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : d);

/** Mês atual, quando a tela não manda o período. */
function periodo(q, hoje = new Date()) {
	const p = (n) => String(n).padStart(2, '0');
	const mes = `${hoje.getFullYear()}-${p(hoje.getMonth() + 1)}`;
	const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
	return { de: ehData(q.de) ? q.de : `${mes}-01`, ate: ehData(q.ate) ? q.ate : `${mes}-${p(fim)}` };
}

async function condicoes(req, q, tributo, e) {
	const x = cat.expressoes(tributo, e);
	const { de, ate } = periodo(q);
	const where = [`(D.TIPO = 'AQUISICAO' OR ${x.apurado} <> 0)`, 'D.EMISSAO BETWEEN :de AND :ate', `1 = 1${await filiais.condicao(req, 'D.FILIAL')}`];
	const repl = { de, ate };
	if (Number(q.empresa) > 0) { where.push('D.FILIAL = :empresa'); repl.empresa = Number(q.empresa); }
	const s = String(q.situacao || '');
	if (s === 'DIVERGENTES') { where.push(`${x.situacao} IN (:situacoes)`); repl.situacoes = DIVERGENTES; } else if (SITUACOES[s]) { where.push(`${x.situacao} = :situacao`); repl.situacao = s; }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const ou = [`D.EMITENTE_NOME LIKE :t${i}`, `D.NUMERO LIKE :t${i}`, `D.CHAVE LIKE :t${i}`];
		const d = soDigitos(p);
		if (d.length >= 3) { repl[`d${i}`] = `%${d}%`; ou.push(`D.EMITENTE_DOC LIKE :d${i}`, `D.CHAVE LIKE :d${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(tributo, e), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => b.escape(v)));
	}
	return { where: where.join(' AND '), repl, x };
}

function ordem(q, tributo, e, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const sql = pedida && cat.ordenacoes(tributo, e)[pedida.campo];
		if (sql) return `${sql} ${direcao}, D.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, D.ID ${direcao}`;
	} catch (erro) { /* ordem inválida: a padrão */ }
	return 'D.EMISSAO DESC, D.ID DESC';
}

const CAMPOS = (x) => `D.ID, D.FILIAL, D.NOTA, D.TIPO, D.CHAVE, D.MODELO, D.NUMERO, D.SERIE, D.EMITENTE_DOC, D.EMITENTE_NOME, D.EMITENTE_REGIME, D.FINALIDADE,
	DATE_FORMAT(D.EMISSAO, '%Y-%m-%d') EMISSAO, DATE_FORMAT(D.ENTRADA, '%Y-%m-%d') ENTRADA, D.VALOR, D.ORIGEM_XML, D.TEM_IBSCBS, D.MONOFASICO, D.SEM_DIREITO_MANUAL, D.SEM_DIREITO_MOTIVO,
	TRIM(EM.NOME_REDUZ) EMPRESA_NOME, DATE_FORMAT(O.PERIODO, '%Y-%m') PERIODO, O.DOCUMENTO_ID INFORMADO, ${x.destacado} DESTACADO, ${x.presumido} PRESUMIDO, ${x.semDireito} SEM_DIREITO, ${x.estorno} ESTORNO, ${x.esperado} ESPERADO,
	${x.apurado} APURADO, ${x.apropriado} APROPRIADO, ${x.aApropriar} A_APROPRIAR, ${x.saldo} SALDO, ${x.utilizado} UTILIZADO, ${x.situacao} SITUACAO`;

function montar(l) {
	const informado = l.INFORMADO !== null;
	const fisco = (v) => (informado ? r2(v) : null);
	return {
		id: Number(l.ID), empresa: l.FILIAL === null ? null : Number(l.FILIAL), empresa_nome: l.FILIAL === null ? '' : `${String(l.FILIAL).padStart(2, '0')} - ${l.EMPRESA_NOME || ''}`, nota: Number(l.NOTA) || null,
		chave: l.CHAVE || '', modelo: l.MODELO || '', modelo_rotulo: cat.MODELOS[l.MODELO] || (l.MODELO ? `Modelo ${l.MODELO}` : ''), numero: l.NUMERO || '', serie: l.SERIE || '',
		emitente: l.EMITENTE_NOME || '', emitente_doc: formatarDoc(l.EMITENTE_DOC || ''), regime: l.EMITENTE_REGIME, regime_rotulo: cat.REGIMES[l.EMITENTE_REGIME] || '',
		finalidade: l.FINALIDADE, finalidade_rotulo: cat.FINALIDADES[l.FINALIDADE] || '', emissao: l.EMISSAO, entrada: l.ENTRADA, valor: r2(l.VALOR), origem_xml: l.ORIGEM_XML, origem_xml_rotulo: ORIGENS_XML[l.ORIGEM_XML],
		tem_ibscbs: l.TEM_IBSCBS === 'S', monofasico: l.MONOFASICO === 'S', sem_direito_manual: l.SEM_DIREITO_MANUAL === 'S', sem_direito_motivo: l.SEM_DIREITO_MOTIVO || '',
		destacado: r2(l.DESTACADO), presumido: r2(l.PRESUMIDO), sem_direito: r2(l.SEM_DIREITO), estorno: r2(l.ESTORNO), esperado: r2(l.ESPERADO), informado, periodo: l.PERIODO,
		apurado: fisco(l.APURADO), apropriado: fisco(l.APROPRIADO), a_apropriar: fisco(l.A_APROPRIAR), saldo: fisco(l.SALDO), utilizado: fisco(l.UTILIZADO), situacao: l.SITUACAO, situacao_rotulo: SITUACOES[l.SITUACAO] || '',
	};
}

/** Listagem: { total, totais, data }. extras: colunas escolhidas com SQL. */
async function listar(req, q = {}, { extras = [] } = {}) {
	const e = await exigir();
	const tributo = tributoDe(q.tributo);
	const c = await condicoes(req, q, tributo, e);
	const from = cat.origem(tributo, e);
	if (String(q.somente_total) === '1') {
		const [n] = await b.consultar(`SELECT COUNT(*) total ${from} WHERE ${c.where}`, c.repl);
		return { total: Number(n.total) };
	}
	const catalogo = cat.colunas(tributo, e);
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const [resumo, linhas, semNota] = await Promise.all([
		totais(from, c),
		b.consultar(`SELECT ${CAMPOS(c.x)} ${extras.map((k) => `, ${catalogo[k].sql} AS col_${k}`).join('')} ${from} WHERE ${c.where}
			ORDER BY ${ordem(q, tributo, e, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, c.repl),
		estornosSemNota(req, q, c.x),
	]);
	resumo.totais.estornos_sem_nota = semNota;
	return { tributo, ...resumo, data: linhas.map((l) => ({ ...montar(l), ...Object.fromEntries(extras.map((k) => [`col_${k}`, l[`col_${k}`]])) })) };
}

/** Devoluções e notas de crédito do período que não citam uma única nota: não são abatidas, e a tela avisa. */
async function estornosSemNota(req, q, x) {
	const [l] = await b.consultar(`SELECT COUNT(*) n, IFNULL(SUM(${x.destacado}), 0) v FROM ${PRI}.credito_ibscbs_documento D WHERE D.TIPO = 'ESTORNO' AND D.CANCELADO = 'N' AND D.CHAVE_REFERENCIADA IS NULL
		AND ${x.destacado} > 0 AND D.EMISSAO BETWEEN :de AND :ate${await filiais.condicao(req, 'D.FILIAL')}${Number(q.empresa) > 0 ? ' AND D.FILIAL = :empresa' : ''}`, { ...periodo(q), empresa: Number(q.empresa) || 0 });
	return { quantidade: Number(l.n), valor: r2(l.v) };
}

async function totais(from, { where, repl, x }) {
	const ativo = (v) => `SUM(IF(T.CANCELADO = 'S', 0, T.${v}))`;
	const linhas = await b.consultar(`SELECT T.SITUACAO, COUNT(*) QTD, ${ativo('DESTACADO')} DESTACADO, ${ativo('ESPERADO')} ESPERADO, SUM(T.APURADO) APURADO, SUM(T.APROPRIADO) APROPRIADO,
			SUM(T.A_APROPRIAR) A_APROPRIAR, SUM(T.SALDO) SALDO, SUM(T.SAX_DIFERENTE = 'S') SAX_DIFERENTE
		FROM (SELECT D.CANCELADO, ${x.situacao} SITUACAO, ${x.destacado} DESTACADO, ${x.esperado} ESPERADO, ${x.apurado} APURADO, ${x.apropriado} APROPRIADO, ${x.aApropriar} A_APROPRIAR, ${x.saldo} SALDO, ${x.saxDiferente} SAX_DIFERENTE
			${from} WHERE ${where}) T GROUP BY T.SITUACAO`, repl);
	const soma = (c) => r2(linhas.reduce((s, l) => s + Number(l[c]), 0));
	const situacoes = Object.fromEntries(linhas.map((l) => [l.SITUACAO, { quantidade: Number(l.QTD), esperado: r2(l.ESPERADO) }]));
	return {
		total: soma('QTD'),
		totais: {
			destacado: soma('DESTACADO'), esperado: soma('ESPERADO'), apurado: soma('APURADO'), apropriado: soma('APROPRIADO'), a_apropriar: soma('A_APROPRIAR'), saldo: soma('SALDO'), situacoes,
			divergentes: DIVERGENTES.reduce((s, k) => s + (situacoes[k] ? situacoes[k].quantidade : 0), 0), sem_xml: situacoes.SEM_XML ? situacoes.SEM_XML.quantidade : 0, sax_diferente: soma('SAX_DIFERENTE'),
		},
	};
}

/** Documentos por id, só os que o usuário pode ver, na ordem pedida. */
async function lerDocumentos(req, ids, tributo = 'CBS') {
	const e = await exigir();
	const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))].slice(0, 500);
	if (!lista.length) return [];
	const x = cat.expressoes(tributo, e);
	const linhas = await b.consultar(`SELECT ${CAMPOS(x)} ${cat.origem(tributo, e)} WHERE D.ID IN (:lista)${await filiais.condicao(req, 'D.FILIAL')}`, { lista });
	const porId = new Map(linhas.map((l) => [Number(l.ID), montar(l)]));
	return lista.map((id) => porId.get(id)).filter(Boolean);
}

async function lerDocumento(req, id, tributo) {
	const [d] = await lerDocumentos(req, [id], tributo);
	if (!d) throw new ErroCredito(404, 'Documento não encontrado (ou de uma empresa que não está liberada para você).');
	return d;
}

/** Avisos da prévia, em frases para o usuário. */
function avisos(d, { exigirExtincao, sax, tributo }) {
	const a = [];
	const r = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
	const fisco = tributo === 'IBS' ? 'O Comitê Gestor' : 'A Receita';
	if (d.situacao === 'SEM_XML') a.push(d.chave ? 'O XML desta nota não está no MaestriaTech. Busque-o em Documentos fiscais recebidos para o crédito ser calculado.' : 'Nota sem chave de acesso e sem XML (por exemplo, nota de serviço). O crédito não é calculado aqui.');
	if (d.situacao === 'FALTA_NA_RECEITA') a.push(`${fisco} não listou esta nota no período consultado. Confira se a nota está autorizada e se o CNPJ do destinatário é o da empresa.`);
	if (d.situacao === 'FALTA_NO_SAX') a.push(`${fisco} informou um crédito desta nota, mas ela não está lançada no MaestriaTech. Confira se a compra é da empresa e lance a entrada.`);
	if (d.situacao === 'VALOR_DIFERENTE') a.push(`${fisco} apurou ${r(d.apurado)} e o esperado pelo XML é ${r(d.esperado)}.`);
	if (d.situacao === 'AGUARDANDO_FORNECEDOR') a.push(`${r(d.a_apropriar)} ainda dependem do pagamento do tributo pelo fornecedor. O crédito só vale depois disso.`);
	if (d.situacao === 'SEM_CREDITO' && !d.sem_direito_manual && !d.destacado) a.push(`O fornecedor não destacou ${tributo} no XML.`);
	if (d.sem_direito_manual && d.apropriado) a.push(`${fisco} mostra ${r(d.apropriado)} apropriados nesta nota marcada como sem direito. Avalie com o contador o estorno.`);
	if (d.situacao === 'CANCELADO' && d.apropriado) a.push(`A nota está cancelada no MaestriaTech, mas ${fisco.toLowerCase()} mostra ${r(d.apropriado)} apropriados.`);
	if (d.presumido) a.push(`${r(d.presumido)} de crédito presumido de ${tributo} informado nesta nota, emitida pela própria empresa, entram no esperado.`);
	if (d.monofasico) a.push('A nota tem itens com tributação monofásica. Esse valor não entra no total destacado.');
	if (!exigirExtincao) a.push('O parâmetro que exige o pagamento do tributo pelo fornecedor está desligado nesta empresa.');
	if (sax !== null && Math.abs(sax - d.destacado) > 0.05) a.push(`A nota no MaestriaTech está com ${r(sax)} de ${tributo} e o XML tem ${r(d.destacado)}. O cálculo usa o XML.`);
	return a;
}

/**
 * Recolhimentos da CBS desta nota feitos pela empresa como compradora (Pagamentos de CBS, formato de GET
 * /pagamento_cbs/nota/:chave). Vazio no IBS, sem chave ou sem a estrutura dos pagamentos.
 */
async function recolhimentosDaNota(req, d, tributo) {
	if (tributo !== 'CBS' || !d.chave) return [];
	const pagamentos = require('../pagamento_cbs');
	if (!(await pagamentos.estrutura.existe())) return [];
	return (await pagamentos.consulta.porChave(req, d.chave)).filter((r) => r.origem === 'RECOLHIDO_PELA_EMPRESA');
}

async function detalhe(req, id, q = {}) {
	const tributo = tributoDe(q.tributo);
	const e = await exigir();
	const d = await lerDocumento(req, id, tributo);
	const x = cat.expressoes(tributo, e);
	const [[extra], itens, oficial, citam] = await Promise.all([
		b.consultar(`SELECT ${x.exigir} EXIGIR, ${x.sax} MaestriaTech, DATE_FORMAT(D.SEM_DIREITO_EM, '%Y-%m-%d %H:%i:%s') EM, TRIM(V.NOME) POR
			FROM ${PRI}.credito_ibscbs_documento D ${e.parametro ? `LEFT JOIN ${PRI}.empresa_parametros PAR ON PAR.empresa_id = D.FILIAL` : ''} LEFT JOIN ${PUB}.cad_vend V ON V.CODIGO = D.SEM_DIREITO_USUARIO WHERE D.ID = :id`, { id: d.id }),
		b.consultar(`SELECT * FROM ${PRI}.credito_ibscbs_documento_item WHERE DOCUMENTO_ID = :id ORDER BY ITEM`, { id: d.id }),
		b.consultar(`SELECT O.*, DATE_FORMAT(O.PERIODO, '%Y-%m') PERIODO_MES, DATE_FORMAT(O.ATUALIZACAO, '%Y-%m-%d %H:%i:%s') ATUALIZADO FROM ${PRI}.credito_ibscbs_oficial O WHERE O.DOCUMENTO_ID = :id AND O.TRIBUTO = :tributo ORDER BY O.PERIODO, O.LANCAMENTO, O.ORIGEM`, { id: d.id, tributo }),
		d.chave ? b.consultar(`SELECT D.ID, D.NUMERO, D.SERIE, D.FINALIDADE, DATE_FORMAT(D.EMISSAO, '%Y-%m-%d') EMISSAO, ${x.destacado} VALOR
			FROM ${PRI}.credito_ibscbs_documento D WHERE D.TIPO = 'ESTORNO' AND D.CANCELADO = 'N' AND D.CHAVE_REFERENCIADA = :chave${await filiais.condicao(req, 'D.FILIAL')} ORDER BY D.EMISSAO`, { chave: d.chave }) : [],
	]);
	const sax = d.nota && d.modelo === '55' && d.origem_xml !== 'SEM_XML' ? r2(extra.SAX) : null;
	const estornos = citam.map((c) => ({ id: Number(c.ID), numero: c.NUMERO, serie: c.SERIE, finalidade: cat.FINALIDADES[c.FINALIDADE] || '', emissao: c.EMISSAO, valor: r2(c.VALOR) }));
	const recolhimentos = await recolhimentosDaNota(req, d, tributo);
	const listaAvisos = avisos(d, { exigirExtincao: extra.EXIGIR === 'S', sax, tributo });
	if (recolhimentos.some((r) => r.situacao === 'NAO_ABATIDO')) listaAvisos.push('Recolhido e não abatido do fornecedor: a empresa recolheu a CBS desta nota direto à Receita, e o valor não foi abatido (inteiro) do título a pagar do fornecedor.');
	return {
		...d, tributo, sax, exigir_extincao: extra.EXIGIR === 'S', sem_direito_por: extra.POR || '', sem_direito_em: extra.EM, estornos, recolhimentos,
		avisos: listaAvisos,
		itens: itens.map((i) => ({
			item: i.ITEM, descricao: i.DESCRICAO, produto: i.PRODUTO, cst: i.CST || '', classificacao: i.CLASSIFICACAO || '', valor: r2(i.VALOR), base: r2(i.BASE_CALCULO), motivo: MOTIVOS_ITEM[i.SEM_DIREITO] || '',
			aliquota: tributo === 'IBS' ? Number(i.ALIQUOTA_IBS_ESTADUAL) + Number(i.ALIQUOTA_IBS_MUNICIPAL) : Number(i.ALIQUOTA_CBS),
			tributo: tributo === 'IBS' ? r2(Number(i.VALOR_IBS_ESTADUAL) + Number(i.VALOR_IBS_MUNICIPAL)) : r2(i.VALOR_CBS),
		})),
		oficial: oficial.map((o) => ({
			periodo: o.PERIODO_MES, origem: tributo === 'CBS' ? (cat.ORIGENS_CBS[o.ORIGEM] || `Origem ${o.ORIGEM}`) : '', historico: o.HISTORICO || '', atualizacao: o.ATUALIZADO, apurado: r2(o.APURADO), inapropriavel: r2(o.INAPROPRIAVEL),
			suspenso: r2(o.SUSPENSO), prescrito: r2(o.PRESCRITO), excedente: r2(o.EXCEDENTE), a_apropriar: r2(o.A_APROPRIAR), apropriado: r2(o.APROPRIADO), utilizado: r2(o.UTILIZADO), saldo: r2(o.SALDO), ressarcimento: r2(o.PEDIDO_RESSARCIMENTO),
		})),
	};
}

/** Marca (motivo) ou desmarca (motivo vazio) os documentos. Devolve os dados de antes para a auditoria. */
async function marcarSemDireito(req, ids, marcar, motivo) {
	const docs = await lerDocumentos(req, ids);
	if (!docs.length) throw new ErroCredito(404, 'Nenhum documento encontrado para marcar.');
	const texto = String(motivo || '').trim();
	if (marcar && texto.length < 5) throw new ErroCredito(422, 'Informe o motivo (pelo menos 5 letras).');
	if (texto.length > 255) throw new ErroCredito(422, 'O motivo pode ter até 255 letras.');
	const mudam = docs.filter((d) => d.sem_direito_manual !== marcar || (marcar && d.sem_direito_motivo !== texto));
	if (mudam.length) {
		await b.executar(`UPDATE ${PRI}.credito_ibscbs_documento SET SEM_DIREITO_MANUAL = :sn, SEM_DIREITO_MOTIVO = :motivo, SEM_DIREITO_USUARIO = :usuario, SEM_DIREITO_EM = ${marcar ? 'NOW()' : 'NULL'} WHERE ID IN (:ids)`,
			{ sn: marcar ? 'S' : 'N', motivo: marcar ? texto : null, usuario: marcar ? Number(req.userId) || null : null, ids: mudam.map((d) => d.id) });
	}
	return { mudam, motivo: marcar ? texto : '' };
}

/** Empresas liberadas para o filtro, agrupadas pela raiz do CNPJ. */
async function empresas(req) {
	await exigir();
	const linhas = await b.consultar(`SELECT FILIAL, TRIM(NOME_REDUZ) NOME, CNPJ FROM ${PRI}.empresas WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`);
	return linhas.map((l) => ({ filial: Number(l.FILIAL), nome: l.NOME || '', cnpj: soDigitos(l.CNPJ), base: soDigitos(l.CNPJ).slice(0, 8) })).filter((l) => l.base.length === 8);
}

module.exports = { listar, detalhe, lerDocumentos, marcarSemDireito, empresas, periodo, tributoDe, avisos };
