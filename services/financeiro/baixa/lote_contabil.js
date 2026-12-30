const b = require('./banco');
const modulosCliente = require('../../../utils/modulos_cliente');

/*
 * Lote contábil da baixa de pagamentos e de recebimentos (BAIXAR_PAGAR.pas, BAIXAR_RECEBER.pas, PAGAR.pas e
 * u_consultaReceber.pas "Gerar contabilidade" + u_cadastroLoteContabil.pas).
 *
 * Com o módulo Contábil contratado e a estrutura contábil integrando a baixa (contabil_estrutura: INTEGRAR_CONTAS_PAGAR e
 * CONTAB_BAIXA_PAGAR, ou INTEGRAR_CONTAS_RECEBER e CONTAB_BAIXA_RECEBER = 'S'), a tela pergunta depois da baixa "Deseja
 * fazer o lançamento na contabilidade neste momento?" e abre o lote já preenchido; "Mais ações > Gerar contabilidade"
 * faz o mesmo depois, a partir do título baixado:
 *   - módulo P ou R, chave = primeiro título, código da baixa, data e competência da baixa (a da empresa no mês);
 *   - histórico "INTEGRAÇÃO CONTABILIDADE - Módulo: Pagar|Receber Código: <título> Baixa: <cód.>, Filial: <empresa>";
 *   - conta contábil da conta movimento da baixa (ct_mvto.LIG_ID_CONTA_CONTABIL) sugerida no crédito (pagamentos) ou no
 *     débito (recebimentos); o outro lado a pessoa informa, e o total precisa fechar com o total da baixa.
 * Grava contabil_lote (STATUS 'A'), contabil_lote_mvto (DEB_CRE 'D', TIPO_LANCAMENTO P|R, CHAVE_MVTO, COD_BAIXA)
 * e, na baixa de vários títulos, contabil_baixa_multipla (um por título).
 *
 * Diferenças de propósito do desktop:
 *   - as contas são conferidas no plano contábil (ativa e analítica); o desktop confere o código no plano financeiro,
 *     que só coincide quando o plano contábil é idêntico ao financeiro;
 *   - a baixa de vários títulos também é contabilizada depois, num lote só (o desktop recusa pelo menu);
 *   - data e competência do lote são as da baixa (o menu do desktop usa a data de hoje e a competência do título);
 *   - o estorno da baixa recusa lote encerrado ou de competência encerrada e exclui o lote aberto;
 *   - título de locação com a integração imobiliária ligada fica no desktop (contas e históricos próprios).
 *
 * Histórico padrão (contabil_historico): cada lançamento pode levar um (`historico_id` → LIG_ID_HISTORICO), como no
 * desktop. Sem texto, o histórico do lançamento é a descrição do histórico padrão; com "Imprimir descrição" = 'S', a
 * descrição vem antes do texto digitado. O da conta movimento (ct_mvto.LIG_ID_HISTORICO_PAGAR nos pagamentos,
 * LIG_ID_HISTORICO nos recebimentos) é sugerido; o desktop lê só o do pagamento e não o aplica.
 *
 * Lote na criação do título (CADPAGAR.pas e CADRECEBER.pas, "Deseja fazer o lançamento na contabilidade deste
 * pagamento?"): com CONTAB_CRIACAO_PAGAR / CONTAB_CRIACAO_RECEBER = 'S', `ref.criacao` monta o lote do título, sem baixa:
 * total = valor do título, competência = a do título (MM/AAAA), data = hoje, LIG_ID_CODBAIXA e COD_BAIXA = 0. A conta
 * contábil do plano financeiro do título (plano_financeiro.ID_CODIGO_CONTABIL ou, sem vínculo, a conta de mesmo código,
 * como o desktop) é sugerida no débito (pagamentos: a despesa) ou no crédito (recebimentos: a receita); o desktop a põe
 * no crédito nos dois. O lote sem código de baixa não conta como lote da baixa quando ela tem código: o título pode ter
 * os dois, e o estorno da baixa não exclui o da criação (a exclusão do título, sim).
 *
 * Uso: doTipo('P') (pagar_contabil.js) e doTipo('R') (receber_contabil.js). `ref` = código da baixa ou { codBaixa, titulo }
 * (baixa sem lançamento de conta ou caixa não tem código: vale o título).
 */

const P = () => `${b.PRI()}`;

