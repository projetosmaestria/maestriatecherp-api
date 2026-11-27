const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Situação calculada das solicitações de compra (produto: principal.solic_compra do SAX desktop; serviço: principal.solic_servico,
 * só da web). Decisões de 13/11/2026 (docs/solicitacao_compra/01_situacao_em_compra.md): a coluna SITUACAO do desktop
 * (W/A/R) não muda de significado; a API calcula a situação a partir dos vínculos com o orçamento/pedido e as notas de entrada:
 *
 *   W Aguardando · C Em compra · A Atendida · R Rejeitada
 *
 * Orçamento/pedido da solicitação (cad_comp; orçamento e pedido são o mesmo registro), na ordem:
 *   1. vínculo direto, só da web (principal.solic_compra_vinculo, decisão 8: "Vincular a orçamento/pedido" e Necessidade de compra);
 *   2. produto: pela cotação — item da cotação da solicitação (LIG_ID_COTACAO ou pro_cota.LIG_ID_SOLICITACAO), fornecedor marcado
 *      no mapa (valor_cota.MARCADO = 'S') e o orçamento gerado para ele (for_cota.ORCAMENTO);
 *      serviço: solic_servico.LIG_ID_ORCAMENTO (gravado quando a cotação da web gera o orçamento).
 *
 * Regra (SQL.situacao), na ordem:
 *   1. gravada R → Rejeitada;
 *   2. com orçamento/pedido e nota de entrada não cancelada ligada a ele (pedidos_nf, COMP_VEND 'C') e o item todo faturado
 *      (QTDE_FATURADA >= QUANTIDADE do item no pedido), ou o pedido finalizado (FI), baixado (BM) ou apagado pelo faturamento
 *      (pedidos_nf sem cad_comp) → Atendida, com a data da última nota (entrada; sem ela, a emissão);
 *   3. com orçamento/pedido existente e não cancelado (CA), reprovado (RE) nem baixado (BM) → Em compra (faturamento parcial
 *      continua em compra, com "recebido X de Y");
 *   4. com orçamento/pedido cancelado, reprovado, baixado sem nota ou excluído → Aguardando, com o aviso do motivo;
 *   5. sem orçamento/pedido: a gravada (A = atendida à mão, sem data de nota; W = aguardando).
 *
 * As expressões são montadas sobre a subconsulta unificada da listagem (controllers/compra/solicitacao_compra_filtros.js,
 * SQL.calculada): a mesma conta vale para a listagem (filtros, contagem, ordenação e exportação), a leitura, a prévia, a
 * aplicação ("minhas"), o aviso periódico de atendidas e a devolução ao cancelar/reprovar o orçamento.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;

const SITUACOES = { W: 'Aguardando', C: 'Em compra', A: 'Atendida', R: 'Rejeitada' };
// Atalho do filtro da tela: "Pendentes" = aguardando + em compra (padrão ao abrir, decisão 9)
const PENDENTES = ['W', 'C'];

const SITUACOES_COMPRA = {
	EA: 'Em aberto', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Finalizado',
	BM: 'Baixado', RE: 'Reprovado', CA: 'Cancelado',
};

/** "W,C" / ['W','C'] / 'pendentes' / 'todas' → lista de situações calculadas válidas (vazia = todas). */
function situacoesPedidas(valor, padrao = PENDENTES) {
	const t = String(valor === undefined || valor === null || valor === '' ? padrao.join(',') : valor).trim();
	if (t.toLowerCase() === 'todas') return [];
	if (t.toLowerCase() === 'pendentes') return [...PENDENTES];
	const lista = [...new Set(t.toUpperCase().split(',').map((x) => x.trim()).filter((x) => SITUACOES[x]))];
	return lista.length ? lista : [...padrao];
}

/**
 * Pré-filtro pela situação gravada (dentro da subconsulta, para juntar menos linhas): Rejeitada só sai de R; as demais saem
 * de W ou A (a nota pode atender uma W e o cancelamento devolve uma A). Devolve a lista de situações gravadas ou null (todas).
 */
function gravadasPara(calculadas) {
	if (!calculadas || !calculadas.length) return null;
	const comR = calculadas.includes('R');
	const outras = calculadas.some((s) => s !== 'R');
	if (comR && outras) return null;
	return comR ? ['R'] : ['W', 'A'];
}

