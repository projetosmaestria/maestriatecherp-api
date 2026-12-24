const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const b = require('./baixa/banco');
const juros = require('./baixa/juros');
const vencimentos = require('../../utils/vencimento');

/*
 * Agrupamento/desmembramento de títulos a receber e a pagar (TForm_AgrupaDuplicata do SAX desktop, com DadosAgrup.pas e
 * uFrmRateioPagarAgrupado.pas) e o cancelamento (ppCancelarAgrupamentoDesmembramentoClick de RECEBER.pas e
 * Cancelaragrupamentodesmembramento1Click de PAGAR.pas). Serviço único: a tela e as ações das listagens passam por aqui.
 *
 * Efetivar (como o desktop):
 *   - grupo novo = maior número de grupo da tabela + 1 (trava nomeada para duas gravações não pegarem o mesmo número);
 *   - os títulos novos nascem em aberto (VALOR_PAGO 0) com AGRUP_ORIGEM = grupo e o histórico "(origem: códigos)";
 *   - os títulos originais (originadores) ficam com AGRUP_DESTINO = grupo e DESCONTO = 0 (não são mais baixados direto);
 *   - contas a pagar com rateio: as linhas de rateio dos originais ficam com AGRUP_DESTINO = grupo (original sem rateio
 *     ganha uma linha de 100% com o plano/centro/projeto dele, como o desktop) e cada parcela nova recebe as linhas do
 *     rateio informado (percentual sobre o valor da parcela) com AGRUP_ORIGEM = grupo.
 * Cancelar: só quando nenhum título gerado foi baixado, descontado, reagrupado ou tem boleto; os originais voltam a ficar
 * livres (AGRUP_DESTINO = 0) e os gerados (com o rateio deles) são excluídos.
 *
 * Diferenças em relação ao desktop (correções): os valores do rateio de cada parcela seguem a proporção do valor da
 * parcela (o desktop divide o valor do rateio pelo número de parcelas, sem considerar juros/desconto nem parcelas de
 * valores diferentes) e o rateio precisa fechar 100%; o número do grupo considera também AGRUP_ORIGEM (grupos antigos cujos
 * originais foram alterados); o cancelamento recusa título gerado que foi agrupado de novo ou tem boleto emitido.
 */

class ErroAgrupamento extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const TIPOS = {
	R: { tabela: 'ct_receb', pessoa: 'CLIENTE', tipoColuna: 'TIPO_RECEBIMENTO', documento: 50, titulo: 'a receber', rotuloPessoa: 'cliente', rotuloTipo: 'tipo de recebimento' },
	P: { tabela: 'ct_pagar', pessoa: 'FORNECEDOR', tipoColuna: 'TIPO_PAGAMENTO', documento: 30, titulo: 'a pagar', rotuloPessoa: 'fornecedor', rotuloTipo: 'tipo de pagamento' },
};
function tipoDe(tipo) {
	const t = TIPOS[String(tipo || '').toUpperCase()];
	if (!t) throw new ErroAgrupamento(422, 'Tipo inválido (R = contas a receber, P = contas a pagar).');
	return { ...t, codigo: String(tipo).toUpperCase() };
}
const tab = (tipo) => `${b.FIN()}.${tipoDe(tipo).tabela}`;

const r2 = b.r2;
const n = (v) => Number(v) || 0;
const inteiros = (lista) => [...new Set((Array.isArray(lista) ? lista : String(lista || '').split(',')).map((x) => parseInt(x, 10)).filter((x) => x > 0))];
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const competenciaValida = (c) => /^(0[1-9]|1[0-2])\/\d{4}$/.test(String(c || '').trim());

// ---------- cálculos (sem banco) ----------

const p2 = (x) => String(x).padStart(2, '0');
const isoDe = (d) => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
const utc = (iso) => new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
function somarDias(iso, dias) {
	const d = utc(iso);
	d.setUTCDate(d.getUTCDate() + Number(dias || 0));
	return isoDe(d);
}
/** IncMonth do Delphi: mesmo dia no mês somado, limitado ao último dia do mês. */
function somarMeses(iso, meses, dia) {
	const d = utc(iso);
	const alvo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + Number(meses || 0), 1));
	const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
	alvo.setUTCDate(Math.min(dia || d.getUTCDate(), ultimo));
	return isoDe(alvo);
}
const competenciaDe = (iso) => `${String(iso).slice(5, 7)}/${String(iso).slice(0, 4)}`;
const diasEntre = (de, ate) => Math.round((utc(ate) - utc(de)) / 86400000);

/** Divide um valor em `quantidade` partes iguais (2 casas); a última fecha a diferença (GeraParcelas do desktop). */
function dividir(total, quantidade) {
	const q = Math.max(1, parseInt(quantidade, 10) || 1);
	const parte = r2(total / q);
	const lista = [];
	let soma = 0;
	for (let i = 1; i <= q; i++) {
		const v = i < q ? parte : r2(total - soma);
		lista.push(v);
		soma = r2(soma + v);
	}
	return lista;
}

/**
 * Parcelas novas como o GeraParcelas do desktop. modo 'intervalo': a 1ª vence `primeira` dias depois de hoje e as demais
 * a cada `intervalo` dias; modo 'dia': a 1ª fica `primeira` meses depois de hoje e todas vencem no dia `intervalo` de cada mês.
 */
function gerarParcelas({ total, quantidade = 1, modo = 'intervalo', primeira = 0, intervalo = 30, hoje }) {
	const dia0 = b.dataValida(hoje) || b.agora().data;
	const q = Math.min(Math.max(1, parseInt(quantidade, 10) || 1), 360);
	const valores = dividir(total, q);
	const lista = [];
	for (let i = 1; i <= q; i++) {
		let vencimento;
		if (modo === 'dia') {
			const base = n(primeira) > 0 ? somarMeses(dia0, n(primeira)) : dia0;
			const dia = Math.min(Math.max(parseInt(intervalo, 10) || utc(dia0).getUTCDate(), 1), 31);
			vencimento = somarMeses(base, i - 1, dia);
		} else {
			const base = n(primeira) > 0 ? somarDias(dia0, n(primeira)) : dia0;
			vencimento = somarDias(base, (parseInt(intervalo, 10) || 0) * (i - 1));
		}
		lista.push({ parcela: i, documento: '', valor: valores[i - 1], vencimento, competencia: competenciaDe(vencimento) });
	}
	return lista;
}

/** Prazo médio em dias das parcelas (média dos dias de hoje até cada vencimento). */
function prazoMedio(parcelas, hoje) {
	const dia0 = b.dataValida(hoje) || b.agora().data;
	if (!parcelas || !parcelas.length) return 0;
	return r2(parcelas.reduce((s, p) => s + diasEntre(dia0, p.vencimento), 0) / parcelas.length);
}

/** Total das novas parcelas: soma dos originais + juros + multa − desconto. */
function totalAgrupado(titulos, { juros: j = 0, multa = 0, desconto = 0 } = {}) {
	const base = r2((titulos || []).reduce((s, t) => s + n(t.valor), 0));
	return { base, juros: r2(j), multa: r2(multa), desconto: r2(desconto), total: r2(base + n(j) + n(multa) - n(desconto)) };
}

/**
 * Rateio de cada parcela nova: cada linha recebe o percentual sobre o valor da parcela (2 casas) e a última linha fecha a
 * diferença, para o rateio de cada parcela somar o valor dela.
 */