const TIPOS = {
	P: {
		modulo: 'P', nome: 'Pagar', tabela: 'ct_pagar', integrar: 'INTEGRAR_CONTAS_PAGAR', baixa: 'CONTAB_BAIXA_PAGAR', multipla: 'LIG_ID_PAGAR', lado: 'credito',
		criacao: 'CONTAB_CRIACAO_PAGAR', ladoCriacao: 'debito', historicoConta: 'LIG_ID_HISTORICO_PAGAR',
		semIntegracao: 'a estrutura contábil não integra o contas a pagar', semBaixa: 'a estrutura contábil não contabiliza a baixa de pagamentos', baixado: 'pago',
		semCriacao: 'a estrutura contábil não contabiliza a criação de pagamentos',
	},
	R: {
		modulo: 'R', nome: 'Receber', tabela: 'ct_receb', integrar: 'INTEGRAR_CONTAS_RECEBER', baixa: 'CONTAB_BAIXA_RECEBER', multipla: 'LIG_ID_RECEB', lado: 'debito',
		criacao: 'CONTAB_CRIACAO_RECEBER', ladoCriacao: 'credito', historicoConta: 'LIG_ID_HISTORICO',
		semIntegracao: 'a estrutura contábil não integra o contas a receber', semBaixa: 'a estrutura contábil não contabiliza a baixa de recebimentos', baixado: 'recebido',
		semCriacao: 'a estrutura contábil não contabiliza a criação de recebimentos',
	},
};
const refDe = (ref) => (ref && typeof ref === 'object'
	? { codBaixa: Number(ref.codBaixa) || 0, titulo: Number(ref.titulo) || 0, criacao: ref.criacao === true }
	: { codBaixa: Number(ref) || 0, titulo: 0, criacao: false });

/** Módulo Contábil contratado? (o menu "Gerar contabilidade" só aparece com ele). */
const contratado = () => modulosCliente.ativo('contabil').then((v) => !!v).catch(() => false);

/** Integração ativa para a baixa (ou, com `criacao`, para a criação do título)? { ativa, motivo }. */
async function integracao(x, t = null, criacao = false) {
	if (!(await contratado())) return { ativa: false, motivo: 'módulo Contábil não contratado' };
	const [e] = await b.consultar(`SELECT ${x.integrar} AS integra, ${x.baixa} AS baixa, ${x.criacao} AS criacao, INTEGRAR_IMOBILIARIA AS imobiliaria FROM ${P()}.contabil_estrutura LIMIT 1`, {}, t).catch(() => []);
	if (!e) return { ativa: false, motivo: 'estrutura contábil não cadastrada' };
	if (String(e.integra).toUpperCase() !== 'S') return { ativa: false, motivo: x.semIntegracao };
	if (criacao && String(e.criacao).toUpperCase() !== 'S') return { ativa: false, motivo: x.semCriacao };
	if (!criacao && String(e.baixa).toUpperCase() !== 'S') return { ativa: false, motivo: x.semBaixa };
	return { ativa: true, motivo: '', imobiliaria: String(e.imobiliaria).toUpperCase() === 'S' };
}

/** Código da baixa de um título (o mais recente em contas_mvtos ou caixas_mvtos; 0 quando a baixa não lançou nada). */
async function codBaixaDoTitulo(x, t, titulo) {
	const [r] = await b.consultar(`SELECT MAX(COD_BAIXA) AS cod FROM (
		SELECT COD_BAIXA FROM ${b.FIN()}.contas_mvtos WHERE PAGAR_RECEB = '${x.modulo}' AND CT_PAGAR_RECEB = :c
		UNION ALL SELECT COD_BAIXA FROM ${b.FIN()}.caixas_mvtos WHERE PAGAR_RECEB = '${x.modulo}' AND CT_PAGAR_RECEB = :c) m`, { c: titulo }, t);
	return Number(r && r.cod) || 0;
}

