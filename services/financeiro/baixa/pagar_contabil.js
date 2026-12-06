const b = require('./banco');
const modulosCliente = require('../../../utils/modulos_cliente');

/*
 * Lote contábil da baixa de pagamentos (BAIXAR_PAGAR.pas + u_cadastroLoteContabil.pas, etapa 4 da baixa igual à do desktop).
 *
 * Com o módulo Contábil contratado e a estrutura contábil integrando o contas a pagar na baixa
 * (contabil_estrutura.INTEGRAR_CONTAS_PAGAR e CONTAB_BAIXA_PAGAR = 'S'), o desktop pergunta depois da baixa
 * "Deseja fazer o lançamento na contabilidade neste momento?" e abre o cadastro do lote já preenchido:
 *   - módulo P, chave = primeiro título, código da baixa, data e competência da baixa (a competência da empresa no mês);
 *   - histórico "INTEGRAÇÃO CONTABILIDADE - Módulo: Pagar Código: <título> Baixa: <cód.>, Filial: <empresa>";
 *   - crédito sugerido = conta contábil da conta movimento da baixa (ct_mvto.LIG_ID_CONTA_CONTABIL);
 *   - os débitos a pessoa informa (conta, valor, histórico), e o total precisa fechar com o total da baixa.
 * Grava contabil_lote (STATUS 'A'), contabil_lote_mvto (DEB_CRE 'D', TIPO_LANCAMENTO 'P', CHAVE_MVTO, COD_BAIXA)
 * e, na baixa de vários títulos, contabil_baixa_multipla (um por título).
 *
 * Diferenças de propósito do desktop:
 *   - as contas são conferidas no plano contábil (ativa e analítica); o desktop confere o código no plano financeiro,
 *     que só coincide quando o plano contábil é idêntico ao financeiro;
 *   - o estorno da baixa (que no desktop deixa o lote para trás) recusa lote encerrado ou de competência encerrada e
 *     exclui o lote aberto, como a exclusão do título a pagar faz (PAGAR.pas).
 */

const P = () => `${b.PRI()}`;

/** Integração ativa para a baixa de pagamentos? { ativa, motivo }. */
async function integracao(t = null) {
	if (!(await modulosCliente.ativo('contabil').catch(() => false))) return { ativa: false, motivo: 'módulo Contábil não contratado' };
	const [e] = await b.consultar(`SELECT INTEGRAR_CONTAS_PAGAR AS pagar, CONTAB_BAIXA_PAGAR AS baixa FROM ${P()}.contabil_estrutura LIMIT 1`, {}, t).catch(() => []);
	if (!e) return { ativa: false, motivo: 'estrutura contábil não cadastrada' };
	if (String(e.pagar).toUpperCase() !== 'S') return { ativa: false, motivo: 'a estrutura contábil não integra o contas a pagar' };
	if (String(e.baixa).toUpperCase() !== 'S') return { ativa: false, motivo: 'a estrutura contábil não contabiliza a baixa de pagamentos' };
	return { ativa: true, motivo: '' };
}