function distribuirRateio(linhas, parcelas) {
	const resultado = [];
	for (const p of parcelas) {
		let soma = 0;
		linhas.forEach((l, i) => {
			const valor = i < linhas.length - 1 ? r2(n(p.valor) * n(l.percentual) / 100) : r2(n(p.valor) - soma);
			soma = r2(soma + valor);
			resultado.push({ ...l, parcela: p.parcela, valor, base: r2(p.valor) });
		});
	}
	return resultado;
}

// ---------- trava nomeada do número do grupo ----------

async function comTrava(tipo, trabalho) {
	const nome = `${bancoEmpresa.prefixo()}_saxweb_agrupamento_${tipoDe(tipo).tabela}`;
	const trava = await db_principal.transaction();
	try {
		const [r] = await db_principal.query('SELECT GET_LOCK(:nome, 30) AS ok', { type: QueryTypes.SELECT, replacements: { nome }, transaction: trava });
		if (Number(r.ok) !== 1) throw new ErroAgrupamento(409, 'Outro agrupamento está sendo gravado agora. Tente de novo em instantes.');
		return await trabalho();
	} finally {
		await db_principal.query('SELECT RELEASE_LOCK(:nome)', { replacements: { nome }, transaction: trava }).catch(() => {});
		await trava.commit().catch(() => {});
	}
}

async function proximoGrupo(t, tipo) {
	const [r] = await b.consultar(`SELECT GREATEST(IFNULL(MAX(AGRUP_DESTINO), 0), IFNULL(MAX(AGRUP_ORIGEM), 0)) + 1 AS grupo FROM ${tab(tipo)}`, {}, t);
	return Number(r && r.grupo) || 1;
}

// ---------- parâmetros ----------

async function parametros(t) {
	const [p] = await b.consultar(`SELECT * FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => [null]);
	const sn = (c) => String((p && p[c]) || '').toUpperCase() === 'S';
	return { segundoAgrupamento: sn('SEGUNDO_AGRUPAMENTO'), atualizarIndice: sn('ATUALIZAR_TITULOS_INDICE_FINAN'), comissaoPorParcela: String((p && p.TIPO_PGTO_COMIS) || '').toUpperCase() === 'P' };
}

// ---------- títulos que podem ser agrupados ----------

const SEM_DATA = (c) => `(C.${c} IS NULL OR C.${c} <= '1900-01-01')`;
const EM_ABERTO = `IFNULL(C.VALOR_PAGO, 0) = 0 AND ${SEM_DATA('DATA_PGTO')}`;

/** Condição dos títulos que o desktop oferece para agrupar (ExibirDados). */
function condicaoLivre(tipo, { segundoAgrupamento }) {
	const partes = [`C.${tipoDe(tipo).pessoa} <> 0`, EM_ABERTO, 'IFNULL(C.AGRUP_DESTINO, 0) = 0'];
	if (!segundoAgrupamento) partes.push('IFNULL(C.AGRUP_ORIGEM, 0) = 0');
	if (tipo === 'R') partes.push('IFNULL(C.CONTA_DESCONTO, 0) = 0', SEM_DATA('CARTORIO'), SEM_DATA('CAUCAO'), SEM_DATA('INADIMPLENCIA'));
	return partes.join(' AND ');
}

function colunasTitulo(tipo) {
	const T = tipoDe(tipo);
	const pessoa = tipo === 'R'
		? `(SELECT TRIM(COALESCE(NULLIF(TRIM(X.NOME), ''), X.APELIDO)) FROM ${b.PUB()}.cad_clie X WHERE X.CODIGO = C.CLIENTE)`
		: `(SELECT TRIM(COALESCE(NULLIF(TRIM(X.RAZAO_SOCIAL), ''), X.NOME_FANTASIA)) FROM ${b.PUB()}.cad_forn X WHERE X.CODIGO = C.FORNECEDOR)`;
	return `C.CODIGO AS codigo, C.FILIAL AS filial, TRIM(C.DOCUMENTO) AS documento, IFNULL(C.PARCELA, 0) AS parcela, C.${T.pessoa} AS pessoa, ${pessoa} AS pessoa_nome,
		C.VALOR AS valor, DATE_FORMAT(C.VENCIMENTO, '%Y-%m-%d') AS vencimento, TRIM(C.COMPETENCIA) AS competencia, C.${T.tipoColuna} AS tipo_recebimento,
		(SELECT TRIM(TR.NOME) FROM ${b.FIN()}.tip_rece TR WHERE TR.CODIGO = C.${T.tipoColuna} LIMIT 1) AS tipo_nome,
		C.CENTRO_CUSTO AS plano, (SELECT TRIM(SUBSTRING_INDEX(PF.NOME, '\\r', 1)) FROM ${b.PRI()}.plano_financeiro PF WHERE PF.CODIGO = C.CENTRO_CUSTO) AS plano_nome,
		C.DEPART AS centro, (SELECT TRIM(CC.NOME) FROM ${b.PRI()}.centro_custo CC WHERE CC.CODIGO = C.DEPART AND C.DEPART > 0) AS centro_nome,
		${tipo === 'R' ? `(SELECT TRIM(COALESCE(NULLIF(TRIM(V.NOME), ''), V.APELIDO)) FROM ${b.PUB()}.cad_vend V WHERE V.CODIGO = C.VENDEDOR)` : "''"} AS vendedor_nome,
		IFNULL(C.AGRUP_ORIGEM, 0) AS agrup_origem, IFNULL(C.AGRUP_DESTINO, 0) AS agrup_destino,
		IFNULL(C.DESCONTO, 0) AS desconto, IFNULL(C.JUROS, 0) AS juros_titulo, IFNULL(C.VALOR_PAGO, 0) AS valor_pago, DATE_FORMAT(C.DATA_PGTO, '%Y-%m-%d') AS data_pagamento,
		IFNULL(C.ID_PROJETO, 0) AS projeto, IFNULL(C.ID_ATIVIDADE, 0) AS atividade, IFNULL(C.CHAVE_MVTO, 0) AS chave_mvto,
		${tipo === 'R' ? "TRIM(IFNULL(C.NUM_BLOQUETO, ''))" : "''"} AS boleto, ${tipo === 'R' ? 'C.VENDEDOR' : '0'} AS vendedor, ${tipo === 'R' ? 'IFNULL(C.BOX, 0)' : '0'} AS box,
		${tipo === 'R' ? 'IFNULL(C.ACRESCIMO, 0)' : '0'} AS acrescimo, ${tipo === 'P' ? "IFNULL(C.LIBERADO_PAGAMENTO, 'N')" : "'S'"} AS liberado`;
}

/** Juros e multa de hoje de cada título pelas regras do tipo de recebimento (UCalculadorJuros/UCalculadorMulta). */
async function comJuros(t, linhas, hoje) {
	const regras = await juros.regras(t, linhas.map((l) => l.tipo_recebimento));
	return linhas.map((l) => {
		const c = juros.calcular({ valor: l.valor, vencimento: l.vencimento }, regras.get(Number(l.tipo_recebimento)), hoje);
		return { ...l, valor: r2(l.valor), dias_atraso: c.dias_atraso, juros: c.juros, multa: c.multa };
	});
}

/**
 * Títulos em aberto que podem ser agrupados, com os filtros da tela (pessoa, plano, tipo, vencimento, empresa ou códigos)
 * e a condição de visibilidade do usuário (`escopo`, SQL começando com " AND " sobre o apelido C).
 */
async function titulos(tipo, filtros = {}, { escopo = '', limite = 500 } = {}) {
	const T = tipoDe(tipo);
	const p = await parametros();
	const cond = [condicaoLivre(T.codigo, p)];
	const repl = {};
	const codigos = inteiros(filtros.codigos);
	if (codigos.length) { cond.push('C.CODIGO IN (:codigos)'); repl.codigos = codigos; }
	if (n(filtros.pessoa) > 0) { cond.push(`C.${T.pessoa} = :pessoa`); repl.pessoa = n(filtros.pessoa); }
	if (n(filtros.tipo_recebimento) > 0) { cond.push(`C.${T.tipoColuna} = :tipo`); repl.tipo = n(filtros.tipo_recebimento); }
	if (n(filtros.plano) > 0) { cond.push('C.CENTRO_CUSTO = :plano'); repl.plano = n(filtros.plano); }
	if (n(filtros.filial) > 0) { cond.push('C.FILIAL = :filial'); repl.filial = n(filtros.filial); }
	if (b.dataValida(filtros.vencimento_inicial)) { cond.push('C.VENCIMENTO >= :vi'); repl.vi = b.dataValida(filtros.vencimento_inicial); }
	if (b.dataValida(filtros.vencimento_final)) { cond.push('C.VENCIMENTO <= :vf'); repl.vf = b.dataValida(filtros.vencimento_final); }
	const linhas = await b.consultar(`SELECT ${colunasTitulo(T.codigo)} FROM ${tab(T.codigo)} C WHERE ${cond.join(' AND ')}${escopo || ''}
		ORDER BY C.VENCIMENTO, C.DOCUMENTO, C.CODIGO LIMIT ${Number(limite) + 1}`, repl);
	const hoje = b.agora().data;
	const lista = (await comJuros(null, linhas.slice(0, limite), hoje)).map((l) => ({
		...l, documento: texto(l.documento), pessoa_nome: texto(l.pessoa_nome), tipo_nome: texto(l.tipo_nome),
		plano_nome: texto(l.plano_nome), centro_nome: texto(l.centro_nome), vendedor_nome: texto(l.vendedor_nome),
		// Título com boleto emitido não é agrupado (o desktop não mostra a caixa de seleção)
		selecionavel: !l.boleto, motivo: l.boleto ? 'Tem boleto emitido (nosso número): não pode ser agrupado.' : '',
		gerado_por_agrupamento: n(l.agrup_origem) > 0,
	}));
	return { parametros: { segundo_agrupamento: p.segundoAgrupamento, atualizar_indice: p.atualizarIndice, comissao_por_parcela: p.comissaoPorParcela }, data: lista, mais: linhas.length > limite };
}

/** Um título (qualquer situação) para iniciar a tela a partir dele ou para o cancelamento. */
async function titulo(tipo, codigo, t = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT ${colunasTitulo(tipo)}, ${tipo === 'R' ? 'IFNULL(C.CONTA_DESCONTO, 0)' : '0'} AS conta_desconto,
		${tipo === 'R' ? "IFNULL(C.EM_REMESSA, 'N')" : "'N'"} AS em_remessa
		FROM ${tab(tipo)} C WHERE C.CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo: n(codigo) }, t);
	return l ? { ...l, documento: texto(l.documento), pessoa_nome: texto(l.pessoa_nome), tipo_nome: texto(l.tipo_nome) } : null;
}

/** Nome do plano financeiro (para a tela abrir com o filtro a partir de um título). */
const nomePlano = (codigo) => b.consultar(`SELECT CODIGO AS codigo, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) AS nome FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, { c: n(codigo) });