/** Títulos de uma baixa (COD_BAIXA; fora os originais de agrupamento, baixados junto) e a conta movimento dela. */
async function dadosDaBaixa(x, t, { codBaixa, titulo }) {
	const campos = `cp.CODIGO AS codigo, TRIM(cp.DOCUMENTO) AS documento, cp.FILIAL AS filial, DATE_FORMAT(cp.DATA_PGTO, '%Y-%m-%d') AS data, cp.VALOR_PAGO AS valor_pago, IFNULL(cp.AGRUP_DESTINO, 0) AS agrup_destino`;
	if (!codBaixa) {
		const titulos = await b.consultar(`SELECT ${campos} FROM ${b.FIN()}.${x.tabela} cp WHERE cp.CODIGO = :titulo`, { titulo }, t);
		return { titulos, conta: null };
	}
	const titulos = await b.consultar(`
		SELECT DISTINCT ${campos}
		FROM ${b.FIN()}.${x.tabela} cp
		WHERE cp.CODIGO IN (SELECT CT_PAGAR_RECEB FROM ${b.FIN()}.contas_mvtos WHERE PAGAR_RECEB = '${x.modulo}' AND COD_BAIXA = :c
		                    UNION SELECT CT_PAGAR_RECEB FROM ${b.FIN()}.caixas_mvtos WHERE PAGAR_RECEB = '${x.modulo}' AND COD_BAIXA = :c)
		  AND IFNULL(cp.AGRUP_DESTINO, 0) = 0
		ORDER BY cp.CODIGO`, { c: codBaixa }, t);
	const [conta] = await b.consultar(`
		SELECT ct.CODIGO AS conta, TRIM(ct.NOME) AS conta_nome, pc.CODIGO AS contabil, TRIM(pc.COD_CONTABIL) AS cod_contabil, TRIM(pc.NOME) AS contabil_nome,
			h.ID_HISTORICO AS historico_id, TRIM(h.DESCRICAO) AS historico_descricao, IF(h.IMPRIMIR_DESCRICAO = 'S', 'S', 'N') AS historico_imprimir
		FROM ${b.FIN()}.contas_mvtos cm
		JOIN ${b.FIN()}.mv_conta mv ON mv.CODIGO = cm.MVTO_CONTA
		JOIN ${b.FIN()}.ct_mvto ct ON ct.CODIGO = mv.CONTA
		LEFT JOIN ${P()}.plano_contabil pc ON pc.CODIGO = ct.LIG_ID_CONTA_CONTABIL AND ct.LIG_ID_CONTA_CONTABIL > 0
		LEFT JOIN ${P()}.contabil_historico h ON h.ID_HISTORICO = ct.${x.historicoConta} AND ct.${x.historicoConta} > 0
		WHERE cm.PAGAR_RECEB = '${x.modulo}' AND cm.COD_BAIXA = :c ORDER BY cm.CODIGO LIMIT 1`, { c: codBaixa }, t);
	return { titulos, conta: conta || null };
}