/** Títulos de uma baixa a pagar (COD_BAIXA; fora os originais de agrupamento, baixados junto) e a conta movimento dela. */
async function dadosDaBaixa(t, codBaixa) {
	const titulos = await b.consultar(`
		SELECT DISTINCT cp.CODIGO AS codigo, TRIM(cp.DOCUMENTO) AS documento, cp.FILIAL AS filial, DATE_FORMAT(cp.DATA_PGTO, '%Y-%m-%d') AS data, cp.VALOR_PAGO AS valor_pago
		FROM ${b.FIN()}.ct_pagar cp
		WHERE cp.CODIGO IN (SELECT CT_PAGAR_RECEB FROM ${b.FIN()}.contas_mvtos WHERE PAGAR_RECEB = 'P' AND COD_BAIXA = :c
		                    UNION SELECT CT_PAGAR_RECEB FROM ${b.FIN()}.caixas_mvtos WHERE PAGAR_RECEB = 'P' AND COD_BAIXA = :c)
		  AND IFNULL(cp.AGRUP_DESTINO, 0) = 0
		ORDER BY cp.CODIGO`, { c: codBaixa }, t);
	const [conta] = await b.consultar(`
		SELECT ct.CODIGO AS conta, TRIM(ct.NOME) AS conta_nome, pc.CODIGO AS contabil, TRIM(pc.COD_CONTABIL) AS cod_contabil, TRIM(pc.NOME) AS contabil_nome
		FROM ${b.FIN()}.contas_mvtos cm
		JOIN ${b.FIN()}.mv_conta mv ON mv.CODIGO = cm.MVTO_CONTA
		JOIN ${b.FIN()}.ct_mvto ct ON ct.CODIGO = mv.CONTA
		LEFT JOIN ${P()}.plano_contabil pc ON pc.CODIGO = ct.LIG_ID_CONTA_CONTABIL AND ct.LIG_ID_CONTA_CONTABIL > 0
		WHERE cm.PAGAR_RECEB = 'P' AND cm.COD_BAIXA = :c ORDER BY cm.CODIGO LIMIT 1`, { c: codBaixa }, t);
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

/** Lotes contábeis já gravados para a baixa. */
async function lotesDaBaixa(t, codBaixa) {
	return b.consultar(`SELECT l.ID_LOTE AS id, l.STATUS AS status, l.TOTAL_LOTE AS total, l.LIG_ID_COMPETENCIA AS competencia,
		IFNULL(c.STATUS, '') AS competencia_status
		FROM ${P()}.contabil_lote l LEFT JOIN ${P()}.contabil_competencia c ON c.CODIGO = l.LIG_ID_COMPETENCIA
		WHERE l.MODULO = 'P' AND l.LIG_ID_CODBAIXA = :c ORDER BY l.ID_LOTE`, { c: codBaixa }, t);
}

/** Sugestão para a janela do lote: integração, competência, total, histórico e crédito da conta movimento. */
async function sugestao(codBaixa, t = null) {
	const integ = await integracao(t);
	if (!integ.ativa) return { integrar: false, motivo: integ.motivo };
	const d = await dadosDaBaixa(t, codBaixa);
	if (!d.titulos.length) throw new b.ErroBaixa(404, `Baixa ${codBaixa} não encontrada no contas a pagar.`);
	const primeiro = d.titulos[0];
	const competencia = await competenciaDoMes(t, primeiro.filial, primeiro.data);
	const lotes = await lotesDaBaixa(t, codBaixa);
	return {
		integrar: true, cod_baixa: codBaixa, filial: primeiro.filial, data: primeiro.data,
		total: b.r2(d.titulos.reduce((s, x) => s + Number(x.valor_pago || 0), 0)),
		titulos: d.titulos.map((x) => ({ codigo: x.codigo, documento: x.documento, valor_pago: b.r2(x.valor_pago) })),
		competencia,
		historico: `INTEGRAÇÃO CONTABILIDADE - Módulo: Pagar Código: ${primeiro.codigo} Baixa: ${codBaixa}, Filial: ${primeiro.filial}`,
		credito: d.conta && d.conta.contabil ? { codigo: d.conta.contabil, cod_contabil: d.conta.cod_contabil, nome: d.conta.contabil_nome } : null,
		conta: d.conta ? { codigo: d.conta.conta, nome: d.conta.conta_nome } : null,
		lotes,
	};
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
async function gravar(codBaixa, pedido) {
	const n = normalizar(pedido);
	if (n.erros.length) throw new b.ErroBaixa(422, n.erros.join('<br>'), { erros: n.erros });
	return b.emTransacao(null, async (t) => {
		const sug = await sugestao(codBaixa, t);
		if (!sug.integrar) throw new b.ErroBaixa(409, `A contabilização da baixa não está ativa: ${sug.motivo}.`);
		if (sug.lotes.length) throw new b.ErroBaixa(409, `A baixa ${codBaixa} já tem o lote contábil ${sug.lotes.map((l) => l.id).join(', ')}.`);
		const comp = sug.competencia;
		if (!comp || !comp.codigo) throw new b.ErroBaixa(422, `Não há competência contábil cadastrada para ${String(comp && comp.competencia).padStart(2, '0')}/${comp && comp.exercicio} na empresa ${sug.filial} (Contábil > Competências).`);
		if (!comp.aberta) throw new b.ErroBaixa(422, `A competência ${String(comp.competencia).padStart(2, '0')}/${comp.exercicio} está encerrada: o lote não pode ser gravado.`);
		const total = b.r2(n.lancamentos.reduce((s, l) => s + l.valor, 0));
		if (Math.abs(total - sug.total) > 0.005) throw new b.ErroBaixa(422, `O total dos lançamentos (${b.moeda(total)}) não confere com o total da baixa (${b.moeda(sug.total)}).`);
		const codigos = [...new Set(n.lancamentos.flatMap((l) => [l.debito, l.credito]))];
		const validas = new Set((await b.consultar(`SELECT CODIGO AS codigo FROM ${P()}.plano_contabil WHERE CODIGO IN (:codigos) AND ATIVA = 'S' AND ANA_SIN = 'A'`, { codigos }, t)).map((x) => Number(x.codigo)));
		const invalidas = codigos.filter((c) => !validas.has(c));
		if (invalidas.length) throw new b.ErroBaixa(422, `Conta(s) contábil(is) inexistente(s), inativa(s) ou sintética(s): ${invalidas.join(', ')}.`);

		const hoje = b.agora().data;
		const multipla = sug.titulos.length > 1;
		const unico = n.lancamentos.length === 1 ? n.lancamentos[0] : null;
		const chave = sug.titulos[0].codigo;
		const id = await b.inserir(`INSERT INTO ${P()}.contabil_lote (FILIAL, EXERCICIO, COMPETENCIA, DATA_LANCAMENTO, DATA_CADASTRO, DATA_ALTERACAO,
			LIG_ID_COMPETENCIA, TOTAL_LOTE, STATUS, LIG_ID_HISTORICO, HISTORICO, CONTA_DEBITO, CONTA_CREDITO, MODULO, LIG_ID_CHAVE, LIG_ID_CODBAIXA, BAIXA_MULTIPLA)
			VALUES (:filial, :ano, :mes, :data, :hoje, :hoje, :comp, :total, 'A', 0, :historico, :deb, :cre, 'P', :chave, :baixa, :multipla)`, {
			filial: sug.filial, ano: comp.exercicio, mes: comp.competencia, data: String(sug.data).slice(0, 10), hoje, comp: comp.codigo, total,
			historico: `${n.historico} Filial: ${sug.filial}`.slice(0, 255), deb: unico ? unico.debito : 0, cre: unico ? unico.credito : 0,
			chave, baixa: codBaixa, multipla: multipla ? 'S' : 'N',
		}, t);
		for (const l of n.lancamentos) {
			await b.inserir(`INSERT INTO ${P()}.contabil_lote_mvto (LIG_ID_LOTE, EXERCICIO, COMPETENCIA, DEB_CRE, LIG_ID_DEBITO, VALOR, HISTORICO, STATUS,
				LIG_ID_CREDITO, CHAVE_MVTO, DOCUMENTO, COD_BAIXA, TIPO_LANCAMENTO, LIG_ID_HISTORICO, LOTE_EXPORTACAO, LIG_ID_SERVICO, LIG_ID_ORDEM)
				VALUES (:lote, :ano, :mes, 'D', :deb, :valor, :historico, 'A', :cre, :chave, '', :baixa, 'P', 0, 0, 0, 0)`, {
				lote: id, ano: comp.exercicio, mes: comp.competencia, deb: l.debito, valor: l.valor, historico: l.historico || '.', cre: l.credito, chave, baixa: codBaixa,
			}, t);
		}
		if (multipla) {
			for (const x of sug.titulos) {
				await b.executar(`INSERT IGNORE INTO ${P()}.contabil_baixa_multipla (LIG_ID_LOTE, LIG_ID_PAGAR, LIG_ID_RECEB, DATA_CADASTRO) VALUES (:lote, :pagar, 0, :hoje)`, { lote: id, pagar: x.codigo, hoje }, t);
			}
		}
		return { id, total, lancamentos: n.lancamentos.length, titulos: sug.titulos, cod_baixa: codBaixa, competencia: comp };
	});
}

/**
 * Estorno da baixa (chamado dentro da transação): lotes das baixas do título. Lote encerrado ou de competência
 * encerrada bloqueia (409); os abertos são excluídos (os lançamentos saem junto pela chave do lote).
 */
async function conferirNoEstorno(t, ident, codBaixas) {
	const cods = [...new Set((codBaixas || []).map(Number).filter((c) => c > 0))];
	if (!cods.length) return [];
	const lotes = [];
	for (const c of cods) lotes.push(...(await lotesDaBaixa(t, c).catch(() => [])));
	const travado = lotes.find((l) => l.status === 'E' || l.competencia_status === 'E');
	if (travado) throw new b.ErroBaixa(409, `${ident} tem o lote contábil ${travado.id} ${travado.status === 'E' ? 'encerrado' : 'numa competência encerrada'}: a baixa não pode ser estornada.`);
	return lotes;
}

async function excluirNoEstorno(t, lotes) {
	for (const l of lotes || []) {
		await b.executar(`DELETE FROM ${P()}.contabil_baixa_multipla WHERE LIG_ID_LOTE = :id`, { id: l.id }, t);
		await b.executar(`DELETE FROM ${P()}.contabil_lote_mvto WHERE LIG_ID_LOTE = :id`, { id: l.id }, t);
		await b.executar(`DELETE FROM ${P()}.contabil_lote WHERE ID_LOTE = :id AND STATUS = 'A'`, { id: l.id }, t);
	}
	return (lotes || []).map((l) => ({ id: l.id, total: b.r2(l.total) }));
}

module.exports = { integracao, sugestao, contas, normalizar, gravar, conferirNoEstorno, excluirNoEstorno, _internos: { competenciaDoMes, lotesDaBaixa } };