// ---------- rateio (contas a pagar) ----------

/**
 * Rateio dos títulos originais (CreateAgrupamento do uFrmRateioPagarAgrupado): as linhas de cada original (ou o próprio
 * título, sem rateio, como uma linha de 100%) e a sugestão para as parcelas novas — as linhas somadas por plano, centro de
 * custo, projeto e atividade, com o percentual sobre a soma.
 */
async function rateioOriginais(codigos, t = null) {
	const lista = inteiros(codigos);
	if (!lista.length) return { base: 0, originais: [], sugestao: [], tem_rateio: false };
	const linhas = await b.consultar(`
		SELECT p.CODIGO AS titulo, IF(p.PARCELA = 0, 1, p.PARCELA) AS parcela, TRIM(p.DOCUMENTO) AS documento, r.ID AS id,
		       IF(r.PLANO_ID > 0, r.PLANO_ID, p.CENTRO_CUSTO) AS plano, IF(r.CENTROCUSTO_ID > 0, r.CENTROCUSTO_ID, p.DEPART) AS centro,
		       IF(r.PROJETO_ID > 0, r.PROJETO_ID, IFNULL(p.ID_PROJETO, 0)) AS projeto, IF(r.ATIVIDADE_ID > 0, r.ATIVIDADE_ID, IFNULL(p.ID_ATIVIDADE, 0)) AS atividade,
		       IF(r.VALOR > 0, r.VALOR, p.VALOR) AS valor, IF(r.PERCENTUAL > 0, r.PERCENTUAL, 100) AS percentual
		  FROM ${b.FIN()}.ct_pagar p LEFT JOIN ${b.FIN()}.ct_rateio r ON r.PAGAR_ID = p.CODIGO
		 WHERE p.CODIGO IN (:lista) ORDER BY p.CODIGO, r.ID`, { lista }, t);
	const nomes = await nomesRateio(linhas, t);
	const comNomes = linhas.map((l) => ({ ...l, documento: texto(l.documento), valor: r2(l.valor), percentual: n(l.percentual), ...nomes(l) }));
	const base = r2(comNomes.reduce((s, l) => s + l.valor, 0));
	const grupos = new Map();
	for (const l of comNomes) {
		const chave = [l.plano, l.centro, l.projeto, l.atividade].map(n).join('|');
		const g = grupos.get(chave) || { plano: n(l.plano), centro: n(l.centro), projeto: n(l.projeto), atividade: n(l.atividade), valor: 0, plano_nome: l.plano_nome, centro_nome: l.centro_nome, projeto_nome: l.projeto_nome, atividade_nome: l.atividade_nome };
		g.valor = r2(g.valor + l.valor);
		grupos.set(chave, g);
	}
	const sugestao = [...grupos.values()];
	// Percentuais com 3 casas; o último fecha 100%
	let soma = 0;
	sugestao.forEach((g, i) => {
		g.percentual = i < sugestao.length - 1 ? Math.round((base ? (g.valor * 100) / base : 0) * 1000) / 1000 : Math.round((100 - soma) * 1000) / 1000;
		soma += g.percentual;
	});
	return { base, originais: comNomes, sugestao, tem_rateio: comNomes.some((l) => l.id) };
}