const SQL = {
	/** Orçamento/pedido da solicitação de produto (apelido de solic_compra), 0 sem nenhum. */
	orcamentoProduto: (a = 's') => `COALESCE(
		(SELECT vk.ORCAMENTO FROM ${PRI()}.solic_compra_vinculo vk WHERE vk.TIPO = 'P' AND vk.SOLICITACAO = ${a}.CODIGO LIMIT 1),
		(SELECT MAX(fc.ORCAMENTO) FROM ${PRI()}.pro_cota pc
		   JOIN ${PRI()}.valor_cota vc ON vc.COTACAO = pc.COTACAO AND vc.PROD_SERV = 'P' AND vc.COD_PROD_SERV = pc.PRODUTO AND vc.MARCADO = 'S'
		   JOIN ${PRI()}.for_cota fc ON fc.COTACAO = vc.COTACAO AND fc.FORNECEDOR = vc.FORNECEDOR AND fc.ORCAMENTO > 0
		  WHERE pc.PRODUTO = ${a}.PRODUTO AND (pc.COTACAO = ${a}.LIG_ID_COTACAO OR pc.LIG_ID_SOLICITACAO = ${a}.CODIGO)),
		0)`,

	/** Orçamento/pedido da solicitação de serviço (apelido de solic_servico), 0 sem nenhum. */
	orcamentoServico: (a = 'ss') => `COALESCE(
		(SELECT vk.ORCAMENTO FROM ${PRI()}.solic_compra_vinculo vk WHERE vk.TIPO = 'S' AND vk.SOLICITACAO = ${a}.CODIGO LIMIT 1),
		NULLIF(${a}.LIG_ID_ORCAMENTO, 0), 0)`,

	/** Origem do orçamento: V vínculo direto, C cotação, '' nenhum (apelido de solic_compra ou solic_servico). */
	origemVinculo: (tipo, a) => `IF(EXISTS (SELECT 1 FROM ${PRI()}.solic_compra_vinculo vo WHERE vo.TIPO = '${tipo}' AND vo.SOLICITACAO = ${a}.CODIGO), 'V', '')`,

	/** Notas de entrada não canceladas do pedido (apelido nf de cad_nf); `orc` = expressão do código do pedido. */
	notasDoPedido: (orc) => `FROM ${PRI()}.pedidos_nf pn JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = pn.NF AND COALESCE(nf.CANCELADA, 'N') <> 'S'
		WHERE pn.PEDIDO = ${orc} AND pn.COMP_VEND = 'C'`,
	dataNota: () => "IF(nf.DATA_SAIDA_ENTRADA > '1900-01-01', nf.DATA_SAIDA_ENTRADA, nf.DATA_EMISSAO)",

	/**
	 * Fatos de compra sobre a subconsulta unificada (apelido u1, colunas tipo, item, orc): o pedido (k = cad_comp) e as notas.
	 * Só as linhas com orçamento consultam as notas e os itens (IF curto-circuita).
	 */
	fatos: () => {
		const notas = SQL.notasDoPedido('u1.orc');
		return `
		k.SITUACAO AS compra_sit, IF(k.CODIGO IS NULL, 0, 1) AS compra_existe, k.FILIAL AS compra_filial, k.FORNECEDOR AS compra_fornecedor,
		IF(k.DATA_PEDIDO > '1900-01-01', k.DATA_PEDIDO, NULL) AS compra_data_pedido, IF(k.DATA_CADASTRO > '1900-01-01', k.DATA_CADASTRO, NULL) AS compra_data,
		IF(k.DATA_RECEB > '1900-01-01', k.DATA_RECEB, NULL) AS previsao, TIME_FORMAT(k.HORA_RECEB, '%H:%i') AS previsao_hora,
		IF(k.CODIGO IS NULL, NULL, (SELECT CONVERT(IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) USING utf8mb4)
			FROM ${P()}_publico.cad_forn f WHERE f.CODIGO = k.FORNECEDOR)) AS compra_fornecedor_nome,
		IF(k.CODIGO IS NULL OR IFNULL(k.COMPRADOR, 0) = 0, NULL, k.COMPRADOR) AS compra_comprador,
		IF(k.CODIGO IS NULL OR IFNULL(k.COMPRADOR, 0) = 0, NULL, (SELECT CONVERT(COALESCE(NULLIF(TRIM(v.NOME), ''), NULLIF(TRIM(v.APELIDO), '')) USING utf8mb4)
			FROM ${P()}_publico.cad_vend v WHERE v.CODIGO = k.COMPRADOR)) AS compra_comprador_nome,
		IF(u1.orc > 0, (SELECT COUNT(*) ${notas}), 0) AS notas,
		IF(u1.orc > 0, (SELECT MAX(${SQL.dataNota()}) ${notas}), NULL) AS data_nota,
		IF(u1.orc > 0, (SELECT CONCAT(nf.SERIE, '-', nf.NUMERO_NF) ${notas} ORDER BY ${SQL.dataNota()} DESC, nf.CODIGO DESC LIMIT 1), NULL) AS nota,
		IF(u1.orc > 0, IF(u1.tipo = 'P',
			(SELECT SUM(pi.QUANTIDADE) FROM ${PRI()}.pro_comp pi WHERE pi.ORDEM = u1.orc AND pi.PRODUTO = u1.item),
			(SELECT SUM(si.QUANTIDADE) FROM ${PRI()}.ser_comp si WHERE si.ORDEM = u1.orc AND si.SERVICO = u1.item)), NULL) AS qtd_pedida,
		IF(u1.orc > 0, IF(u1.tipo = 'P',
			(SELECT SUM(pi.QTDE_FATURADA) FROM ${PRI()}.pro_comp pi WHERE pi.ORDEM = u1.orc AND pi.PRODUTO = u1.item),
			(SELECT SUM(si.QTDE_FATURADA) FROM ${PRI()}.ser_comp si WHERE si.ORDEM = u1.orc AND si.SERVICO = u1.item)), NULL) AS qtd_faturada,
		IF(u1.orc > 0 AND u1.tipo = 'P', (SELECT CONVERT(TRIM(pi.UNIDADE) USING utf8mb4) FROM ${PRI()}.pro_comp pi WHERE pi.ORDEM = u1.orc AND pi.PRODUTO = u1.item ORDER BY pi.SEQUENCIA LIMIT 1), NULL) AS compra_unidade`;
	},

	/** Atendida pelo faturamento (apelido u2, com os fatos): nota válida e item todo faturado, pedido FI/BM ou apagado. */
	atendidaPorNota: (a = 'u2') => `(${a}.situacao <> 'R' AND ${a}.orc > 0 AND ${a}.notas > 0
		AND (${a}.compra_existe = 0 OR ${a}.compra_sit IN ('FI', 'BM') OR (${a}.qtd_pedida > 0 AND ${a}.qtd_faturada >= ${a}.qtd_pedida - 0.0000001)))`,

	/** Situação calculada (W/C/A/R) sobre os fatos (apelido u2). */
	situacao: (a = 'u2') => `CASE
		WHEN ${a}.situacao = 'R' THEN 'R'
		WHEN ${SQL.atendidaPorNota(a)} THEN 'A'
		WHEN ${a}.orc > 0 AND ${a}.compra_existe = 1 AND ${a}.compra_sit NOT IN ('CA', 'RE', 'BM') THEN 'C'
		WHEN ${a}.orc > 0 THEN 'W'
		WHEN ${a}.situacao = 'A' THEN 'A'
		ELSE 'W' END`,
};

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const dataIso = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || '')) && String(d) > '1900' ? String(d).slice(0, 10) : null);
const dataBr = (d) => (dataIso(d) ? dataIso(d).split('-').reverse().join('/') : '');
const qtdBr = (v) => n(v).toLocaleString('pt-BR', { maximumFractionDigits: 5 });