/** Competência da empresa no mês (contabil_competencia). */
async function competenciaDoMes(t, filial, data) {
	const [ano, mes] = String(data || '').slice(0, 7).split('-').map(Number);
	if (!ano || !mes) return null;
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, EXERCICIO AS exercicio, COMPETENCIA AS competencia, STATUS AS status
		FROM ${P()}.contabil_competencia WHERE FILIAL = :f AND EXERCICIO = :ano AND COMPETENCIA = :mes LIMIT 1`, { f: filial, ano, mes }, t);
	return c ? { ...c, aberta: c.status !== 'E' } : { codigo: 0, exercicio: ano, competencia: mes, status: '', aberta: false };
}

/**
 * Lotes contábeis já gravados para a baixa: os do código da baixa e, com `titulos`, os que têm lançamento de um deles
 * (CHAVE_MVTO, como o "já foi contabilizado" do desktop; pega também o lote da imobiliária e o de baixa sem código).
 * `sem_baixa` = 'S' no lote sem código de baixa: o da criação do título ou o de uma baixa que não lançou em conta nem caixa.
 */
async function lotesDaBaixa(x, t, codBaixa, titulos = []) {
	const chaves = [...new Set((titulos || []).map(Number).filter((c) => c > 0))];
	const partes = [];
	if (Number(codBaixa) > 0) partes.push(`SELECT ID_LOTE AS lote FROM ${P()}.contabil_lote WHERE MODULO = '${x.modulo}' AND LIG_ID_CODBAIXA = :c`);
	if (chaves.length) partes.push(`SELECT LIG_ID_LOTE AS lote FROM ${P()}.contabil_lote_mvto WHERE TIPO_LANCAMENTO = '${x.modulo}' AND CHAVE_MVTO IN (:chaves)`);
	if (chaves.length) partes.push(`SELECT LIG_ID_LOTE AS lote FROM ${P()}.contabil_baixa_multipla WHERE ${x.multipla} IN (:chaves)`);
	if (!partes.length) return [];
	return b.consultar(`SELECT l.ID_LOTE AS id, l.STATUS AS status, l.TOTAL_LOTE AS total, l.LIG_ID_COMPETENCIA AS competencia,
		IF(IFNULL(l.LIG_ID_CODBAIXA, 0) = 0 AND NOT EXISTS (SELECT 1 FROM ${P()}.contabil_lote_mvto sm WHERE sm.LIG_ID_LOTE = l.ID_LOTE AND sm.COD_BAIXA > 0), 'S', 'N') AS sem_baixa,
		IFNULL(c.STATUS, '') AS competencia_status
		FROM (${partes.join(' UNION ')}) ids JOIN ${P()}.contabil_lote l ON l.ID_LOTE = ids.lote
		LEFT JOIN ${P()}.contabil_competencia c ON c.CODIGO = l.LIG_ID_COMPETENCIA ORDER BY l.ID_LOTE`, { c: Number(codBaixa) || 0, chaves }, t);
}

/** Título de locação (locacao_ct_receb) com a integração imobiliária ligada: o lançamento tem regras próprias no desktop. */
async function tituloDeLocacao(x, t, titulos) {
	if (x.modulo !== 'R' || !titulos.length) return false;
	const l = await b.consultar(`SELECT 1 AS x FROM ${P()}.locacao_ct_receb WHERE LIG_CODIGO_CT_RECEB IN (:l) LIMIT 1`, { l: titulos.map((y) => Number(y.codigo)) }, t).catch(() => []);
	return l.length > 0;
}

/** Sugestão para a janela do lote: integração, competência, total, histórico e a conta contábil da conta movimento. */
async function sugestao(x, ref, t = null) {
	const r = refDe(ref);
	if (r.criacao) return sugestaoCriacao(x, r, t);
	const int = await integracao(x, t);
	if (!int.ativa) return { integrar: false, motivo: int.motivo };
	if (!r.codBaixa && r.titulo) r.codBaixa = await codBaixaDoTitulo(x, t, r.titulo);
	const d = await dadosDaBaixa(x, t, r);
	const baixados = d.titulos.filter((y) => b.dataValida(y.data));
	if (!baixados.length) return { integrar: false, motivo: r.titulo ? `só títulos já ${x.baixado}s são contabilizados` : 'baixa não encontrada' };
	if (int.imobiliaria && await tituloDeLocacao(x, t, baixados)) {
		return { integrar: false, imobiliaria: true, motivo: 'título de locação com a integração imobiliária ligada: as contas e os históricos são os da imobiliária, e o lançamento é feito no MaestriaTech desktop' };
	}
	const primeiro = baixados[0];
	const competencia = await competenciaDoMes(t, primeiro.filial, primeiro.data);
	// Baixa com código: o lote sem código de baixa é o da criação do título, não o desta baixa
	const lotes = (await lotesDaBaixa(x, t, r.codBaixa, baixados.map((y) => y.codigo))).filter((l) => !(r.codBaixa > 0 && l.sem_baixa === 'S'));
	const contabil = d.conta && d.conta.contabil ? { codigo: d.conta.contabil, cod_contabil: d.conta.cod_contabil, nome: d.conta.contabil_nome } : null;
	return {
		integrar: true, tipo: x.modulo, lado: x.lado, cod_baixa: r.codBaixa, titulo: r.codBaixa ? 0 : primeiro.codigo, filial: primeiro.filial, data: primeiro.data,
		total: b.r2(baixados.reduce((s, y) => s + Number(y.valor_pago || 0), 0)),
		titulos: baixados.map((y) => ({ codigo: y.codigo, documento: y.documento, valor_pago: b.r2(y.valor_pago) })),
		competencia,
		historico: `INTEGRAÇÃO CONTABILIDADE - Módulo: ${x.nome} Código: ${primeiro.codigo} Baixa: ${r.codBaixa}, Filial: ${primeiro.filial}`,
		[x.lado]: contabil,
		conta: d.conta ? { codigo: d.conta.conta, nome: d.conta.conta_nome } : null,
		historico_padrao: d.conta && d.conta.historico_id ? { id: Number(d.conta.historico_id), descricao: d.conta.historico_descricao, imprimir_descricao: d.conta.historico_imprimir } : null,
		lotes,
	};
}

/** Sugestão do lote da criação do título (sem baixa): valor e competência do título e a conta contábil do plano financeiro. */
async function sugestaoCriacao(x, r, t = null) {
	const int = await integracao(x, t, true);
	if (!int.ativa) return { integrar: false, motivo: int.motivo };
	const [tit] = await b.consultar(`SELECT cp.CODIGO AS codigo, TRIM(cp.DOCUMENTO) AS documento, cp.FILIAL AS filial, cp.VALOR AS valor_titulo,
		TRIM(IFNULL(cp.COMPETENCIA, '')) AS competencia, IFNULL(cp.CENTRO_CUSTO, 0) AS plano
		FROM ${b.FIN()}.${x.tabela} cp WHERE cp.CODIGO = :titulo`, { titulo: r.titulo }, t);
	if (!tit) return { integrar: false, motivo: 'título não encontrado' };
	if (int.imobiliaria && await tituloDeLocacao(x, t, [tit])) {
		return { integrar: false, imobiliaria: true, motivo: 'título de locação com a integração imobiliária ligada: as contas e os históricos são os da imobiliária, e o lançamento é feito no MaestriaTech desktop' };
	}
	const hoje = b.agora().data;
	// Competência do título (MM/AAAA; títulos antigos da web têm MMAAAA); sem ela, o mês de hoje
	const m = /^(\d{2})\/?(\d{4})$/.exec(tit.competencia);
	const competencia = await competenciaDoMes(t, tit.filial, m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? `${m[2]}-${m[1]}-01` : hoje);
	const [conta] = Number(tit.plano) > 0 ? await b.consultar(`SELECT pc.CODIGO AS codigo, TRIM(pc.COD_CONTABIL) AS cod_contabil, TRIM(pc.NOME) AS nome, TRIM(pf.NOME) AS plano_nome
		FROM ${P()}.plano_financeiro pf
		JOIN ${P()}.plano_contabil pc ON pc.CODIGO = IF(IFNULL(pf.ID_CODIGO_CONTABIL, 0) > 0, pf.ID_CODIGO_CONTABIL, pf.CODIGO) AND pc.ATIVA = 'S' AND pc.ANA_SIN = 'A'
		WHERE pf.CODIGO = :plano LIMIT 1`, { plano: tit.plano }, t) : [];
	const lotes = (await lotesDaBaixa(x, t, 0, [tit.codigo])).filter((l) => l.sem_baixa === 'S');
	return {
		integrar: true, criacao: true, tipo: x.modulo, lado: x.ladoCriacao, cod_baixa: 0, titulo: tit.codigo, filial: tit.filial, data: hoje,
		total: b.r2(tit.valor_titulo),
		titulos: [{ codigo: tit.codigo, documento: tit.documento, valor_pago: b.r2(tit.valor_titulo) }],
		competencia,
		historico: `INTEGRAÇÃO CONTABILIDADE - Módulo: ${x.nome} Código: ${tit.codigo} Baixa: 0, Filial: ${tit.filial}`,
		[x.ladoCriacao]: conta ? { codigo: conta.codigo, cod_contabil: conta.cod_contabil, nome: conta.nome } : null,
		conta: null, plano: conta ? { nome: conta.plano_nome } : null, historico_padrao: null,
		lotes,
	};
}

/** Históricos padrão da contabilidade (busca da janela do lote). */
async function historicos({ busca = '', limit = 30, offset = 0 } = {}) {
	const termo = String(busca || '').trim();
	const filtro = termo ? `WHERE (DESCRICAO LIKE :like OR COD_RELACIONAL LIKE :inicio OR ID_HISTORICO = :num)` : '';
	const params = { like: `%${termo}%`, inicio: `${termo}%`, num: Number(termo) || -1, limit: Math.min(Number(limit) || 30, 100), offset: Number(offset) || 0 };
	const data = await b.consultar(`SELECT ID_HISTORICO AS id, TRIM(DESCRICAO) AS descricao, IF(TRIM(IFNULL(COD_RELACIONAL, '')) IN ('', '0'), '', TRIM(COD_RELACIONAL)) AS cod_relacional,
		IF(IMPRIMIR_DESCRICAO = 'S', 'S', 'N') AS imprimir_descricao
		FROM ${P()}.contabil_historico ${filtro} ORDER BY DESCRICAO LIMIT :limit OFFSET :offset`, params);
	const [{ total }] = await b.consultar(`SELECT COUNT(*) AS total FROM ${P()}.contabil_historico ${filtro}`, params);
	return { data, total: Number(total) };
}

/** Contas do plano contábil (busca da janela do lote): ativas e analíticas. */
async function contas({ busca = '', limit = 30, offset = 0 } = {}) {
	const termo = String(busca || '').trim();
	const filtro = termo ? `AND (NOME LIKE :like OR COD_CONTABIL LIKE :inicio OR CODIGO = :num)` : '';
	const params = { like: `%${termo}%`, inicio: `${termo}%`, num: Number(termo) || -1, limit: Math.min(Number(limit) || 30, 100), offset: Number(offset) || 0 };
	const data = await b.consultar(`SELECT CODIGO AS codigo, TRIM(COD_CONTABIL) AS cod_contabil, TRIM(NOME) AS nome, TIPO_CONTA AS tipo
		FROM ${P()}.plano_contabil WHERE ATIVA = 'S' AND ANA_SIN = 'A' AND CODIGO IS NOT NULL ${filtro}
		ORDER BY ${termo ? 'NOME' : 'COD_CONTABIL'} LIMIT :limit OFFSET :offset`, params);
	const [{ total }] = await b.consultar(`SELECT COUNT(*) AS total FROM ${P()}.plano_contabil WHERE ATIVA = 'S' AND ANA_SIN = 'A' AND CODIGO IS NOT NULL ${filtro}`, params);
	return { data, total: Number(total) };
}

/** Confere o pedido do lote (sem banco): { lancamentos, historico, erros }. */
function normalizar(d) {
	const erros = [];
	const lancs = (Array.isArray(d && d.lancamentos) ? d.lancamentos : []).map((x, i) => ({
		linha: i + 1, debito: Number(x && x.debito) || 0, credito: Number(x && x.credito) || 0,
		valor: b.r2(Number(x && x.valor) || 0), historico: String((x && x.historico) || '').trim().slice(0, 1000),
		historico_id: Math.max(0, Math.trunc(Number(x && x.historico_id) || 0)),
	}));
	if (!lancs.length) erros.push('Informe ao menos um lançamento (conta de débito, conta de crédito e valor).');
	if (lancs.length > 100) erros.push('No máximo 100 lançamentos por lote.');
	for (const l of lancs) {
		const falta = [!l.debito && 'conta de débito', !l.credito && 'conta de crédito', !(l.valor > 0) && 'valor'].filter(Boolean);
		if (falta.length) erros.push(`Lançamento ${l.linha}: informe ${falta.join(', ')}.`);
		else if (l.debito === l.credito) erros.push(`Lançamento ${l.linha}: a conta de débito e a de crédito são a mesma.`);
	}
	const historico = String((d && d.historico) || '').trim();
	if (!historico) erros.push('Informe o histórico do lote.');
	return { lancamentos: lancs, historico: historico.slice(0, 230), erros };
}

/** Grava o lote da baixa. Devolve { id, total, lancamentos, titulos }. */
async function gravar(x, ref, pedido) {
	const n = normalizar(pedido);
	if (n.erros.length) throw new b.ErroBaixa(422, n.erros.join('<br>'), { erros: n.erros });
	return b.emTransacao(null, async (t) => {
		const sug = await sugestao(x, ref, t);
		const codBaixa = sug.cod_baixa;
		if (!sug.integrar) throw new b.ErroBaixa(409, `A contabilização ${sug.criacao || refDe(ref).criacao ? 'do título' : 'da baixa'} não está ativa: ${sug.motivo}.`);
		if (sug.lotes.length) throw new b.ErroBaixa(409, `${codBaixa ? `A baixa ${codBaixa}` : `O título ${sug.titulo}`} já tem o lote contábil ${sug.lotes.map((l) => l.id).join(', ')}.`);
		const comp = sug.competencia;
		if (!comp || !comp.codigo) throw new b.ErroBaixa(422, `Não há competência contábil cadastrada para ${String(comp && comp.competencia).padStart(2, '0')}/${comp && comp.exercicio} na empresa ${sug.filial} (Contábil > Competências).`);
		if (!comp.aberta) throw new b.ErroBaixa(422, `A competência ${String(comp.competencia).padStart(2, '0')}/${comp.exercicio} está encerrada: o lote não pode ser gravado.`);
		const total = b.r2(n.lancamentos.reduce((s, l) => s + l.valor, 0));
		if (Math.abs(total - sug.total) > 0.005) throw new b.ErroBaixa(422, `O total dos lançamentos (${b.moeda(total)}) não confere com o ${sug.criacao ? 'valor do título' : 'total da baixa'} (${b.moeda(sug.total)}).`);
		const codigos = [...new Set(n.lancamentos.flatMap((l) => [l.debito, l.credito]))];
		const validas = new Set((await b.consultar(`SELECT CODIGO AS codigo FROM ${P()}.plano_contabil WHERE CODIGO IN (:codigos) AND ATIVA = 'S' AND ANA_SIN = 'A'`, { codigos }, t)).map((x) => Number(x.codigo)));
		const invalidas = codigos.filter((c) => !validas.has(c));
		if (invalidas.length) throw new b.ErroBaixa(422, `Conta(s) contábil(is) inexistente(s), inativa(s) ou sintética(s): ${invalidas.join(', ')}.`);
		// Histórico padrão de cada lançamento: precisa existir; dá o texto quando não há outro e, com "Imprimir descrição", vem antes dele
		const idsHistorico = [...new Set(n.lancamentos.map((l) => l.historico_id).filter((h) => h > 0))];
		const padroes = new Map((idsHistorico.length ? await b.consultar(`SELECT ID_HISTORICO AS id, TRIM(DESCRICAO) AS descricao, IMPRIMIR_DESCRICAO AS imprimir
			FROM ${P()}.contabil_historico WHERE ID_HISTORICO IN (:ids)`, { ids: idsHistorico }, t) : []).map((h) => [Number(h.id), h]));
		const semHistorico = idsHistorico.filter((h) => !padroes.has(h));
		if (semHistorico.length) throw new b.ErroBaixa(422, `Histórico(s) padrão inexistente(s): ${semHistorico.join(', ')}.`);
		const textoDoLancamento = (l) => {
			const h = padroes.get(l.historico_id);
			if (!h) return l.historico || '.';
			if (!l.historico) return h.descricao || '.';
			return (h.imprimir === 'S' && !l.historico.toLowerCase().startsWith(String(h.descricao).toLowerCase()) ? `${h.descricao} ${l.historico}` : l.historico).slice(0, 1000);
		};

		const hoje = b.agora().data;
		const multipla = sug.titulos.length > 1;
		const unico = n.lancamentos.length === 1 ? n.lancamentos[0] : null;
		const chave = sug.titulos[0].codigo;
		const id = await b.inserir(`INSERT INTO ${P()}.contabil_lote (FILIAL, EXERCICIO, COMPETENCIA, DATA_LANCAMENTO, DATA_CADASTRO, DATA_ALTERACAO,
			LIG_ID_COMPETENCIA, TOTAL_LOTE, STATUS, LIG_ID_HISTORICO, HISTORICO, CONTA_DEBITO, CONTA_CREDITO, MODULO, LIG_ID_CHAVE, LIG_ID_CODBAIXA, BAIXA_MULTIPLA)
			VALUES (:filial, :ano, :mes, :data, :hoje, :hoje, :comp, :total, 'A', 0, :historico, :deb, :cre, :modulo, :chave, :baixa, :multipla)`, {
			filial: sug.filial, ano: comp.exercicio, mes: comp.competencia, data: String(sug.data).slice(0, 10), hoje, comp: comp.codigo, total,
			historico: `${n.historico} Filial: ${sug.filial}`.slice(0, 255), deb: unico ? unico.debito : 0, cre: unico ? unico.credito : 0,
			modulo: x.modulo, chave, baixa: codBaixa, multipla: multipla ? 'S' : 'N',
		}, t);
		for (const l of n.lancamentos) {
			await b.inserir(`INSERT INTO ${P()}.contabil_lote_mvto (LIG_ID_LOTE, EXERCICIO, COMPETENCIA, DEB_CRE, LIG_ID_DEBITO, VALOR, HISTORICO, STATUS,
				LIG_ID_CREDITO, CHAVE_MVTO, DOCUMENTO, COD_BAIXA, TIPO_LANCAMENTO, LIG_ID_HISTORICO, LOTE_EXPORTACAO, LIG_ID_SERVICO, LIG_ID_ORDEM)
				VALUES (:lote, :ano, :mes, 'D', :deb, :valor, :historico, 'A', :cre, :chave, '', :baixa, :modulo, :padrao, 0, 0, 0)`, {
				lote: id, ano: comp.exercicio, mes: comp.competencia, deb: l.debito, valor: l.valor, historico: textoDoLancamento(l), cre: l.credito, chave, baixa: codBaixa, modulo: x.modulo, padrao: l.historico_id,
			}, t);
		}
		if (multipla) {
			for (const y of sug.titulos) {
				await b.executar(`INSERT IGNORE INTO ${P()}.contabil_baixa_multipla (LIG_ID_LOTE, ${x.multipla}, DATA_CADASTRO) VALUES (:lote, :titulo, :hoje)`, { lote: id, titulo: y.codigo, hoje }, t);
			}
		}
		return { id, total, lancamentos: n.lancamentos.length, titulos: sug.titulos, cod_baixa: codBaixa, competencia: comp, criacao: !!sug.criacao };
	});
}

/**
 * Estorno da baixa ou exclusão do título (dentro da transação): lotes das baixas e dos títulos. Lote encerrado ou de
 * competência encerrada bloqueia (409); os abertos são excluídos (os lançamentos saem junto pela chave do lote).
 */
/** Base sem as tabelas do Contábil não tem lote; qualquer outro erro interrompe (um lote encerrado não pode passar despercebido). */
const semTabela = (erro) => { if (!/doesn't exist/i.test(String(erro && erro.message))) throw erro; return []; };

async function conferirNoEstorno(x, t, ident, codBaixas, titulos = []) {
	const cods = [...new Set((codBaixas || []).map(Number).filter((c) => c > 0))];
	const lotes = new Map();
	for (const c of cods) for (const l of await lotesDaBaixa(x, t, c).catch(semTabela)) lotes.set(Number(l.id), l);
	// Pelos títulos: no estorno de baixa com código, o lote sem código de baixa (o da criação do título) fica; na exclusão do título (sem códigos) saem todos
	if (titulos.length) for (const l of await lotesDaBaixa(x, t, 0, titulos).catch(semTabela)) if (!(cods.length && l.sem_baixa === 'S')) lotes.set(Number(l.id), l);
	const lista = [...lotes.values()];
	const travado = lista.find((l) => l.status === 'E' || l.competencia_status === 'E');
	if (travado) throw new b.ErroBaixa(409, `${ident} tem o lote contábil ${travado.id} ${travado.status === 'E' ? 'encerrado' : 'numa competência encerrada'}: a baixa não pode ser estornada.`);
	return lista;
}

async function excluirNoEstorno(x, t, lotes) {
	for (const l of lotes || []) {
		await b.executar(`DELETE FROM ${P()}.contabil_baixa_multipla WHERE LIG_ID_LOTE = :id`, { id: l.id }, t);
		// Baixas parciais de locação ligadas ao lote (só nos recebimentos; a tabela pode não existir em base antiga)
		if (x.modulo === 'R') await b.executar(`DELETE FROM ${P()}.contabil_mvto_baixa WHERE LIG_ID_LOTE = :id`, { id: l.id }, t).catch(semTabela);
		await b.executar(`DELETE FROM ${P()}.contabil_lote_mvto WHERE LIG_ID_LOTE = :id`, { id: l.id }, t);
		await b.executar(`DELETE FROM ${P()}.contabil_lote WHERE ID_LOTE = :id AND STATUS = 'A'`, { id: l.id }, t);
	}
	return (lotes || []).map((l) => ({ id: l.id, total: b.r2(l.total) }));
}

/** O serviço de um tipo de título ('P' pagamentos, 'R' recebimentos). */
function doTipo(tipo) {
	const x = TIPOS[tipo];
	return {
		contratado, contas, historicos, normalizar,
		integracao: (t, criacao) => integracao(x, t, criacao),
		sugestao: (ref, t) => sugestao(x, ref, t),
		gravar: (ref, pedido) => gravar(x, ref, pedido),
		conferirNoEstorno: (t, ident, codBaixas, titulos) => conferirNoEstorno(x, t, ident, codBaixas, titulos),
		excluirNoEstorno: (t, lotes) => excluirNoEstorno(x, t, lotes),
		_internos: { competenciaDoMes, lotesDaBaixa: (t, codBaixa, titulos) => lotesDaBaixa(x, t, codBaixa, titulos), codBaixaDoTitulo: (t, titulo) => codBaixaDoTitulo(x, t, titulo) },
	};
}

module.exports = { doTipo, contratado };