async function nomesRateio(linhas, t) {
	const ids = (c) => [...new Set(linhas.map((l) => n(l[c])).filter((x) => x > 0))];
	const [planos, centros, projetos, atividades] = await Promise.all([
		ids('plano').length ? b.consultar(`SELECT CODIGO AS c, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) AS nome FROM ${b.PRI()}.plano_financeiro WHERE CODIGO IN (:l)`, { l: ids('plano') }, t) : [],
		ids('centro').length ? b.consultar(`SELECT CODIGO AS c, TRIM(NOME) AS nome FROM ${b.PRI()}.centro_custo WHERE CODIGO IN (:l)`, { l: ids('centro') }, t) : [],
		ids('projeto').length ? b.consultar(`SELECT ID_PROJETO AS c, TRIM(DESCRICAO) AS nome FROM ${b.PUB()}.projeto WHERE ID_PROJETO IN (:l)`, { l: ids('projeto') }, t).catch(() => []) : [],
		ids('atividade').length ? b.consultar(`SELECT ID_ATIVIDADE AS c, LIG_ID_PROJETO AS p, TRIM(DESCRICAO) AS nome FROM ${b.PUB()}.projeto_atividades WHERE ID_ATIVIDADE IN (:l)`, { l: ids('atividade') }, t).catch(() => []) : [],
	]);
	const mapa = (lista) => new Map(lista.map((x) => [n(x.c), texto(x.nome)]));
	const [mp, mc, mj] = [mapa(planos), mapa(centros), mapa(projetos)];
	const ma = new Map(atividades.map((x) => [`${n(x.p)}|${n(x.c)}`, texto(x.nome)]));
	return (l) => ({
		plano_nome: mp.get(n(l.plano)) || '', centro_nome: mc.get(n(l.centro)) || '', projeto_nome: mj.get(n(l.projeto)) || '',
		atividade_nome: ma.get(`${n(l.projeto)}|${n(l.atividade)}`) || '',
	});
}

// ---------- validação do pedido ----------

/**
 * Confere o pedido de agrupamento: originais, parcelas (documento, valor, vencimento, competência), soma = total, dados das
 * contas novas e rateio. Devolve a lista de problemas (vazia = ok). `originais` são os títulos lidos do banco.
 */
function problemasDoPedido(tipo, pedido, originais) {
	const T = tipoDe(tipo);
	const erros = [];
	const pedidos = inteiros(pedido.codigos);
	if (!pedidos.length) erros.push('Marque os títulos que serão agrupados ou desmembrados.');
	const achados = new Set(originais.map((o) => n(o.codigo)));
	const faltando = pedidos.filter((c) => !achados.has(c));
	if (faltando.length) {
		// Sem os títulos, os totais não fazem sentido: só este aviso
		return [`Título(s) ${faltando.join(', ')} não está(ão) mais disponível(is) para agrupar (já baixado, agrupado, descontado, com boleto ou fora das suas empresas). Atualize a lista.`];
	}
	for (const v of ['juros', 'multa', 'desconto']) if (n(pedido[v]) < 0) erros.push(`O valor de ${v} não pode ser negativo.`);
	const tot = totalAgrupado(originais, pedido);
	if (pedidos.length && !(tot.total > 0)) erros.push('O total das novas parcelas precisa ser maior que zero (o desconto não pode ser maior que o valor dos títulos).');
	const parcelas = Array.isArray(pedido.parcelas) ? pedido.parcelas : [];
	if (!parcelas.length) erros.push('Informe ao menos uma parcela nova.');
	if (parcelas.length > 360) erros.push('No máximo 360 parcelas por vez.');
	const docs = [];
	parcelas.forEach((p, i) => {
		const rot = `Parcela ${i + 1}`;
		const doc = String(p.documento || '').trim();
		if (!doc) docs.push(i + 1);
		else if (doc.length > T.documento) erros.push(`${rot}: o documento pode ter até ${T.documento} caracteres.`);
		if (!(r2(p.valor) > 0)) erros.push(`${rot}: informe um valor maior que zero.`);
		if (!b.dataValida(p.vencimento)) erros.push(`${rot}: informe o vencimento.`);
		else if (vencimentos.erro(p.vencimento)) erros.push(`${rot}: ${vencimentos.erro(p.vencimento)}`);
		if (!competenciaValida(p.competencia)) erros.push(`${rot}: competência inválida (use MM/AAAA).`);
	});
	if (docs.length) erros.push(`Informe o número do documento das parcelas ${docs.join(', ')}.`);
	const soma = r2(parcelas.reduce((s, p) => s + r2(p.valor), 0));
	if (parcelas.length && pedidos.length && Math.abs(soma - tot.total) > 0.009) {
		erros.push(`A soma das parcelas (R$ ${b.moeda(soma)}) é diferente do total a ${tipo === 'R' ? 'receber' : 'pagar'} (R$ ${b.moeda(tot.total)}).`);
	}
	const d = pedido.dados || {};
	if (!(n(d.filial) > 0)) erros.push('Escolha a empresa das contas novas.');
	if (!(n(d.pessoa) > 0)) erros.push(`Escolha o ${T.rotuloPessoa} das contas novas.`);
	if (!(n(d.tipo_recebimento) > 0)) erros.push(`Escolha o ${T.rotuloTipo} das contas novas.`);
	if (!(n(d.plano) > 0)) erros.push('Escolha o plano financeiro das contas novas.');
	if (tipo === 'R' && !(n(d.vendedor) > 0)) erros.push('Escolha o vendedor das contas novas.');
	if (pedido.rateio) {
		if (tipo !== 'P') erros.push('O rateio no agrupamento é só para contas a pagar.');
		const linhas = Array.isArray(pedido.rateio) ? pedido.rateio : [];
		if (!linhas.length) erros.push('O rateio precisa de ao menos uma linha (ou desmarque "Gravar rateio").');
		linhas.forEach((l, i) => {
			if (!(n(l.plano) > 0)) erros.push(`Rateio, linha ${i + 1}: escolha o plano financeiro.`);
			if (!(n(l.percentual) > 0)) erros.push(`Rateio, linha ${i + 1}: o percentual precisa ser maior que zero.`);
			if (n(l.atividade) > 0 && !(n(l.projeto) > 0)) erros.push(`Rateio, linha ${i + 1}: a atividade exige o projeto.`);
		});
		const pct = linhas.reduce((s, l) => s + n(l.percentual), 0);
		if (linhas.length && Math.abs(pct - 100) > 0.011) erros.push(`O rateio precisa somar 100% (está em ${pct.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}%).`);
	}
	return erros;
}