/** Pedido = situação de pedido ou cancelado depois de virar pedido (mesma regra de orcamento_compra_regras.ehPedido). */
function ehPedido(situacao, dataPedido) {
	if (!situacao) return !!dataIso(dataPedido);
	if (['EA', 'RE'].includes(situacao)) return false;
	if (situacao === 'CA') return !!dataIso(dataPedido);
	return true;
}

/**
 * Linha do banco (colunas da subconsulta calculada) → campos da API: situacao_calculada, compra, atendimento e textos.
 * `l` precisa de situacao (gravada), sc, orc, origem_vinculo e os fatos (compra_*, previsao, notas, data_nota, nota, qtd_*).
 */
function formatarCalculo(l) {
	const sc = SITUACOES[l.sc] ? l.sc : (l.situacao === 'R' ? 'R' : 'W');
	const orc = n(l.orc);
	const existe = !!n(l.compra_existe);
	const pedido = orc ? (existe ? ehPedido(l.compra_sit, l.compra_data_pedido) : n(l.notas) > 0) : false;
	const rotulo = pedido ? 'pedido' : 'orçamento';
	const qtdPedida = l.qtd_pedida === null || l.qtd_pedida === undefined ? null : n(l.qtd_pedida);
	const qtdFaturada = l.qtd_faturada === null || l.qtd_faturada === undefined ? null : n(l.qtd_faturada);
	const porNota = sc === 'A' && orc > 0 && n(l.notas) > 0;
	const compra = orc ? {
		numero: orc,
		tipo: pedido ? 'P' : 'O',
		tipo_nome: pedido ? 'Pedido' : 'Orçamento',
		origem: l.origem_vinculo === 'V' ? 'vinculo' : 'cotacao',
		existe,
		situacao: existe ? l.compra_sit : null,
		situacao_nome: existe ? (SITUACOES_COMPRA[l.compra_sit] || l.compra_sit) : (n(l.notas) ? 'Apagado pelo faturamento' : 'Excluído'),
		filial: existe ? n(l.compra_filial) : null,
		fornecedor: existe ? n(l.compra_fornecedor) || null : null,
		fornecedor_nome: existe ? (l.compra_fornecedor_nome || '') : '',
		// Comprador do orçamento/pedido (cad_comp.COMPRADOR, colaborador)
		comprador: existe ? n(l.compra_comprador) || null : null,
		comprador_nome: existe ? (l.compra_comprador_nome || '') : '',
		data: dataIso(l.compra_data),
		data_pedido: dataIso(l.compra_data_pedido),
		previsao_entrega: existe ? dataIso(l.previsao) : null,
		previsao_hora: existe && l.previsao_hora && l.previsao_hora !== '00:00' ? l.previsao_hora : null,
		previsao_vencida: !!(sc === 'C' && dataIso(l.previsao) && dataIso(l.previsao) < hojeIso()),
		quantidade_pedida: qtdPedida,
		quantidade_recebida: qtdFaturada,
		unidade: l.compra_unidade || null,
		notas: n(l.notas),
	} : null;
	const atendimento = sc === 'A' ? { por_nota: porNota, data: porNota ? dataIso(l.data_nota) : null, nota: porNota ? (l.nota || null) : null } : null;
	return {
		situacao_gravada: l.situacao,
		situacao_gravada_nome: SITUACOES[l.situacao] || l.situacao || '',
		situacao_calculada: sc,
		situacao_calculada_nome: SITUACOES[sc],
		situacao_nome: SITUACOES[sc],
		compra,
		atendimento,
		// Campos planos para as colunas da grid e a exportação
		compra_numero: orc || null,
		compra_tipo: compra ? compra.tipo_nome : null,
		compra_situacao: compra ? compra.situacao_nome : null,
		compra_fornecedor: compra ? compra.fornecedor_nome || null : null,
		compra_comprador: compra ? compra.comprador_nome || null : null,
		previsao_entrega: compra && sc === 'C' ? compra.previsao_entrega : null,
		nota_entrada: atendimento && atendimento.nota ? atendimento.nota : (compra && sc === 'C' && l.nota ? l.nota : null),
		data_atendimento: atendimento ? atendimento.data : null,
		qtde_recebida: compra && qtdFaturada !== null ? qtdFaturada : null,
		recebido_texto: compra && qtdPedida ? `recebido ${qtdBr(qtdFaturada)} de ${qtdBr(qtdPedida)}${compra.unidade ? ` ${compra.unidade}` : ''}` : null,
		linha_situacao: linhaSituacao(sc, compra, atendimento, rotulo),
		aviso_compra: avisoCompra(sc, compra, rotulo),
	};
}