/** Confere no banco os códigos das contas novas (empresa, pessoa, tipo, plano, centro, vendedor, série e rateio). */
async function problemasDosCadastros(tipo, pedido, t) {
	const T = tipoDe(tipo);
	const d = pedido.dados || {};
	const erros = [];
	const existe = async (sql, repl) => {
		const [r] = await b.consultar(sql, repl, t).catch(() => [null]);
		return r || null;
	};
	if (n(d.filial) > 0 && !(await existe(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :c`, { c: n(d.filial) }))) erros.push(`A empresa ${d.filial} não existe.`);
	if (n(d.pessoa) > 0 && !(await existe(`SELECT CODIGO FROM ${b.PUB()}.${tipo === 'R' ? 'cad_clie' : 'cad_forn'} WHERE CODIGO = :c`, { c: n(d.pessoa) }))) erros.push(`O ${T.rotuloPessoa} ${d.pessoa} não existe.`);
	if (n(d.tipo_recebimento) > 0 && !(await existe(`SELECT CODIGO FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') <> 'N'`, { c: n(d.tipo_recebimento) }))) erros.push(`O ${T.rotuloTipo} ${d.tipo_recebimento} não existe ou está inativo.`);
	const planos = [n(d.plano), ...(Array.isArray(pedido.rateio) ? pedido.rateio.map((l) => n(l.plano)) : [])].filter((x) => x > 0);
	for (const p of [...new Set(planos)]) {
		if (!(await existe(`SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c AND TIPO = 'O'`, { c: p }))) erros.push(`O plano financeiro ${p} não existe ou não é uma conta de lançamento (operacional).`);
	}
	const centros = [n(d.centro), ...(Array.isArray(pedido.rateio) ? pedido.rateio.map((l) => n(l.centro)) : [])].filter((x) => x > 0);
	for (const c of [...new Set(centros)]) {
		if (!(await existe(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c }))) erros.push(`O centro de custo ${c} não existe.`);
	}
	if (tipo === 'R' && n(d.vendedor) > 0 && !(await existe(`SELECT CODIGO FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: n(d.vendedor) }))) erros.push(`O vendedor ${d.vendedor} não existe.`);
	if (n(d.serie) > 0 && !(await existe(`SELECT CODIGO FROM ${b.PRI()}.series WHERE CODIGO = :c`, { c: n(d.serie) }))) erros.push(`A série ${d.serie} não existe.`);
	for (const l of Array.isArray(pedido.rateio) ? pedido.rateio : []) {
		if (n(l.projeto) > 0 && !(await existe(`SELECT ID_PROJETO FROM ${b.PUB()}.projeto WHERE ID_PROJETO = :c`, { c: n(l.projeto) }))) erros.push(`O projeto ${l.projeto} não existe.`);
		if (n(l.atividade) > 0 && !(await existe(`SELECT ID_ATIVIDADE FROM ${b.PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :a AND LIG_ID_PROJETO = :p`, { a: n(l.atividade), p: n(l.projeto) }))) {
			erros.push(`A atividade ${l.atividade} não pertence ao projeto ${l.projeto}.`);
		}
	}
	return [...new Set(erros)];
}

// ---------- efetivar ----------

function historicoDe({ juros: j, multa, desconto }, codigos) {
	const acrescimos = r2(n(j) + n(multa));
	const partes = ['Duplicata gerada a partir de agrupamento/desmembramento'];
	if (acrescimos > 0) partes.push(`Total de juros: R$ ${b.moeda(acrescimos)}`);
	if (n(desconto) > 0) partes.push(`Total de desconto: R$ ${b.moeda(desconto)}`);
	return `${partes.join(' - ')} (origem: ${codigos.join(', ')})`;
}
const blob = (t) => Buffer.from(String(t ?? ''), 'latin1');

async function inserirTitulo(t, tipo, { dados, parcela, grupo, historico, acrescimo, tipoEquifax, box }) {
	const hoje = b.agora().data;
	const comum = {
		filial: n(dados.filial), pessoa: n(dados.pessoa), tipo: n(dados.tipo_recebimento), competencia: String(parcela.competencia).trim(), serie: n(dados.serie),
		centro: n(dados.centro), documento: String(parcela.documento).trim(), valor: r2(parcela.valor), vencimento: b.dataValida(parcela.vencimento),
		historico: blob(historico), plano: n(dados.plano), hoje, parcela: n(parcela.parcela) || 1, grupo,
	};
	if (tipo === 'R') {
		// baixas-somente-leitura: título novo em aberto (VALOR_PAGO 0, sem data de pagamento nem caixa), como o desktop
		return b.inserir(`INSERT INTO ${b.FIN()}.ct_receb (FILIAL, CLIENTE, TIPO_RECEBIMENTO, IMPRESSO, EM_REMESSA, VENDEDOR, NUM_BLOQUETO, CONTA_DESCONTO,
				DATA_DESCONTO, INADIMPLENCIA, CARTORIO, CAUCAO, OBS_PERDIDO, ACRESCIMO, TIPO_EQUIFAX, BOX, COMPETENCIA, SERIE, DEPART, DOCUMENTO, VALOR, VENCIMENTO,
				HISTORICO, CENTRO_CUSTO, VALOR_PAGO, DATA_PGTO, PARCIAL, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, AGRUP_ORIGEM, AGRUP_DESTINO, PROVISAO, COD_CAIXA)
			VALUES (:filial, :pessoa, :tipo, 'N', 'N', :vendedor, '', 0, '0000-00-00', '0000-00-00', '0000-00-00', '0000-00-00', '', :acrescimo, :equifax, :box,
				:competencia, :serie, :centro, :documento, :valor, :vencimento, :historico, :plano, 0, '0000-00-00', 'N', :hoje, 0, 0, 0, :parcela, :grupo, 0, 'N', 0)`,
		{ ...comum, vendedor: n(dados.vendedor) || null, acrescimo: r2(acrescimo), equifax: ['0', '1', '2'].includes(String(tipoEquifax)) ? String(tipoEquifax) : '0', box: n(box) }, t);
	}
	// baixas-somente-leitura: título novo em aberto (VALOR_PAGO 0, sem data de pagamento), como o desktop
	return b.inserir(`INSERT INTO ${b.FIN()}.ct_pagar (FILIAL, FORNECEDOR, TIPO_PAGAMENTO, PERC_MULTA, PERC_JUROS, ACEITE, COMPETENCIA, SERIE, DEPART, DOCUMENTO,
			VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, VALOR_PAGO, DATA_PGTO, PARCIAL, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, AGRUP_ORIGEM, AGRUP_DESTINO, IMPRESSO)
		VALUES (:filial, :pessoa, :tipo, 0, 0, ' ', :competencia, :serie, :centro, :documento, :valor, :vencimento, :historico, :plano, 0, '0000-00-00', 'N', :hoje,
			0, 0, 0, :parcela, :grupo, 0, 'N')`, comum, t);
}

async function inserirRateio(t, l, { titulo, grupo, usuario }) {
	return b.inserir(`INSERT INTO ${b.FIN()}.ct_rateio (PAGAR_ID, PLANO_ID, CENTROCUSTO_ID, PROJETO_ID, ATIVIDADE_ID, VALOR, PERCENTUAL, RECEBER_ID, PARCELA_PAGAR,
			USUARIO_ID, ORDEM_COMPRA_ID, BASE_CALCULO, FATURA_ID, AGRUP_DESTINO, AGRUP_ORIGEM)
		VALUES (:titulo, :plano, :centro, :projeto, :atividade, :valor, :percentual, 0, :parcela, :usuario, 0, :base, 0, 0, :grupo)`, {
		titulo, plano: n(l.plano), centro: n(l.centro), projeto: n(l.projeto), atividade: n(l.atividade), valor: r2(l.valor),
		percentual: Math.round(n(l.percentual) * 1000) / 1000, parcela: n(l.parcela), usuario: n(usuario), base: r2(l.base), grupo,
	}, t);
}

/** Linhas de rateio dos originais passam a apontar o grupo (original sem rateio ganha a linha de 100%, como o desktop). */
async function marcarRateioOriginais(t, codigos, { grupo, usuario }) {
	await b.executar(`UPDATE ${b.FIN()}.ct_rateio SET AGRUP_DESTINO = :grupo WHERE PAGAR_ID IN (:lista)`, { grupo, lista: codigos }, t);
	await b.executar(`INSERT INTO ${b.FIN()}.ct_rateio (PAGAR_ID, PLANO_ID, CENTROCUSTO_ID, PROJETO_ID, ATIVIDADE_ID, VALOR, PERCENTUAL, RECEBER_ID, PARCELA_PAGAR,
			USUARIO_ID, ORDEM_COMPRA_ID, BASE_CALCULO, FATURA_ID, AGRUP_DESTINO, AGRUP_ORIGEM)
		SELECT p.CODIGO, p.CENTRO_CUSTO, p.DEPART, IFNULL(p.ID_PROJETO, 0), IFNULL(p.ID_ATIVIDADE, 0), p.VALOR, 100, 0, IF(p.PARCELA = 0, 1, p.PARCELA), :usuario, 0, p.VALOR, 0, :grupo, 0
		  FROM ${b.FIN()}.ct_pagar p WHERE p.CODIGO IN (:lista) AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.ct_rateio r WHERE r.PAGAR_ID = p.CODIGO)`,
	{ grupo, lista: codigos, usuario: n(usuario) }, t);
}

/**
 * Efetiva o agrupamento/desmembramento. pedido = { codigos, juros, multa, desconto, parcelas: [{ parcela, documento, valor,
 * vencimento, competencia }], dados: { filial, serie, pessoa, tipo_recebimento, plano, centro, vendedor }, rateio: null |
 * [{ plano, centro, projeto, atividade, percentual }] }. `escopo`: visibilidade do usuário (SQL " AND ..." sobre C).
 * Devolve { grupo, gerados, originais }.
 */
async function efetivar(tipo, pedido, { usuario = 0, escopo = '' } = {}) {
	const T = tipoDe(tipo);
	const p = await parametros();
	if (T.codigo === 'R' && p.atualizarIndice) {
		throw new ErroAgrupamento(409, 'Com o parâmetro "Atualizar títulos por índice financeiro" ligado, o agrupamento de recebimentos (valor atualizado e honorários) é feito no MaestriaTech desktop.');
	}
	const pedidos = inteiros(pedido.codigos);
	const previos = pedidos.length ? (await titulos(T.codigo, { codigos: pedidos }, { escopo })).data.filter((x) => x.selecionavel) : [];
	const erros = problemasDoPedido(T.codigo, pedido, previos);
	if (!erros.length) erros.push(...(await problemasDosCadastros(T.codigo, pedido)));
	if (erros.length) throw new ErroAgrupamento(422, erros[0], erros);

	return comTrava(T.codigo, () => b.emTransacao(null, async (t) => {
		// Relê os originais travados: ainda livres para agrupar?
		const livre = condicaoLivre(T.codigo, p);
		const originais = await b.consultar(`SELECT ${colunasTitulo(T.codigo)} FROM ${tab(T.codigo)} C WHERE C.CODIGO IN (:lista) AND ${livre}${escopo || ''} FOR UPDATE`, { lista: pedidos }, t);
		const validos = originais.filter((o) => !texto(o.boleto));
		if (validos.length !== pedidos.length) {
			const ok = new Set(validos.map((o) => n(o.codigo)));
			const fora = pedidos.filter((c) => !ok.has(c));
			throw new ErroAgrupamento(409, `Título(s) ${fora.join(', ')} mudou(aram) enquanto você montava o agrupamento (baixado, agrupado ou descontado). Atualize a lista.`, fora);
		}
		const tot = totalAgrupado(validos.map((o) => ({ valor: r2(o.valor) })), pedido);
		const soma = r2(pedido.parcelas.reduce((s, x) => s + r2(x.valor), 0));
		if (Math.abs(soma - tot.total) > 0.009) throw new ErroAgrupamento(409, 'O valor dos títulos mudou enquanto você montava o agrupamento. Atualize a lista e confira as parcelas.');

		const grupo = await proximoGrupo(t, T.codigo);
		const codigos = validos.map((o) => n(o.codigo));
		const historico = historicoDe(pedido, codigos);
		const d = pedido.dados;
		let acrescimo = 0;
		let tipoEquifax = '0';
		let box = 0;
		if (T.codigo === 'R') {
			const [tr] = await b.consultar(`SELECT IFNULL(ACRESCIMO, 0) AS acrescimo FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, { c: n(d.tipo_recebimento) }, t);
			acrescimo = n(tr && tr.acrescimo);
			const [emp] = await b.consultar(`SELECT TIPO_EQUIFAX AS e FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: n(d.filial) }, t).catch(() => [null]);
			tipoEquifax = emp ? String(emp.e ?? '0') : '0';
			// O desktop grava o BOX do último título listado
			box = n(validos[validos.length - 1].box);
		}
		const gerados = [];
		for (const parcela of pedido.parcelas) {
			const codigo = await inserirTitulo(t, T.codigo, { dados: d, parcela, grupo, historico, acrescimo, tipoEquifax, box });
			gerados.push({ codigo, parcela: n(parcela.parcela) || 1, documento: String(parcela.documento).trim(), valor: r2(parcela.valor), vencimento: b.dataValida(parcela.vencimento), competencia: parcela.competencia });
		}
		await b.executar(`UPDATE ${tab(T.codigo)} SET AGRUP_DESTINO = :grupo, DESCONTO = 0 WHERE CODIGO IN (:lista)`, { grupo, lista: codigos }, t);
		let rateio = [];
		if (T.codigo === 'P' && Array.isArray(pedido.rateio) && pedido.rateio.length) {
			rateio = distribuirRateio(pedido.rateio, gerados);
			for (const l of rateio) await inserirRateio(t, l, { titulo: gerados.find((g) => g.parcela === l.parcela).codigo, grupo, usuario });
			await marcarRateioOriginais(t, codigos, { grupo, usuario });
		}
		return {
			grupo, historico, total: tot,
			gerados, rateio,
			originais: validos.map((o) => ({ codigo: n(o.codigo), documento: texto(o.documento), valor: r2(o.valor), desconto: r2(o.desconto), vencimento: o.vencimento, pessoa: n(o.pessoa) })),
		};
	}));
}

// ---------- cancelar ----------

/**
 * Cancela o agrupamento/desmembramento que gerou o título `codigo`: confere os títulos gerados do grupo (nenhum baixado,
 * descontado, agrupado de novo ou com boleto), devolve os originais (AGRUP_DESTINO = 0) e exclui os gerados e o rateio deles.
 * `visivel(titulo)` confere se o usuário enxerga o título clicado. Devolve { grupo, excluidos, originais }.
 */
async function cancelar(tipo, codigo, { visivel = async () => true } = {}) {
	const T = tipoDe(tipo);
	const base = await titulo(T.codigo, codigo);
	if (!base || !(await visivel(base))) throw new ErroAgrupamento(404, `Título ${T.titulo} não encontrado.`);
	const grupo = n(base.agrup_origem);
	if (!(grupo > 0)) throw new ErroAgrupamento(422, 'Este título não é resultado de um agrupamento/desmembramento.');
	return comTrava(T.codigo, () => b.emTransacao(null, (t) => cancelarNaTransacao(t, T.codigo, grupo)));
}

/**
 * Parte do cancelamento que roda dentro da transação (e da trava comTrava) de quem chama: confere os títulos gerados do
 * grupo, devolve os originais e exclui os gerados com o rateio. Usada também pela reabertura da fatura do cartão
 * corporativo (services/financeiro/cartao_corporativo/faturas.js).
 */
async function cancelarNaTransacao(t, tipo, grupo) {
	const T = tipoDe(tipo);
	{
		const gerados = await b.consultar(`SELECT ${colunasTitulo(T.codigo)}, ${T.codigo === 'R' ? 'IFNULL(C.CONTA_DESCONTO, 0)' : '0'} AS conta_desconto,
			${T.codigo === 'R' ? "IFNULL(C.EM_REMESSA, 'N')" : "'N'"} AS em_remessa
			FROM ${tab(T.codigo)} C WHERE C.AGRUP_ORIGEM = :grupo ORDER BY C.CODIGO FOR UPDATE`, { grupo }, t);
		const impedem = [];
		for (const g of gerados) {
			const motivos = [];
			if (n(g.valor_pago) > 0 || b.dataValida(g.data_pagamento)) motivos.push('baixado');
			if (n(g.conta_desconto) > 0) motivos.push('descontado');
			if (n(g.agrup_destino) > 0) motivos.push('agrupado/desmembrado de novo');
			if (texto(g.boleto) || String(g.em_remessa).toUpperCase() === 'S') motivos.push('com boleto emitido ou em remessa');
			if (motivos.length) impedem.push({ codigo: n(g.codigo), documento: texto(g.documento), motivo: motivos.join(', ') });
		}
		if (impedem.length) {
			throw new ErroAgrupamento(409, 'Não é possível cancelar este agrupamento/desmembramento: há título(s) gerado(s) baixado(s), descontado(s), agrupado(s) de novo ou com boleto. Estorne ou cancele esses títulos antes.', impedem);
		}
		const originais = await b.consultar(`SELECT ${colunasTitulo(T.codigo)} FROM ${tab(T.codigo)} C WHERE C.AGRUP_DESTINO = :grupo ORDER BY C.CODIGO FOR UPDATE`, { grupo }, t);
		const codigosGerados = gerados.map((g) => n(g.codigo));
		await b.executar(`UPDATE ${tab(T.codigo)} SET AGRUP_DESTINO = 0 WHERE AGRUP_DESTINO = :grupo`, { grupo }, t);
		if (codigosGerados.length) {
			await b.executar(`DELETE FROM ${b.FIN()}.ct_rateio WHERE ${T.codigo === 'R' ? 'RECEBER_ID' : 'PAGAR_ID'} IN (:lista)`, { lista: codigosGerados }, t);
			await b.executar(`DELETE FROM ${tab(T.codigo)} WHERE CODIGO IN (:lista) AND AGRUP_ORIGEM = :grupo`, { lista: codigosGerados, grupo }, t);
		}
		if (T.codigo === 'P' && originais.length) {
			const lista = originais.map((o) => n(o.codigo));
			// A linha de 100% que o agrupamento cria para original sem rateio (igual ao plano/centro/projeto/valor do título) sai;
			// as demais linhas dos originais voltam a ficar fora do grupo
			await b.executar(`DELETE r FROM ${b.FIN()}.ct_rateio r JOIN ${b.FIN()}.ct_pagar p ON p.CODIGO = r.PAGAR_ID
				WHERE r.AGRUP_DESTINO = :grupo AND r.PAGAR_ID IN (:lista) AND r.PERCENTUAL = 100 AND r.VALOR = p.VALOR AND r.PLANO_ID = p.CENTRO_CUSTO
				  AND r.CENTROCUSTO_ID = p.DEPART AND r.PROJETO_ID = IFNULL(p.ID_PROJETO, 0) AND r.ATIVIDADE_ID = IFNULL(p.ID_ATIVIDADE, 0)
				  AND (SELECT COUNT(*) FROM (SELECT PAGAR_ID FROM ${b.FIN()}.ct_rateio WHERE PAGAR_ID IN (:lista)) x WHERE x.PAGAR_ID = r.PAGAR_ID) = 1`, { grupo, lista }, t);
			await b.executar(`UPDATE ${b.FIN()}.ct_rateio SET AGRUP_DESTINO = 0 WHERE AGRUP_DESTINO = :grupo AND PAGAR_ID IN (:lista)`, { grupo, lista }, t);
		}
		const resumo = (x) => ({ codigo: n(x.codigo), documento: texto(x.documento), valor: r2(x.valor), vencimento: x.vencimento, pessoa: n(x.pessoa), filial: n(x.filial) });
		return { grupo, excluidos: gerados.map(resumo), originais: originais.map(resumo) };
	}
}

// ---------- agrupamento pelo link de pagamento ----------

// Colunas que os títulos novos copiam do primeiro título de origem (TContaReceberUtils.agruparDesmembrar do desktop);
// as que não existem no banco da empresa ficam de fora
const COPIADAS_DA_ORIGEM = ['FILIAL', 'CLIENTE', 'TIPO_RECEBIMENTO', 'VENDEDOR', 'ACRESCIMO', 'TIPO_EQUIFAX', 'BOX', 'SERIE', 'DEPART', 'CENTRO_CUSTO',
	'ID_PROJETO', 'ID_ATIVIDADE', 'INDICE_FINANCEIRO_ID', 'CALCULO_INDICE_FINANCEIRO', 'MOEDA_ID', 'RESPONSAVEL_FINANCEIRO_ID', 'RESPONSAVEL_ID',
	'INSTRUCOES_BOLETO', 'VALORDESCONTOPONTUALIDADE', 'CARENCIADESCONTOPONTUALIDADE', 'VALOR_HONORARIO_CONTRATADO', 'VALOR_HONORARIO_DEVEDOR'];
// Dados escolhidos para os títulos novos (0 = mantém o do título de origem)
const SOBRESCREVER = { tipo_recebimento: 'TIPO_RECEBIMENTO', plano: 'CENTRO_CUSTO', centro: 'DEPART', projeto: 'ID_PROJETO', atividade: 'ID_ATIVIDADE' };

/**
 * Agrupa/desmembra títulos a receber pelo link de pagamento pago (TContaReceberUtils.agruparDesmembrar do desktop): os
 * títulos novos copiam os dados do primeiro título de origem, com o histórico `prefixo` + o histórico dele, a competência,
 * o documento, o valor, o vencimento e a parcela de cada um, e os dados de `sobrescrever` quando informados; os originais
 * ficam com AGRUP_DESTINO = grupo e DESCONTO = 0. Origens do mesmo cliente e empresa, em aberto e fora de outro grupo.
 * Use dentro de comTrava('R', ...) e da transação de quem chama. Devolve { grupo, gerados: [códigos na ordem de `novos`] }.
 */
async function agruparCopiandoOrigem(t, { origens, novos, prefixo = '', sobrescrever = {} }) {
	const lista = inteiros(origens);
	if (!lista.length) throw new ErroAgrupamento(409, 'Nenhum título de origem informado para o agrupamento.');
	if (!Array.isArray(novos) || !novos.length) throw new ErroAgrupamento(409, 'Nenhum título novo informado para o agrupamento.');
	const [r] = await b.consultar(`SELECT COUNT(*) AS qtde, COUNT(DISTINCT CLIENTE) AS clientes, COUNT(DISTINCT FILIAL) AS filiais,
			IFNULL(SUM(IFNULL(VALOR_PAGO, 0) > 0), 0) AS pagos, IFNULL(SUM(IFNULL(AGRUP_DESTINO, 0) > 0), 0) AS agrupados
		FROM ${tab('R')} WHERE CODIGO IN (:lista) FOR UPDATE`, { lista }, t);
	if (n(r.qtde) !== lista.length) throw new ErroAgrupamento(409, 'Um ou mais títulos de origem não foram encontrados.');
	if (n(r.clientes) !== 1 || n(r.filiais) !== 1) throw new ErroAgrupamento(409, 'Os títulos de origem devem ser do mesmo cliente e da mesma empresa.');
	if (n(r.pagos) > 0) throw new ErroAgrupamento(409, 'Um ou mais títulos de origem já estão baixados.');
	if (n(r.agrupados) > 0) throw new ErroAgrupamento(409, 'Um ou mais títulos de origem já foram usados em outro agrupamento.');

	const existentes = new Set((await b.consultar(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'ct_receb'`,
		{ banco: String(b.FIN()).replace(/`/g, '') }, t)).map((l) => l.c));
	const copiadas = COPIADAS_DA_ORIGEM.filter((c) => existentes.has(c));
	const grupo = await proximoGrupo(t, 'R');
	const hoje = b.agora().data;
	const gerados = [];
	for (const novo of novos) {
		// baixas-somente-leitura: título novo em aberto (sem valor pago), cópia do primeiro título de origem, como o desktop
		const codigo = await b.inserir(`INSERT INTO ${tab('R')} (${copiadas.join(', ')}, HISTORICO, COMPETENCIA, DOCUMENTO, VALOR, VENCIMENTO, PARCELA,
				DATA_LANCAMENTO, AGRUP_ORIGEM)
			SELECT ${copiadas.join(', ')}, CONCAT(CONVERT(:prefixo USING latin1), IFNULL(HISTORICO, '')), :competencia, :documento, :valor, :vencimento,
				:parcela, :hoje, :grupo
			  FROM ${tab('R')} WHERE CODIGO = :origem`, {
			prefixo: blob(prefixo), competencia: String(novo.competencia || '').trim(), documento: String(novo.documento || '').trim().slice(0, 50),
			valor: r2(novo.valor), vencimento: b.dataValida(novo.vencimento), parcela: n(novo.parcela) || 1, hoje, grupo, origem: lista[0],
		}, t);
		gerados.push(codigo);
	}
	const sets = Object.entries(SOBRESCREVER).filter(([campo]) => n(sobrescrever[campo]) > 0);
	if (sets.length) {
		await b.executar(`UPDATE ${tab('R')} SET ${sets.map(([campo, coluna]) => `${coluna} = :${campo}`).join(', ')} WHERE CODIGO IN (:gerados)`,
			{ ...Object.fromEntries(sets.map(([campo]) => [campo, n(sobrescrever[campo])])), gerados }, t);
	}
	await b.executar(`UPDATE ${tab('R')} SET AGRUP_DESTINO = :grupo, DESCONTO = 0 WHERE CODIGO IN (:lista)`, { grupo, lista }, t);
	return { grupo, gerados };
}

// ---------- fatura do cartão corporativo (contas a pagar) ----------

/**
 * Agrupa os títulos a pagar de uma fatura de cartão corporativo num título só (o da fatura), como o agrupamento de contas
 * a pagar do desktop: o título novo nasce em aberto com AGRUP_ORIGEM = grupo (entra na alçada pelo gatilho de ct_pagar),
 * os originais ficam com AGRUP_DESTINO = grupo e DESCONTO = 0 e o rateio por plano/centro/projeto vai para o título novo
 * (os originais sem rateio ganham a linha de 100%, como o desktop). `desconto` = estornos/créditos da fatura (o total é a
 * soma dos originais menos ele). Use dentro de comTrava('P', ...) e da transação de quem chama.
 * dados: { filial, fornecedor, tipoPagamento, plano, centro, documento, vencimento, competencia (MM/AAAA), historico }
 * rateio: [{ plano, centro, projeto, atividade, valor }] (soma = total). Devolve { grupo, codigo, total }.
 */
async function agruparPagarCartao(t, { origens, dados, desconto = 0, rateio = [], usuario = 0 }) {
	const lista = inteiros(origens);
	if (!lista.length) throw new ErroAgrupamento(409, 'A fatura não tem títulos para agrupar.');
	const [r] = await b.consultar(`SELECT COUNT(*) AS qtde, COUNT(DISTINCT FILIAL) AS filiais, IFNULL(SUM(VALOR), 0) AS soma,
			IFNULL(SUM(IFNULL(VALOR_PAGO, 0) > 0), 0) AS pagos, IFNULL(SUM(IFNULL(AGRUP_DESTINO, 0) > 0), 0) AS agrupados
		FROM ${tab('P')} WHERE CODIGO IN (:lista) FOR UPDATE`, { lista }, t);
	if (n(r.qtde) !== lista.length) throw new ErroAgrupamento(409, 'Um ou mais títulos da fatura não foram encontrados (excluídos no contas a pagar?).');
	if (n(r.filiais) !== 1) throw new ErroAgrupamento(409, 'Os títulos da fatura devem ser da mesma empresa.');
	if (n(r.pagos) > 0) throw new ErroAgrupamento(409, 'Um ou mais títulos da fatura já foram baixados.');
	if (n(r.agrupados) > 0) throw new ErroAgrupamento(409, 'Um ou mais títulos da fatura já foram usados em outro agrupamento.');
	const total = r2(n(r.soma) - n(desconto));
	if (!(total > 0)) throw new ErroAgrupamento(409, 'O total da fatura precisa ser maior que zero para gerar o título.');
	const grupo = await proximoGrupo(t, 'P');
	const hoje = b.agora().data;
	const codigos = lista;
	const historico = `${dados.historico || 'Fatura do cartao corporativo'} (origem: ${codigos.join(', ')})`;
	// baixas-somente-leitura: título novo em aberto (VALOR_PAGO 0, sem data de pagamento), como o agrupamento do desktop
	const codigo = await b.inserir(`INSERT INTO ${tab('P')} (FILIAL, FORNECEDOR, TIPO_PAGAMENTO, PERC_MULTA, PERC_JUROS, ACEITE, COMPETENCIA, SERIE, DEPART, DOCUMENTO,
			VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, PARCIAL, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, AGRUP_ORIGEM, AGRUP_DESTINO, IMPRESSO, PROVISAO)
		VALUES (:filial, :fornecedor, :tipo, 0, 0, ' ', :competencia, 0, :centro, :documento, :valor, :vencimento, :historico, :plano, 'N', :hoje,
			0, 0, 0, 1, :grupo, 0, 'N', 'N')`, {
		filial: n(dados.filial), fornecedor: n(dados.fornecedor), tipo: n(dados.tipoPagamento), competencia: String(dados.competencia || '').trim(),
		centro: n(dados.centro), documento: String(dados.documento || '').trim().slice(0, 30), valor: total, vencimento: b.dataValida(dados.vencimento),
		historico: blob(b.ascii(historico)), plano: n(dados.plano), hoje, grupo,
	}, t);
	await b.executar(`UPDATE ${tab('P')} SET AGRUP_DESTINO = :grupo, DESCONTO = 0 WHERE CODIGO IN (:lista)`, { grupo, lista: codigos }, t);
	const linhas = (Array.isArray(rateio) ? rateio : []).filter((l) => r2(l.valor) > 0);
	if (linhas.length) {
		await marcarRateioOriginais(t, codigos, { grupo, usuario });
		let acumulado = 0;
		for (let i = 0; i < linhas.length; i++) {
			const l = linhas[i];
			const percentual = i < linhas.length - 1 ? Math.round((r2(l.valor) / total) * 100000) / 1000 : Math.round((100 - acumulado) * 1000) / 1000;
			acumulado = Math.round((acumulado + percentual) * 1000) / 1000;
			await inserirRateio(t, { ...l, percentual, parcela: 1, base: total }, { titulo: codigo, grupo, usuario });
		}
	}
	return { grupo, codigo, total };
}

module.exports = {
	ErroAgrupamento, TIPOS, tipoDe,
	// cálculos
	dividir, gerarParcelas, prazoMedio, totalAgrupado, distribuirRateio, historicoDe, somarMeses, somarDias,
	// banco
	parametros, titulos, titulo, nomePlano, rateioOriginais, problemasDoPedido, problemasDosCadastros, efetivar, cancelar, condicaoLivre,
	// link de pagamento
	comTrava, agruparCopiandoOrigem,
	// cartão corporativo (fatura)
	agruparPagarCartao, cancelarNaTransacao, proximoGrupo,
};