let hojeFixo = null;
function hojeIso() {
	if (hojeFixo) return hojeFixo;
	const d = new Date();
	const p = (x) => String(x).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/** Só para os testes: fixa "hoje". */
const fixarHoje = (d) => { hojeFixo = d || null; };

/** Linha secundária da situação: "pedido 8919 · entrega 17/06/2025", "orçamento 12100 · aguardando aprovação", "nota 4-45085 · 30/06/2025". */
function linhaSituacao(sc, compra, atendimento, rotulo) {
	if (sc === 'A' && atendimento && atendimento.por_nota) {
		return `nota ${atendimento.nota || ''}${atendimento.data ? ` · ${dataBr(atendimento.data)}` : ''}${compra && compra.comprador_nome ? ` · comprador ${compra.comprador_nome}` : ''}`.trim();
	}
	if (sc === 'A') return 'marcada como atendida';
	if (sc === 'C' && compra) {
		const partes = [`${rotulo} ${compra.numero}`];
		if (compra.tipo === 'O') partes.push(compra.situacao === 'EA' ? 'aguardando aprovação' : String(compra.situacao_nome || '').toLowerCase());
		if (compra.previsao_entrega) partes.push(`entrega ${dataBr(compra.previsao_entrega)}`);
		if (compra.quantidade_recebida > 0 && compra.quantidade_pedida) partes.push(`recebido ${qtdBr(compra.quantidade_recebida)} de ${qtdBr(compra.quantidade_pedida)}`);
		if (compra.comprador_nome) partes.push(`comprador ${compra.comprador_nome}`);
		return partes.join(' · ');
	}
	if (sc === 'W') return avisoCompra(sc, compra, rotulo) || '';
	return '';
}

/** Aviso quando o orçamento/pedido saiu do caminho e a solicitação voltou a aguardar. */
function avisoCompra(sc, compra, rotulo) {
	if (sc !== 'W' || !compra) return null;
	if (!compra.existe) return `${rotulo} ${compra.numero} excluído`;
	if (compra.situacao === 'CA') return `${rotulo} ${compra.numero} cancelado`;
	if (compra.situacao === 'RE') return `orçamento ${compra.numero} reprovado`;
	if (compra.situacao === 'BM') return `pedido ${compra.numero} baixado sem entrada`;
	return null;
}

/**
 * Pode voltar para aguardando (343.06)? `s` = solicitação com situacao (gravada), situacao_calculada e compra.
 * Bloqueia: já aguardando sem vínculo desfeito; em compra (cancele o pedido ou desvincule); atendida pelo faturamento.
 * Devolve o motivo ou ''.
 */
function bloqueioVoltarAguardando(s) {
	if (!s) return 'Solicitação não encontrada.';
	const sc = s.situacao_calculada || s.situacao;
	const c = s.compra;
	if (sc === 'C' && c) {
		const rotulo = c.tipo === 'P' ? 'pedido' : 'orçamento';
		return c.origem === 'vinculo'
			? `está em compra no ${rotulo} ${c.numero}; use "Desvincular" para tirar a solicitação dele`
			: `está em compra no ${rotulo} ${c.numero}; para voltar, ${rotulo === 'pedido' ? 'cancele o pedido' : 'reprove ou cancele o orçamento'}`;
	}
	if (sc === 'A' && s.atendimento && s.atendimento.por_nota) return `foi atendida pela nota${s.atendimento.nota ? ` ${s.atendimento.nota}` : ' de entrada'} e não volta para aguardando`;
	if (s.situacao === 'W' && !(c && sc === 'W')) return 'já está aguardando';
	return '';
}

/**
 * Pode vincular a um orçamento/pedido (343.03)? Só aguardando (calculada), sem orçamento ativo, de produto ou serviço do
 * cadastro. `compra` = { codigo, filial, situacao, itens: quantidade do mesmo produto/serviço }. Devolve o motivo ou ''.
 */
function bloqueioVincular(s, compra) {
	if (!s) return 'Solicitação não encontrada.';
	if (s.situacao === 'R') return 'está rejeitada';
	const sc = s.situacao_calculada || s.situacao;
	if (sc === 'C' && s.compra) return `já está em compra no ${s.compra.tipo === 'P' ? 'pedido' : 'orçamento'} ${s.compra.numero}`;
	if (sc === 'A') return s.atendimento && s.atendimento.por_nota ? 'já foi atendida pelo faturamento' : 'está atendida; volte-a para aguardando antes de vincular';
	if (s.em_cotacao && !(s.compra)) return `está na cotação ${s.cotacao}; o orçamento sai pela cotação`;
	if (s.tipo === 'S' && !Number(s.servico)) return 'o serviço não está no cadastro: associe-o antes';
	if (!compra) return 'orçamento/pedido não encontrado (ou de empresa ou fornecedor não liberado para você)';
	if (Number(compra.filial) !== Number(s.filial)) return `o orçamento ${compra.codigo} é da empresa ${compra.filial} e a solicitação da empresa ${s.filial}`;
	if (!['EA', 'AI', 'AP', 'FP'].includes(compra.situacao)) return `o orçamento/pedido ${compra.codigo} está ${String(SITUACOES_COMPRA[compra.situacao] || compra.situacao).toLowerCase()}`;
	if (!Number(compra.itens)) return `o orçamento/pedido ${compra.codigo} não tem ${s.tipo === 'S' ? 'este serviço' : 'este produto'}`;
	return '';
}

/**
 * Avisos ao solicitante (sino), um por solicitante, sem avisar quem fez a ação:
 *   evento 'compra'     "entrou no orçamento/pedido X"  (opções: numero, pedido)
 *   evento 'voltou'     "voltou para aguardando: pedido X cancelado" (opções: numero, pedido, motivo: 'cancelado'|'reprovado'|'desvinculado'
 *                       ou o texto pronto em porque, ex.: "pedido 12 baixado sem entrada")
 *   evento 'atendida'   "atendida pela nota N em dd/mm" (cada item com nota e data)
 * `lista` = [{ tipo, codigo, solicitante, produto|servico, descricao, numero?, nota?, data_atendimento? }].
 * Devolve [{ usuario, dados }] para notificacao.criar.
 */
function avisos(lista, evento, { usuario = 0, numero = 0, pedido = false, motivo = '', porque: porqueDado = '' } = {}) {
	const porSolicitante = new Map();
	for (const s of lista || []) {
		const solicitante = n(s && s.solicitante);
		if (!solicitante || solicitante === n(usuario)) continue;
		if (!porSolicitante.has(solicitante)) porSolicitante.set(solicitante, []);
		porSolicitante.get(solicitante).push(s);
	}
	const rotulo = pedido ? 'pedido' : 'orçamento';
	const numeroDe = (s) => (s.tipo === 'S' ? `S-${s.codigo}` : String(s.codigo));
	const itemDe = (s) => `${s.tipo === 'S' ? (s.servico || '') : s.produto}${s.descricao ? ` - ${String(s.descricao).trim()}` : ''}`.replace(/^ - /, '');
	return [...porSolicitante.entries()].map(([solicitante, itens]) => {
		const um = itens.length === 1;
		const itensTexto = itens.slice(0, 5).map(itemDe).join('; ') + (itens.length > 5 ? ` e mais ${itens.length - 5}` : '');
		let titulo;
		let mensagem;
		if (evento === 'compra') {
			titulo = um ? `Solicitação de compra ${numeroDe(itens[0])} em compra` : `${itens.length} solicitações de compra em compra`;
			mensagem = `${um ? `Sua solicitação de compra ${numeroDe(itens[0])} entrou` : `${itens.length} solicitações de compra suas entraram`} no ${rotulo} de compra ${numero}: ${itensTexto}.`;
		} else if (evento === 'voltou') {
			const porque = porqueDado || (motivo === 'reprovado' ? `orçamento ${numero} reprovado` : motivo === 'desvinculado' ? `tirada do ${rotulo} ${numero}` : `${rotulo} ${numero} cancelado`);
			titulo = um ? `Solicitação de compra ${numeroDe(itens[0])} voltou para aguardando` : `${itens.length} solicitações de compra voltaram para aguardando`;
			mensagem = `${um ? `Sua solicitação de compra ${numeroDe(itens[0])} voltou` : `${itens.length} solicitações de compra suas voltaram`} para aguardando: ${porque}. ${itensTexto}.`;
		} else {
			titulo = um ? `Solicitação de compra ${numeroDe(itens[0])} atendida` : `${itens.length} solicitações de compra atendidas`;
			const notas = [...new Set(itens.map((s) => `nota ${s.nota || ''}${s.data_atendimento ? ` em ${dataBr(s.data_atendimento)}` : ''}`.trim()))];
			mensagem = `${um ? `Sua solicitação de compra ${numeroDe(itens[0])} foi atendida` : `${itens.length} solicitações de compra suas foram atendidas`} pela ${notas.slice(0, 3).join(', ')}: ${itensTexto}.`;
		}
		const primeiro = itens[0];
		return {
			usuario: solicitante,
			dados: {
				tipo: 'COMPRA', titulo, mensagem,
				link: um ? `purchase/purchase_requests/${primeiro.tipo === 'S' ? 'servico/' : ''}view/${primeiro.codigo}` : 'purchase/purchase_requests',
				registroTabela: um && primeiro.tipo === 'S' ? 'solic_servico' : 'solic_compra',
				registroId: um ? primeiro.codigo : '',
			},
		};
	});
}

module.exports = {
	SITUACOES, PENDENTES, SITUACOES_COMPRA, SQL,
	situacoesPedidas, gravadasPara, ehPedido, formatarCalculo, linhaSituacao, avisoCompra,
	bloqueioVoltarAguardando, bloqueioVincular, avisos, fixarHoje, dataBr,
};
